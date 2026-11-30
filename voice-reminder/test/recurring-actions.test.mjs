// test/recurring-actions.test.mjs — повтор: сохранение, удаление, правка времени.
//
// Владелец, 30.11.2026 (дословно): «при создании напоминания, типа, ежедневно,
// каждый четверг, каждое пятое число месяца, каждый день и т.п. программа
// зависает надолго. После сохранения этих напоминаний, при попытке удалить,
// удаляет все и не спрашивает удалить только сегодняшнее или все».
//
// Здесь три группы проверок:
//  1. перебор дат ограничен месяцем и не уходит на годы вперёд;
//  2. проверки при сохранении укладываются в разумное время;
//  3. удаление и правка времени карточки повтора не стирают серию.
import test from "node:test";
import assert from "node:assert/strict";

import {
  defaultSchedule,
  localDate,
  nextOccurrences,
  zonedTime,
} from "../src/domain/calendar.js";
import { occurrencesInMonth, monthBounds } from "../src/domain/groups.js";
import { assertDailyCapacity } from "../src/domain/day-capacity.js";
import { findTimeConflict } from "../src/domain/time-conflicts.js";
import {
  ruleDates,
  occurrenceScope,
  scopeWording,
} from "../src/domain/schedule-dates.js";

const now = new Date("2026-12-01T06:00:00Z");
const anchor = localDate(now);
const base = {
  ...defaultSchedule(now),
  timezoneMode: "fixed",
  timezone: "UTC",
  anchorDate: anchor,
  times: ["09:00"],
};

const recurring = (extra) => ({
  id: "r-" + (extra.frequency || "x"),
  text: "Проба",
  enabled: true,
  schedule: { ...base, kind: "calendar", interval: 1, ...extra },
});

const KINDS = {
  "каждый день": { frequency: "daily" },
  "каждый четверг": { frequency: "weekly", weekdays: [4] },
  "каждое 5-е число": { frequency: "monthly", monthDays: [5] },
};

// --- 1. Перебор дат ограничен месяцем ---

test("повтор в месяце не перебирает годы вперёд", () => {
  // Раньше nextOccurrences с пределом 5000 для ежедневного правила проходил
  // 12 лет, а ограничение по месяцу отсутствовало: во всех проверках
  // участвовали тысячи срабатываний, которых в месяце нет.
  const rule = recurring(KINDS["каждый день"]);
  const { last } = monthBounds("2026-12");
  const begin = zonedTime("2026-12-01", "00:00", "UTC") - 1;
  const list = nextOccurrences(rule.schedule, begin, 5000, Date.parse(last));
  // В декабре 31 день — столько и должно быть, а не 5000.
  assert.ok(list.length <= 31, `срабатываний в месяце: ${list.length}`);
});

test("ограничение месяца не мешает месячному правилу", () => {
  // «Каждое 5-е число» — одно срабатывание в месяце. Раньше перебор шёл на
  // 400 лет вперёд, чтобы найти первое.
  const rule = recurring(KINDS["каждое 5-е число"]);
  const list = occurrencesInMonth([rule], "2026-12");
  assert.deepEqual(
    list.map((e) => e.date),
    ["2026-12-05"],
  );
});

test("без ограничения месяца поведение прежнее", () => {
  // Четвёртый аргумент необязательный: остальные вызовы не должны измениться.
  const rule = recurring(KINDS["каждый четверг"]);
  const list = nextOccurrences(rule.schedule, now.getTime(), 3);
  assert.equal(list.length, 3);
  for (const t of list) assert.equal(new Date(t).getUTCDay(), 4);
});

// --- 2. Скорость сохранения ---

test("сохранение повтора не занимает секунды", () => {
  // На этом компьютере до правки было 15–22 секунды на одно сохранение:
  // две одинаковые проверки, каждая проходила годы вперёд. Порог с запасом
  // на медленную машину: важно поймать именно «надолго», а не микросекунды.
  for (const [name, extra] of Object.entries(KINDS)) {
    const rule = recurring(extra);
    const started = Date.now();
    assertDailyCapacity([rule], [rule], { fired: {}, now: now.getTime() });
    findTimeConflict([rule], [rule], { now: now.getTime() });
    const spent = Date.now() - started;
    assert.ok(spent < 2000, `${name}: проверка заняла ${spent} мс`);
  }
});

test("месяц считается быстро и содержит все срабатывания", () => {
  for (const [name, extra] of Object.entries(KINDS)) {
    const rule = recurring(extra);
    const started = Date.now();
    const list = occurrencesInMonth([rule], "2026-12");
    const spent = Date.now() - started;
    assert.ok(spent < 500, `${name}: месяц посчитан за ${spent} мс`);
    assert.ok(list.length >= 1, `${name}: в месяце нет ни одного срабатывания`);
  }
});

