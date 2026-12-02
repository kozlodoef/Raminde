// test/time-edit.test.mjs — правка времени одного срабатывания.
//
// Два дефекта, найденные владельцем 01.12.2026 на телефоне:
//  1. «При изменении времени старое событие не исчезает, а появляется новое
//     уведомление». Проверка ниже воспроизводит именно этот случай на данных
//     из его базы: правило 22:51, правка на 23:30.
//  2. «Здесь нужно спрашивать: менять только сегодня или на все
//     запланированные даты?». Проверяем, что «только этот день» не трогает
//     соседние дни серии.

import test from "node:test";
import assert from "node:assert/strict";

import { nextOccurrences, localDate } from "../src/domain/calendar.js";
import {
  entryIsPast,
  entryTime,
  futureDateFor,
  instantOf,
  minuteOf,
  needsDaySplit,
  occurrenceId,
  retimeOccurrence,
} from "../src/domain/time-edit.js";
import { occurrenceScope } from "../src/domain/schedule-dates.js";

const TZ = "Asia/Dubai";
const NOW = new Date("2026-12-01T10:00:00+04:00").getTime();

const base = {
  timezoneMode: "fixed",
  timezone: TZ,
  excludedDates: [],
  excludedWeekdays: [],
  until: null,
  count: null,
};

/** Разовое напоминание с секундами и миллисекундами в моменте, как в базе. */
function onceRule(atIso) {
  return {
    id: "once-1",
    text: "Посмотреть фильм по телевизору",
    enabled: true,
    schedule: { ...base, kind: "once", at: atIso, excludedInstants: [] },
  };
}

/** Правило на несколько конкретных дат, одно время на все дни. */
function datedRule(dates, times = ["09:00"]) {
  return {
    id: "dates-1",
    text: "Позвонить маме",
    enabled: true,
    schedule: { ...base, kind: "dates", dates, times, excludedInstants: [] },
  };
}

/** Карточка срабатывания — как её строит показ событий. */
function entryOf(rule, date, time) {
  const at = instantOf(date, time, rule);
  return {
    id: occurrenceId(rule, date, time),
    date,
    time,
    at,
    reminderId: rule.id,
    text: rule.text,
  };
}

const timesOf = (schedule) =>
  nextOccurrences(schedule, NOW, 10).map((t) =>
    localDate(new Date(t), TZ) + " " + new Date(t).toISOString().slice(11, 16),
  );

// --- 1. Старое время исчезает ---

test("разовое: после правки остаётся ОДНО срабатывание на новом времени", () => {
  // Ровно данные с телефона: 22:51:36.674 местного, правка на 23:30.
  const rule = onceRule("2026-12-01T18:51:36.674Z");
  const entry = entryOf(rule, "2026-12-01", "22:51");

  const shifted = retimeOccurrence(rule, entry, "23:30", NOW);

  // Новая карточка есть, старой нет: список срабатываний — одно время.
  assert.deepEqual(timesOf(shifted.schedule), ["2026-12-01 19:30"]);
  assert.equal(shifted.schedule.kind, "once");
  assert.equal(localDate(new Date(shifted.schedule.at), TZ), "2026-12-01");
});

test("разовое: в исключениях нет секунд и миллисекунд", () => {
  // Причина прежнего дефекта: исключение хранило «…:36.674», а показ событий
  // строит момент по минутам. Числа не совпадали, старое время оставалось.
  const rule = onceRule("2026-12-01T18:51:36.674Z");
  const entry = entryOf(rule, "2026-12-01", "22:51");
  const shifted = retimeOccurrence(rule, entry, "23:30", NOW);

  for (const t of shifted.schedule.excludedInstants) {
    assert.equal(t % 60000, 0, `исключение ${t} не кратно минуте`);
  }
});

test("правило на одну дату: время заменяется, а не добавляется", () => {
  const rule = datedRule(["2026-12-02"], ["09:00"]);
  const entry = entryOf(rule, "2026-12-02", "09:00");

  const shifted = retimeOccurrence(rule, entry, "11:00", NOW);

  assert.deepEqual(shifted.schedule.times, ["11:00"]);
  assert.deepEqual(timesOf(shifted.schedule), ["2026-12-02 07:00"]);
});

test("правило на две даты без отделения дня не переносит всю серию", () => {
  // Владелец: «менять только сегодня или на все запланированные даты».
  // Внутри правила на несколько дат время хранится одним списком на все дни,
  // поэтому «только этот день» здесь невозможно: соседняя дата поехала бы
  // вместе с ним. Такой день сначала отделяется в своё напоминание, и сюда
  // попадает уже правило с одной датой. Если этого не сделали — честный
  // отказ, а не тихий перенос всей серии.
  const rule = datedRule(["2026-12-02", "2026-12-03"], ["09:00"]);
  const entry = entryOf(rule, "2026-12-02", "09:00");

  assert.throws(
    () => retimeOccurrence(rule, entry, "11:00", NOW),
    /отделить от серии/,
  );
});

