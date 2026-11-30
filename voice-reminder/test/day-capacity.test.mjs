import test from "node:test";
import assert from "node:assert/strict";
import {
  assertDailyCapacity,
  daySegments,
} from "../src/domain/day-capacity.js";
import { COLORS } from "../src/domain/groups.js";
import { MAX_REMINDERS_PER_DAY } from "../src/domain/access.js";
import { zone } from "../src/domain/calendar.js";
const day = "2026-11-08";
// Часовой пояс — пояс машины, а не UTC: срабатывания группируются по местным
// дням, и «24 часа в одни сутки» получается только там, где время правила и
// местное время совпадают. На UTC тест зависел бы от пояса машины.
//
// У двух разных напоминаний не может быть одна дата и одно время
// (domain/time-conflicts.js), поэтому тестовые правила занимают разные часы.
const rule = (id, n = 1, dates = [day]) => ({
  id,
  text: id,
  enabled: true,
  color: COLORS[Number(id) || 0],
  schedule: {
    kind: "dates",
    timezoneMode: "fixed",
    timezone: zone(),
    dates,
    times: Array.from(
      { length: n },
      (_, i) => String(i).padStart(2, "0") + ":00",
    ),
  },
});
/** Правило на одно время; время задаётся явно. */
const at = (id, time, dates = [day]) => ({
  ...rule(id),
  schedule: {
    ...rule(id).schedule,
    dates,
    times: [String(time)],
  },
});
/** Правило на несколько времён; часы задаются явно. */
const times = (id, list, dates = [day]) => ({
  ...rule(id),
  schedule: { ...rule(id).schedule, dates, times: list.map(String) },
});
/** Сколько часов в сутках — столько и мест в самом плотном дне. */
const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0") + ":00");
// Предел на день — 24, по числу часов. Раньше было 12, и это упиралось
// в обычный плотный день.
//
// 30.11.2026 предел снят на время приёмки: FREE_REMINDERS_PER_DAY и
// MAX_REMINDERS_PER_DAY в access.js стали null. Тесты, которые проверяли
// отказ, помечены `limitOn` и снова заработают сами, когда в access.js
// вернут число. Удалять их нельзя: они — описание того, как предел должен
// себя вести, и без них возвращать его будет вслепую.
const limitOn = MAX_REMINDERS_PER_DAY === null ? test.skip : test;
limitOn("24 occurrences on one day are accepted; 25 are rejected", () => {
  // Двадцать три напоминания на свои часы плюс одно — ровно сутки.
  const saved = HOURS.slice(0, 23).map((h) => at("e" + h, h));
  assert.doesNotThrow(() => assertDailyCapacity(saved, [at("last", HOURS[23])]));
  // Двадцать пятое место отклоняется сообщением о дневном пределе. Время у
  // него своё (23:30), поэтому сообщение — именно про переполненный день, а
  // не про столкновение с другим напоминанием.
  assert.throws(
    () =>
      assertDailyCapacity([...saved, at("last", HOURS[23])], [
        at("overflow", "23:30"),
      ]),
    /Максимум — 24/,
  );
});
limitOn("multiple times consume multiple places on each selected day", () => {
  // 22 напоминания на два дня: на 09.11 осталось два свободных часа из 24.
  // Три новых времени на этот день переполняют его.
  const saved = HOURS.slice(0, 22).map((h) =>
    at("e" + h, h, [day, "2026-11-09"]),
  );
  assert.throws(
    () =>
      assertDailyCapacity(saved, [
        times("three", [HOURS[22], HOURS[23], "23:30"], ["2026-11-09"]),
      ]),
    /напоминаний/,
  );
});
test("editing a group replaces old occurrences, rather than doubling their count", () => {
  const saved = HOURS.map((h) => at("e" + h, h));
  assert.doesNotThrow(() =>
    assertDailyCapacity(saved, [{ ...saved[0], text: "Edited" }]),
  );
});
limitOn("batch is validated together before any groups are saved", () => {
  // 23 занятых часа и два новых времени (23:00 и 23:30) — по отдельности
  // каждое помещается, вместе переполняют день. Проверка должна отклонять
  // пачку целиком, а не сохранять первое и спотыкаться на втором.
  const saved = HOURS.slice(0, 23).map((h) => at("e" + h, h));
  assert.throws(
    () =>
      assertDailyCapacity(saved, [
        at("a", HOURS[23]),
        at("b", "23:30"),
      ]),
    /Максимум — 24/,
  );
});
limitOn("explicit dates far beyond a year still respect the limit", () => {
  const future = "2080-01-04",
    saved = HOURS.slice(0, 23).map((h) => at("e" + h, h, [future]));
  assert.throws(
    () =>
      assertDailyCapacity(saved, [
        times("future", [HOURS[23], "23:30"], [future]),
      ]),
    /Максимум — 24/,
  );
});
test("paused new group does not consume places", () => {
  const saved = HOURS.map((h) => at("e" + h, h));
  assert.doesNotThrow(() =>
    assertDailyCapacity(saved, [{ ...at("paused", HOURS[5]), enabled: false }]),
  );
});
test("ring deduplicates stored occurrence and its preview", () => {
  const e = { id: "a@1", reminderId: "a", date: day, at: 1, color: COLORS[0] };
  assert.equal(
    daySegments([e, e], day, { dates: [day], draftId: "a", color: COLORS[1] })
      .length,
    1,
  );
});
test("new selection appends a pending sector without modifying stored colour", () => {
  const e = { id: "a@1", reminderId: "a", date: day, at: 1, color: COLORS[0] };
  const v = daySegments([e], day, {
    dates: [day],
    draftId: "b",
    color: COLORS[1],
  });
  assert.equal(v.length, 2);
  assert.equal(v[0].color, COLORS[0]);
  assert.equal(v[1].color, COLORS[1]);
  assert.equal(v[1].pending, true);
});
test("one group at three times has three identically coloured segments", () => {
  const v = daySegments(
    [1, 2, 3].map((at) => ({
      id: "a@" + at,
      reminderId: "a",
      date: day,
      at,
      color: COLORS[0],
    })),
    day,
  );
  assert.equal(v.length, 3);
  assert.equal(new Set(v.map((x) => x.color)).size, 1);
});
test("24 default colours are distinct", () =>
  assert.equal(new Set(COLORS).size, 24));

