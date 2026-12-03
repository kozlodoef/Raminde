import test from "node:test";
import assert from "node:assert/strict";

import {
  ruleDates,
  spansSeveralDays,
  ruleOccurrenceCount,
  occurrenceScope,
  scopeWording,
} from "../src/domain/schedule-dates.js";
import { UI_SOUNDS, playUiSound } from "../src/lib/ui-sounds.js";
import {
  canStepTimeDigit,
  digitsToMinutes,
  formatTimeDigits,
  parseTimeDigits,
  parseTimeMinutes,
  stepTimeDigit,
} from "../src/lib/flip-time.js";

const dated = (dates) => ({ schedule: { kind: "dates", dates } });
const once = (at) => ({ schedule: { kind: "once", at } });
const daily = () => ({ schedule: { kind: "calendar", frequency: "daily" } });

// --- Сколько дат у напоминания ---

test("одна дата — это одно событие", () => {
  assert.equal(ruleDates(dated(["2026-11-24"])).length, 1);
  assert.equal(spansSeveralDays(dated(["2026-11-24"])), false);
});

test("несколько дат требуют выбора «только это / все»", () => {
  const r = dated(["2026-11-24", "2026-11-26"]);
  assert.equal(ruleDates(r).length, 2);
  assert.equal(spansSeveralDays(r), true);
});

test("повторяющиеся даты не удваивают счёт", () => {
  assert.deepEqual(ruleDates(dated(["2026-11-24", "2026-11-24"])), [
    "2026-11-24",
  ]);
});

test("разовое напоминание считается по своей дате", () => {
  const r = once(new Date("2026-11-24T19:30:00").toISOString());
  assert.deepEqual(ruleDates(r), ["2026-11-24"]);
  assert.equal(spansSeveralDays(r), false);
});

test("ежедневное правило не считается серией дат", () => {
  // У повторов нет списка дат: спрашивать «только этот день или все» не о чем.
  assert.deepEqual(ruleDates(daily()), []);
  assert.equal(spansSeveralDays(daily()), false);
});

test("правило без расписания не ломает разбор", () => {
  assert.deepEqual(ruleDates(undefined), []);
  assert.deepEqual(ruleDates({}), []);
});

// --- Звуки интерфейса ---

test("звуки действий объявлены", () => {
  assert.deepEqual(UI_SOUNDS.sort(), [
    "confirm",
    "delete",
    "edit",
    "month",
    "press",
    "start",
    "tick",
    "toggle",
  ]);
});

test("проигрывание звука без браузера не падает", () => {
  // В Node нет AudioContext: функция должна молча ничего не сделать, а не
  // бросить исключение — иначе удаление напоминания сломается в тестах.
  assert.doesNotThrow(() => playUiSound("delete"));
  assert.doesNotThrow(() => playUiSound("unknown"));
});

test("выключенный звук не проигрывается", () => {
  assert.doesNotThrow(() => playUiSound("delete", { enabled: false }));
});

// --- Сколько всего срабатываний у правила ---

test("одна дата и одно время — одно событие", () => {
  assert.equal(ruleOccurrenceCount(dated(["2026-11-24"])), 1);
});

test("одна дата и два времени считаются двумя событиями", () => {
  const r = {
    schedule: {
      kind: "dates",
      dates: ["2026-11-24"],
      times: ["09:00", "12:00"],
    },
  };
  assert.equal(ruleOccurrenceCount(r), 2);
});

test("две даты и два времени — четыре события", () => {
  const r = {
    schedule: {
      kind: "dates",
      dates: ["2026-11-24", "2026-11-26"],
      times: ["09:00", "12:00"],
    },
  };
  assert.equal(ruleOccurrenceCount(r), 4);
});

test("одна дата с двумя временами не считается несколькими датами", () => {
  // Ошибка, которую замечал человек: «запланировано на несколько дат»
  // появлялось, хотя дата была одна. Спрашивать нужно только при
  // нескольких ДАТАХ, а не при нескольких временах в один день.
  const r = {
    schedule: {
      kind: "dates",
      dates: ["2026-11-24"],
      times: ["09:00", "12:00"],
    },
  };
  const s = occurrenceScope(r);
  assert.equal(s.ask, false);
  assert.equal(s.multiDay, false);
  assert.equal(scopeWording(r), "запланировано один раз");
});

test("две даты с одним временем требуют выбора", () => {
  const r = {
    schedule: {
      kind: "dates",
      dates: ["2026-11-24", "2026-11-26"],
      times: ["09:00"],
    },
  };
  const s = occurrenceScope(r);
  assert.equal(s.ask, true);
  assert.equal(s.multiDay, true);
  assert.match(scopeWording(r), /несколько дат/);
});

test("разовое напоминание — одно событие", () => {
  assert.equal(
    ruleOccurrenceCount(once(new Date("2026-11-24T19:30:00").toISOString())),
    1,
  );
});