test("после отделения дня время меняется только у него", () => {
  // Так выглядит день, отделённый в самостоятельное напоминание
  // (splitDayAsOwn): одна дата, одно время.
  const own = { ...datedRule(["2026-12-02"], ["09:00"]), id: "own-2" };
  const entry = entryOf(own, "2026-12-02", "09:00");

  const shifted = retimeOccurrence(own, entry, "11:00", NOW);

  assert.deepEqual(shifted.schedule.dates, ["2026-12-02"]);
  assert.deepEqual(timesOf(shifted.schedule), ["2026-12-02 07:00"]);
});

test("второе время того же дня сохраняется", () => {
  // «9:00 и 12:00» одного дня — это два события. Перенос одного из них
  // не должен стирать другое.
  const rule = datedRule(["2026-12-02"], ["09:00", "12:00"]);
  const entry = entryOf(rule, "2026-12-02", "09:00");

  const shifted = retimeOccurrence(rule, entry, "10:00", NOW);

  assert.deepEqual(shifted.schedule.times, ["10:00", "12:00"]);
});

// --- 2. Вопрос «только этот день или все даты» ---

test("одиночное напоминание не спрашивает", () => {
  const rule = datedRule(["2026-12-02"]);
  assert.equal(needsDaySplit(rule), false);
  assert.equal(occurrenceScope(rule, "2026-12-02").ask, false);
});

test("правило на несколько дат спрашивает и отделяет день", () => {
  const rule = datedRule(["2026-12-02", "2026-12-03"]);
  assert.equal(needsDaySplit(rule), true);
  assert.equal(occurrenceScope(rule, "2026-12-02").ask, true);
});

test("разовое напоминание не считается серией", () => {
  const rule = onceRule("2026-12-01T18:51:36.674Z");
  assert.equal(needsDaySplit(rule), false);
});

test("повтор не отделяет день: время в правиле одно", () => {
  // У «каждого четверга» нет списка дат, а время общее. Поэтому спрашивать
  // «только этот день» не о чем — меняется время всей серии.
  const rule = { ...datedRule([]), schedule: { ...base, kind: "calendar", frequency: "weekly", interval: 1, anchorDate: "2026-12-03", weekdays: [4], times: ["09:00"], excludedInstants: [] } };
  assert.equal(needsDaySplit(rule), false);
});

// --- Вспомогательные числа ---

test("момент срабатывания округляется вниз до минуты", () => {
  assert.equal(minuteOf(1796151096674), 1796151060000);
  assert.equal(minuteOf(1796151060000), 1796151060000);
  assert.ok(Number.isNaN(minuteOf(undefined)));
});

test("время карточки берётся из её же момента", () => {
  const rule = onceRule("2026-12-01T18:51:36.674Z");
  const entry = entryOf(rule, "2026-12-01", "22:51");
  assert.equal(entryTime(entry), "22:51");
  // Даже если строка времени в карточке потерялась, момент её даёт.
  assert.equal(entryTime({ at: entry.at }), "22:51");
});

test("идентификатор новой карточки совпадает с форматом показа событий", () => {
  const rule = onceRule("2026-12-01T18:51:36.674Z");
  const id = occurrenceId(rule, "2026-12-01", "22:51");
  assert.match(id, /^once-1@\d+$/);
});

// --- 3. Сработавшее напоминание только удаляется ---
//
// Требование владельца (02.12.2026): «сработавшие напоминания не должны
// никак редактироваться, ни по времени, ни по тексту. Их можно только
// удалить». Правка времени у прошедшей карточки и была причиной жалобы
// «напоминание пропадает после сохранения»: новое время ставилось на
// сегодняшнюю дату, и в 23 часа оно уже было в прошлом.

test("прошедшее срабатывание считается прошедшим и ровно в свою минуту", () => {
  const rule = onceRule("2026-12-01T18:51:36.674Z");
  const entry = entryOf(rule, "2026-12-01", "22:51");
  // 22:51 местного — уже прошло для 23:00, но не прошло для 22:00.
  assert.equal(entryIsPast(entry, new Date("2026-12-01T23:00:00+04:00").getTime()), true);
  assert.equal(entryIsPast(entry, new Date("2026-12-01T22:00:00+04:00").getTime()), false);
});

