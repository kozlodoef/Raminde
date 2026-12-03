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
  instantOf,
  minuteOf,
  needsDaySplit,
  normalizeWall,
  occurrenceId,
  resolveNewTime,
  retimeOccurrence,
  timeBoundsFor,
  wallDateFor,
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

// --- 4. Правка времени остаётся в пределах этого дня ---
//
// Требование владельца (03.12.2026): «Нужно сделать ограничение на коррекцию
// времени только данной датой и максимальное время можно поставить 24:00.
// прошедшее время поставить нельзя». Раньше прошедшее время молча переносило
// напоминание на ближайший день — от этого теперь отказываемся.

test("прошедшее время сегодня поставить нельзя", () => {
  const rule = onceRule("2026-12-01T08:00:00.000Z"); // 12:00 по Дубаю
  const entry = entryOf(rule, "2026-12-01", "12:00");
  const now = new Date("2026-12-01T12:30:00+04:00").getTime();

  assert.throws(() => retimeOccurrence(rule, entry, "11:00", now), /уже прошло/);
  assert.throws(() => resolveNewTime(entry, "11:00", rule, now), /уже прошло/);
});

test("текст отказа говорит, что напоминание остаётся этим днём", () => {
  const rule = onceRule("2026-12-01T08:00:00.000Z");
  const entry = entryOf(rule, "2026-12-01", "12:00");
  const now = new Date("2026-12-01T12:30:00+04:00").getTime();
  assert.throws(
    () => resolveNewTime(entry, "11:00", rule, now),
    /этим же днём/,
  );
});

test("будущее время в тот же день принимается, день не меняется", () => {
  const rule = onceRule("2026-12-01T08:00:00.000Z"); // 12:00
  const entry = entryOf(rule, "2026-12-01", "12:00");
  const now = new Date("2026-12-01T10:00:00+04:00").getTime();

  const shifted = retimeOccurrence(rule, entry, "11:00", now);

  assert.equal(localDate(new Date(shifted.schedule.at), TZ), "2026-12-01");
});

test("будущий день принимает любое время суток", () => {
  const rule = datedRule(["2026-12-05"], ["09:00"]);
  const entry = entryOf(rule, "2026-12-05", "09:00");
  const now = new Date("2026-12-01T10:00:00+04:00").getTime();

  const shifted = retimeOccurrence(rule, entry, "08:00", now);

  assert.deepEqual(shifted.schedule.dates, ["2026-12-05"]);
});

test("24:00 — это полночь следующего дня", () => {
  // Будильник телефона понимает только 00:00, поэтому 24:00 хранится как
  // полночь следующего дня (решение владельца 03.12.2026).
  const rule = datedRule(["2026-12-05"], ["09:00"]);
  const entry = entryOf(rule, "2026-12-05", "09:00");
  const now = new Date("2026-12-01T10:00:00+04:00").getTime();

  const shifted = retimeOccurrence(rule, entry, "24:00", now);

  assert.deepEqual(shifted.schedule.dates, ["2026-12-06"]);
  assert.deepEqual(shifted.schedule.times, ["00:00"]);
});

test("24:00 у разового напоминания переезжает на полночь следующего дня", () => {
  const rule = onceRule("2026-12-05T05:00:00.000Z"); // 09:00
  const entry = entryOf(rule, "2026-12-05", "09:00");
  const now = new Date("2026-12-01T10:00:00+04:00").getTime();

  const shifted = retimeOccurrence(rule, entry, "24:00", now);

  assert.equal(localDate(new Date(shifted.schedule.at), TZ), "2026-12-06");
  assert.equal(
    new Date(shifted.schedule.at).toISOString().slice(11, 16),
    "20:00", // 00:00 по Дубаю
  );
});

test("24:00 не выдумывает лишних дней", () => {
  assert.deepEqual(normalizeWall("2026-12-05", "24:00"), {
    date: "2026-12-06",
    time: "00:00",
  });
  assert.deepEqual(normalizeWall("2026-12-05", "23:59"), {
    date: "2026-12-05",
    time: "23:59",
  });
  assert.equal(wallDateFor("2026-12-05", "24:00"), "2026-12-06");
  assert.equal(wallDateFor("2026-12-05", "10:00"), "2026-12-05");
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

// --- 5. Границы поля времени ---

test("у сегодняшней карточки нижняя граница — ближайшая будущая минута", () => {
  const now = new Date("2026-12-01T12:30:45+04:00").getTime();
  const b = timeBoundsFor("2026-12-01", now);
  assert.equal(b.min, 12 * 60 + 31);
  assert.equal(b.max, 24 * 60);
});

test("у будущего дня разрешены все сутки, сверху 24:00", () => {
  const now = new Date("2026-12-01T12:30:00+04:00").getTime();
  const b = timeBoundsFor("2026-12-05", now);
  assert.equal(b.min, 0);
  assert.equal(b.max, 24 * 60);
});

test("день карточки берётся в её же часовом поясе", () => {
  // 22:30 по Дубаю — это ещё 1 декабря по Дубаю, хотя в UTC уже 18:30.
  const now = new Date("2026-12-01T22:30:00+04:00").getTime();
  const b = timeBoundsFor("2026-12-01", now, { schedule: base });
  assert.equal(b.min, 22 * 60 + 31);
});
