import test from "node:test";
import assert from "node:assert/strict";

import {
  hasPastOccurrence,
  PAST_TIME_MESSAGE,
} from "../src/domain/calendar.js";
import { buildGroup } from "../src/domain/groups.js";
import { parseEditor } from "../src/domain/home-editor.js";
import { pastNotice } from "../src/domain/draft-model.js";

// 25 ноября 2026, 16:00 — «сейчас» для всех проверок.
const NOW = new Date(2026, 10, 25, 16, 0, 0);
const MS = NOW.getTime();

/** Расписание на конкретные дни и времена. */
const at = (dates, times) => ({
  kind: "dates",
  dates,
  times,
  timezoneMode: "deviceLocal",
});

// --- Сообщение о прошедшем времени ---

test("формулировка одна на всё приложение", () => {
  assert.equal(PAST_TIME_MESSAGE, "Проверьте время/дату!");
});

test("прошедшее сегодняшнее время определяется", () => {
  assert.equal(hasPastOccurrence(at(["2026-11-25"], ["10:00"]), MS), true);
});

test("будущее сегодняшнее время не считается прошедшим", () => {
  assert.equal(hasPastOccurrence(at(["2026-11-25"], ["18:00"]), MS), false);
});

test("вчерашний день — прошедший", () => {
  assert.equal(hasPastOccurrence(at(["2026-11-24"], ["10:00"]), MS), true);
});

test("завтрашний день — не прошедший", () => {
  assert.equal(hasPastOccurrence(at(["2026-11-26"], ["10:00"]), MS), false);
});

test("одна прошедшая дата среди будущих — уже повод предупредить", () => {
  assert.equal(
    hasPastOccurrence(at(["2026-11-24", "2026-11-26"], ["10:00"]), MS),
    true,
  );
});

test("все времена в будущем на будущей дате", () => {
  assert.equal(
    hasPastOccurrence(at(["2026-11-26"], ["09:00", "18:00"]), MS),
    false,
  );
});

test("одно из времён сегодня уже прошло — предупреждаем", () => {
  assert.equal(
    hasPastOccurrence(at(["2026-11-25"], ["10:00", "18:00"]), MS),
    true,
  );
});

// --- Сохранение ---

test("сохранение прошедшего времени показывает сообщение", () => {
  assert.throws(
    () => buildGroup({ text: "Позвонить", dates: ["2026-11-24"], times: ["10:00"] }, MS),
    /Проверьте время\/дату!/,
  );
});

test("сохранение будущего времени проходит", () => {
  assert.doesNotThrow(() =>
    buildGroup({ text: "Позвонить", dates: ["2026-11-26"], times: ["10:00"] }, MS),
  );
});

test("раньше здесь были разные формулировки — проверяем, что их нет", () => {
  // Смысл теста: человек не должен встречать «часть выбранных дат или
  // времён уже прошла» и «нет будущих срабатываний» — это об одной ошибке.
  try {
    buildGroup({ text: "Позвонить", dates: ["2026-11-24"], times: ["10:00"] }, MS);
    assert.fail("должно было отклонить");
  } catch (e) {
    assert.equal(e.message, PAST_TIME_MESSAGE);
    assert.ok(!/часть выбранных/i.test(e.message));
    assert.ok(!/нет будущих/i.test(e.message));
  }
});

test("правка существующего напоминания не блокируется прошлым", () => {
  // allowPast: правило уже стоит, человек меняет только текст.
  assert.doesNotThrow(() =>
    buildGroup(
      { text: "Новый текст", dates: ["2026-11-24"], times: ["10:00"] },
      MS,
      { allowPast: true },
    ),
  );
});

// --- Предупреждение при вводе (то же, что видит человек в поле) ---

/** Предупреждение, которое редактор показывает для этой фразы. */
function noticeFor(phrase) {
  const d = parseEditor(phrase, { selectedDates: [] }, NOW, { dates: true });
  return pastNotice(d, NOW);
}

test("«сегодня в 10 утра» — время прошло, предупреждаем", () => {
  assert.equal(noticeFor("напомни сегодня в 10 утра позвонить"), PAST_TIME_MESSAGE);
});

test("«сегодня в 18:00» — время впереди, молчим", () => {
  assert.equal(noticeFor("напомни сегодня в 18:00 позвонить"), "");
});

test("«завтра в 10:00» — молчим", () => {
  assert.equal(noticeFor("напомни завтра в 10:00 позвонить"), "");
});

// --- Дата не названа: напоминание встанет на сегодня ---
//
// Раньше эти случаи проходили молча: проверка смотрела только на отмеченные
// даты, а при фразе без даты список дат пуст. Человек узнавал о прошедшем
// времени только по кнопке «Готово», да и то текстом ошибки.

test("«выйти в 13 часов» — время прошло, предупреждаем сразу при вводе", () => {
  assert.equal(noticeFor("выйти в 13 часов"), PAST_TIME_MESSAGE);
});

test("«выйти в 18 часов» — время впереди, молчим", () => {
  assert.equal(noticeFor("выйти в 18 часов"), "");
});

test("«позвонить в 10 утра» без даты — тоже прошедшее время", () => {
  // Дату не называли, напоминание встанет на сегодня: 10:00 уже прошло.
  assert.equal(noticeFor("позвонить в 10 утра"), PAST_TIME_MESSAGE);
});

test("без времени предупреждать не о чем", () => {
  assert.equal(noticeFor("позвонить маме"), "");
});

test("повторяющееся напоминание не пугаем прошлым временем", () => {
  // «каждый понедельник в 9 утра» — сегодня 9:00 уже прошло, но следующее
  // срабатывание впереди, и предупреждение было бы ложным.
  assert.equal(noticeFor("каждый понедельник в 9 утра позвонить"), "");
  assert.equal(noticeFor("каждый день в 9 утра позвонить"), "");
});

test("«через 2 часа» — время впереди, молчим", () => {
  assert.equal(noticeFor("через 2 часа позвонить"), "");
});

test("«через час» поздно вечером — это завтра, предупреждать не о чем", () => {
  // 23:30 плюс час — 00:30 следующего дня. Если подставить сегодняшний день,
  // получилось бы ложное «время прошло».
  const late = new Date(2026, 10, 25, 23, 30, 0);
  const d = parseEditor("через 1 час позвонить", { selectedDates: [] }, late, {
    dates: true,
  });
  assert.equal(d.times[0], "00:30");
  assert.equal(pastNotice(d, late), "");
});

test("сохранение «выйти в 13 часов» отклоняется тем же текстом", () => {
  // Предупреждение и отказ должны говорить одно и то же: человек уже видел
  // эту строку при вводе.
  const d = parseEditor("выйти в 13 часов", { selectedDates: [] }, NOW, {
    dates: true,
  });
  assert.throws(
    () => buildGroup({ ...d, text: "Выйти" }, MS),
    /Проверьте время\/дату!/,
  );
});