test("будущее срабатывание прошедшим не считается", () => {
  const rule = onceRule("2026-12-01T18:51:36.674Z");
  const entry = entryOf(rule, "2026-12-01", "22:51");
  assert.equal(entryIsPast(entry, NOW), false);
});

// --- 4. Правка времени не теряет напоминание ---

test("новое время сегодня уже прошло — день переезжает на завтра", () => {
  // Разовое на 12:00, правим на 11:00, а сейчас 12:30: сегодня 11:00 уже
  // прошло. Раньше правило оставалось без будущих дат и карточка исчезала.
  const rule = onceRule("2026-12-01T08:00:00.000Z"); // 12:00 по Дубаю
  const entry = entryOf(rule, "2026-12-01", "12:00");
  const now = new Date("2026-12-01T12:30:00+04:00").getTime();

  const shifted = retimeOccurrence(rule, entry, "11:00", now);

  assert.equal(localDate(new Date(shifted.schedule.at), TZ), "2026-12-02");
  assert.deepEqual(timesOf(shifted.schedule), ["2026-12-02 07:00"]);
});

test("новое время ещё впереди — день остаётся прежним", () => {
  const rule = onceRule("2026-12-01T08:00:00.000Z"); // 12:00
  const entry = entryOf(rule, "2026-12-01", "12:00");
  const now = new Date("2026-12-01T10:00:00+04:00").getTime();

  const shifted = retimeOccurrence(rule, entry, "11:00", now);

  assert.equal(localDate(new Date(shifted.schedule.at), TZ), "2026-12-01");
});

test("сохранение тем же временем не теряет напоминание", () => {
  // Человек открыл поле времени и нажал «Готово», ничего не меняя. Правило
  // должно остаться рабочим и будущим — раньше оно пропадало из списка.
  const rule = onceRule("2026-12-01T08:00:00.000Z"); // 12:00
  const entry = entryOf(rule, "2026-12-01", "12:00");
  const now = new Date("2026-12-01T10:00:00+04:00").getTime();

  const shifted = retimeOccurrence(rule, entry, "12:00", now);

  assert.deepEqual(timesOf(shifted.schedule), ["2026-12-01 08:00"]);
  assert.equal(shifted.schedule.kind, "once");
});

test("«все даты»: прошедший день переезжает, будущий остаётся", () => {  // Правило на 2 и 5 декабря, время одно. Меняем на время, которое 2-го уже
  // прошло, а 5-го ещё впереди: 2-е переезжает на ближайший день, 5-е стоит.
  const rule = datedRule(["2026-12-02", "2026-12-05"], ["09:00"]);
  const now = new Date("2026-12-02T10:00:00+04:00").getTime();

  // Так делает applyTimeEverywhere в App.jsx: каждый день пересчитывается.
  const moved = rule.schedule.dates.map((d) =>
    futureDateFor(d, "08:00", rule, now),
  );

  assert.deepEqual(moved, ["2026-12-03", "2026-12-05"]);
  assert.equal(futureDateFor("2026-12-05", "08:00", rule, now), "2026-12-05");
});

test("день переехал и был единственным — прежний день не остаётся пустым", () => {
  // Правило на одну дату с одним временем: после переноса на завтра прежний
  // день в списке держать не нужно, иначе он остался бы пустым.
  const rule = datedRule(["2026-12-02"], ["09:00"]);
  const entry = entryOf(rule, "2026-12-02", "09:00");
  const now = new Date("2026-12-02T10:00:00+04:00").getTime();

  const shifted = retimeOccurrence(rule, entry, "08:00", now);

  assert.deepEqual(shifted.schedule.dates, ["2026-12-03"]);
  assert.deepEqual(shifted.schedule.times, ["08:00"]);
});

test("день переехал, но был не единственным временем дня — день сохраняется", () => {
  // «9:00 и 12:00» одного дня — два события. Перенос 09:00 не должен уносить
  // из этого дня 12:00.
  const rule = datedRule(["2026-12-02"], ["09:00", "12:00"]);
  const entry = entryOf(rule, "2026-12-02", "09:00");
  const now = new Date("2026-12-02T10:00:00+04:00").getTime();

  const shifted = retimeOccurrence(rule, entry, "08:00", now);

  assert.deepEqual(shifted.schedule.dates, ["2026-12-02", "2026-12-03"]);
  assert.deepEqual(shifted.schedule.times, ["08:00", "12:00"]);
  // На прежнем дне новое время исключено: там оно уже прошло.
  assert.ok(
    shifted.schedule.excludedInstants.includes(
      new Date("2026-12-02T08:00:00+04:00").getTime(),
    ),
  );
});