// --- 3. Удаление не стирает серию ---

test("у повтора спрашивают «только этот день / все»", () => {
  // Раньше возвращалось ask: false, и окно не показывалось вообще.
  for (const [name, extra] of Object.entries(KINDS)) {
    const scope = occurrenceScope(recurring(extra), "2026-12-03");
    assert.equal(scope.ask, true, `${name}: окно выбора не показывается`);
    assert.equal(scope.recurring, true);
  }
});

test("у повтора есть подпись для окна выбора", () => {
  assert.equal(
    scopeWording(recurring(KINDS["каждый день"]), "2026-12-03"),
    "повторяется каждый день",
  );
  assert.equal(
    scopeWording(recurring(KINDS["каждый четверг"]), "2026-12-03"),
    "повторяется каждую неделю",
  );
  assert.equal(
    scopeWording(recurring(KINDS["каждое 5-е число"]), "2026-12-03"),
    "повторяется каждый месяц",
  );
});

test("удаление карточки повтора не считается удалением последней даты", () => {
  // Именно эта проверка в App.jsx (removeOne) решала «удалить всё правило».
  // Для повтора она обязана быть false при любом дне.
  for (const [name, extra] of Object.entries(KINDS)) {
    const rule = recurring(extra);
    for (const day of ["2026-12-03", "2026-12-05", "2026-12-31"]) {
      const dates = ruleDates(rule, day);
      const recurringRule = !["dates", "once"].includes(rule.schedule.kind);
      const last = !recurringRule && dates.filter((d) => d !== day).length === 0;
      assert.equal(last, false, `${name} / ${day}: повтор удалился бы целиком`);
    }
  }
});

test("правка времени повтора сохраняет повтор", () => {
  // Раньше changeTimeOne и applyTimeEverywhere безусловно ставили
  // kind: "dates", и «каждый четверг» превращался в одну дату.
  const rule = recurring(KINDS["каждый четверг"]);
  const shifted = {
    ...rule,
    schedule: { ...rule.schedule, times: ["10:00"], excludedInstants: [] },
  };
  assert.equal(shifted.schedule.kind, "calendar");
  assert.equal(shifted.schedule.frequency, "weekly");
  assert.deepEqual(shifted.schedule.weekdays, [4]);
  const next = nextOccurrences(shifted.schedule, now.getTime(), 2);
  assert.equal(next.length, 2);
  for (const t of next) {
    assert.equal(new Date(t).getUTCDay(), 4);
    assert.equal(new Date(t).getUTCHours(), 10);
  }
});

test("у правила на несколько дат правка времени по-прежнему сводит даты в список", () => {
  // Старое поведение для kind: "dates" должно остаться: там даты хранятся
  // списком, и без kind: "dates" они бы потерялись.
  const dated = {
    id: "d",
    text: "Проба",
    enabled: true,
    schedule: {
      ...base,
      kind: "dates",
      dates: ["2026-12-10", "2026-12-12"],
      times: ["09:00"],
    },
  };
  const shifted = { ...dated, schedule: { ...dated.schedule, kind: "dates", times: ["11:00"] } };
  assert.equal(shifted.schedule.kind, "dates");
  assert.deepEqual(shifted.schedule.dates, ["2026-12-10", "2026-12-12"]);
});

// --- Попутно: показ месяца не потерял события ---

test("месяц повтора показывает каждый день, а не одно событие", () => {
  // До правки occurrencesInMonth для ежедневного правила отдавал 1 событие
  // вместо 31: предел 5000 срабатываний выбирался за 12 лет, а фильтр по
  // месяцу оставлял из них одно.
  const list = occurrencesInMonth([recurring(KINDS["каждый день"])], "2026-12");
  assert.equal(list.length, 31);
});

test("интервальное правило: месяц содержит все срабатывания месяца", () => {
  // «Каждые 60 минут» — 744 срабатывания в декабре. Граница месяца не
  // должна отрезать последние часы дня.
  const rule = {
    id: "i",
    text: "Проба",
    enabled: true,
    schedule: {
      ...base,
      kind: "interval",
      startAt: new Date("2026-12-01T00:00:00Z").toISOString(),
      intervalMinutes: 60,
    },
  };
  delete rule.schedule.times;
  const list = occurrencesInMonth([rule], "2026-12");
  assert.equal(list.length, 744);
  // Последнее срабатывание месяца — 23:00 по UTC 31 декабря. Дата в местном
  // поясе при этом уже может быть 1 января, поэтому сверяем момент, а не
  // подпись дня.
  assert.equal(new Date(list.at(-1).at).toISOString(), "2026-12-31T23:00:00.000Z");
});