// --- Прозвучавшие напоминания занимают место в дне ---
//
// Предел в три напоминания на бесплатной версии обходился бы в два нажатия:
// поставить напоминание, дождаться, удалить его. Поэтому место занимает не
// только запланированное напоминание, но и прозвучавшее.
//
// Предел здесь передаётся числом явно, а не берётся из access.js: проверяется
// поведение самой проверки, и оно не должно меняться вместе с настройкой.
const free = (saved, next, fired) =>
  assertDailyCapacity(saved, [next], { fired, maxPerDay: 3 });

test("прозвучавшее напоминание не освобождает день после удаления", () => {
  // Три напоминания прозвучали, их удалили — правил не осталось, день закрыт.
  const fired = { [day]: ["a@1", "b@2", "c@3"] };
  assert.throws(() => free([], rule("new"), fired), /прозвучало 3/);
});
test("прозвучавшее напоминание считается вместе с запланированным", () => {
  const fired = { [day]: ["a@1", "b@2"] };
  assert.doesNotThrow(() => free([], rule("third"), fired));
  assert.throws(() => free([], rule("third", 2), fired), /предел подписки/);
});
test("одно и то же напоминание не считается дважды", () => {
  // Напоминание и запланировано, и уже прозвучало — это одно место, не два.
  const fired = { [day]: ["a@1"] };
  assert.doesNotThrow(() => free([], rule("a"), fired));
  assert.throws(() => free([], rule("b", 3), fired), /предел подписки/);
});
test("прозвучавшее в другой день не закрывает этот", () => {
  const fired = { "2026-11-09": ["a@1", "b@2", "c@3"] };
  assert.doesNotThrow(() => free([], rule("new"), fired));
});
test("без сведений о срабатываниях предел считается как раньше", () => {
  // Старые данные без поля fired не должны внезапно блокировать сохранение.
  assert.doesNotThrow(() => free([], rule("a"), undefined));
  assert.doesNotThrow(() => free([], rule("a"), {}));
});
test("сообщение о закрытом дне объясняет, что удаление не помогает", () => {
  const fired = { [day]: ["a@1", "b@2", "c@3"] };
  assert.throws(
    () => free([], rule("new"), fired),
    /Удаление их день не освобождает/,
  );
});

test("a thirteenth draft sector never displaces a saved sector", () => {
  const saved = Array.from({ length: 12 }, (_, i) => ({
    id: "s@" + i,
    reminderId: "saved-" + i,
    date: day,
    at: i + 1,
    color: COLORS[i],
  }));
  const pending = {
    id: "d@0",
    reminderId: "draft",
    date: day,
    at: 0,
    color: COLORS[0],
  };
  const segments = daySegments([...saved, pending], day, { draftId: "draft" });
  assert.equal(segments.length, 13);
  assert.ok(segments.slice(0, 12).every((s) => !s.pending));
});