test("повтор не имеет конечного числа событий", () => {
  assert.equal(ruleOccurrenceCount(daily()), 0);
  assert.equal(ruleOccurrenceCount(undefined), 0);
});

// --- Перекидные цифры времени ---

test("разбор времени в четыре цифры", () => {
  assert.deepEqual(parseTimeDigits("15:00"), [1, 5, 0, 0]);
  assert.deepEqual(parseTimeDigits("07:30"), [0, 7, 3, 0]);
  assert.deepEqual(parseTimeDigits("9:5"), [0, 9, 0, 5]);
  assert.deepEqual(parseTimeDigits("00:00"), [0, 0, 0, 0]);
});

test("сборка строки из цифр", () => {
  assert.equal(formatTimeDigits([1, 5, 0, 0]), "15:00");
  assert.equal(formatTimeDigits([0, 7, 3, 0]), "07:30");
});

test("минуты: «единицы минут» — шаг 1, 15:58 → 15:59", () => {
  let d = parseTimeDigits("15:58");
  d = stepTimeDigit(d, 3, 1);
  assert.equal(formatTimeDigits(d), "15:59");
});

test("минуты: «десятки минут» — шаг 10, 15:03 → 15:13", () => {
  // В-37 (жалоба владельца 03.12.2026): «я перевожу десятки минут, а они
  // переводятся по 1 минуте». Стрелка под разрядом двигает именно разряд.
  let d = parseTimeDigits("15:03");
  d = stepTimeDigit(d, 2, 1);
  assert.equal(formatTimeDigits(d), "15:13");
  d = parseTimeDigits("15:53");
  d = stepTimeDigit(d, 2, -1);
  assert.equal(formatTimeDigits(d), "15:43");
});

test("часы: «десятки часов» — шаг 10, 12:00 → 22:00", () => {
  // В-37: «нажимаю перевод десятков часов, а они переводятся по 1 часу».
  let d = parseTimeDigits("12:00");
  d = stepTimeDigit(d, 0, 1);
  assert.equal(formatTimeDigits(d), "22:00");
  d = parseTimeDigits("12:00");
  d = stepTimeDigit(d, 0, -1);
  assert.equal(formatTimeDigits(d), "02:00");
});

test("часы: «единицы часов» — шаг 1, 20:00 → 21:00", () => {
  let d = parseTimeDigits("20:00");
  d = stepTimeDigit(d, 1, 1);
  assert.equal(formatTimeDigits(d), "21:00");
  d = parseTimeDigits("20:00");
  d = stepTimeDigit(d, 1, -1);
  assert.equal(formatTimeDigits(d), "19:00");
});

test("шаг не выходит за 24:00: 20:00 + 10 часов → 24:00, не 06:00", () => {
  // Прежний дефект В-33: 20 + 10 = 30 → 30 % 24 = 06. Теперь упираемся в
  // верхний предел, а не оборачиваемся через полночь.
  let d = parseTimeDigits("20:00");
  d = stepTimeDigit(d, 0, 1);
  assert.equal(formatTimeDigits(d), "24:00");
  assert.equal(digitsToMinutes(d), 24 * 60);
});

test("шаг не уходит ниже нуля: 05:00 − 10 часов → 00:00", () => {
  let d = parseTimeDigits("05:00");
  d = stepTimeDigit(d, 0, -1);
  assert.equal(formatTimeDigits(d), "00:00");
});

test("из минуты 55 шаг десятков минут упирается в 24:00", () => {
  let d = parseTimeDigits("23:55");
  d = stepTimeDigit(d, 2, 1);
  assert.equal(formatTimeDigits(d), "24:00");
});

test("нижняя граница держит стрелки: до 12:00 время не опускается", () => {
  const bounds = { min: 12 * 60, max: 24 * 60 };
  let d = parseTimeDigits("12:30");
  d = stepTimeDigit(d, 0, -1, bounds);
  assert.equal(formatTimeDigits(d), "12:00");
  assert.equal(canStepTimeDigit(d, 0, -1, bounds), false);
  assert.equal(canStepTimeDigit(d, 3, -1, bounds), false);
  assert.equal(canStepTimeDigit(d, 3, 1, bounds), true);
});

test("у 24:00 стрелка вверх гаснет, вниз — работает", () => {
  const d = parseTimeDigits("24:00");
  assert.equal(canStepTimeDigit(d, 0, 1, undefined), false);
  assert.equal(canStepTimeDigit(d, 3, 1, undefined), false);
  assert.equal(canStepTimeDigit(d, 3, -1, undefined), true);
});

test("разбор и сборка 24:00", () => {
  assert.equal(formatTimeDigits(parseTimeDigits("24:00")), "24:00");
  assert.equal(parseTimeMinutes("24:00"), 1440);
  assert.equal(parseTimeMinutes("23:59"), 1439);
  assert.ok(Number.isNaN(parseTimeMinutes("25:00")));
  assert.ok(Number.isNaN(parseTimeMinutes("12:75")));
});
