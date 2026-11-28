// Одно напоминание на одно время.
//
// Правило владельца: нельзя ставить разные напоминания на одну и ту же дату и
// одно и то же время. Сообщение всегда ровно одно:
//   «На это время назначено другое напоминание! Измените время/дату!»
//
// Проверяем через настоящий путь сохранения (repository.putReminder), а не
// только через функцию проверки: важно, что второе напоминание действительно
// НЕ сохраняется, а введённое остаётся у человека.
import test from "node:test";
import assert from "node:assert/strict";

import * as repo from "../src/domain/repository.js";
import {
  findTimeConflict,
  TIME_CONFLICT_MESSAGE,
} from "../src/domain/time-conflicts.js";
import { timeClashNotice } from "../src/domain/draft-model.js";
import { localDate, zone } from "../src/domain/calendar.js";

const KEY = "raminde.v2";
const LIMIT = 24;

let store;
function freshStore() {
  store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
}
const saved = () => JSON.parse(store.get(KEY) || "null");
const dayAfter = (n) => localDate(new Date(Date.now() + n * 86400000));

function reminder(id, date, times) {
  return {
    id,
    text: "напоминание " + id,
    enabled: true,
    createdAt: Date.now(),
    schedule: {
      kind: "dates",
      dates: [date],
      times: Array.isArray(times) ? times : [times],
      timezoneMode: "deviceLocal",
    },
  };
}

/** Сохраняет напоминание; возвращает текст отказа или null при успехе. */
async function add(rule, maxPerDay = LIMIT) {
  try {
    await repo.putReminder(rule, { maxPerDay });
    return null;
  } catch (e) {
    return e.message;
  }
}

// --- Сохранение отклоняется ---

test("второе напоминание на ту же дату и то же время отклоняется", async () => {
  freshStore();
  const d = dayAfter(1);
  assert.equal(await add(reminder("a", d, "10:00")), null);
  assert.equal(
    await add(reminder("b", d, "10:00")),
    TIME_CONFLICT_MESSAGE,
  );
  // Отказ не ложный: сохранилось ровно одно напоминание.
  assert.deepEqual(
    saved().reminders.map((r) => r.id),
    ["a"],
  );
});

test("текст отказа — дословно формулировка владельца", async () => {
  freshStore();
  const d = dayAfter(1);
  await add(reminder("a", d, "10:00"));
  const message = await add(reminder("b", d, "10:00"));
  assert.equal(
    message,
    "На это время назначено другое напоминание! Измените время/дату!",
  );
});

test("то же время в другой день сохраняется", async () => {
  freshStore();
  const d1 = dayAfter(1),
    d2 = dayAfter(2);
  assert.equal(await add(reminder("a", d1, "10:00")), null);
  assert.equal(await add(reminder("b", d2, "10:00")), null);
  assert.equal(saved().reminders.length, 2);
});

test("другое время в тот же день сохраняется", async () => {
  freshStore();
  const d = dayAfter(1);
  assert.equal(await add(reminder("a", d, "10:00")), null);
  assert.equal(await add(reminder("b", d, "10:01")), null);
  assert.equal(saved().reminders.length, 2);
});

test("занятым считается каждое время правила, а не только первое", async () => {
  freshStore();
  const d = dayAfter(1);
  await add(reminder("a", d, ["10:00", "11:00", "12:00"]));
  assert.equal(await add(reminder("b", d, "12:00")), TIME_CONFLICT_MESSAGE);
  assert.equal(await add(reminder("c", d, "13:00")), null);
});

test("мешает только то время, что совпало", async () => {
  // «10:00» занято, «13:00» свободно: отказ не должен переноситься на всё
  // напоминание целиком.
  freshStore();
  const d = dayAfter(1);
  await add(reminder("a", d, "10:00"));
  assert.equal(
    await add(reminder("b", d, ["10:00", "13:00"])),
    TIME_CONFLICT_MESSAGE,
  );
  assert.equal(await add(reminder("b", d, "13:00")), null);
});

test("с подпиской правило тоже действует", async () => {
  // Двух дел в одну минуту не сделать ни с подпиской, ни без неё.
  freshStore();
  const d = dayAfter(1);
  await add(reminder("a", d, "10:00"), 24);
  assert.equal(await add(reminder("b", d, "10:00"), 24), TIME_CONFLICT_MESSAGE);
});

// --- Правка своего напоминания ---

test("правка текста своего напоминания не блокируется", async () => {
  // Главное требование к правилу: человек должен уметь поправить уже
  // сохранённое напоминание, а не получить отказ «время занято» на своё же.
  freshStore();
  const d = dayAfter(1);
  await add(reminder("a", d, "10:00"));
  const rule = saved().reminders.find((r) => r.id === "a");
  assert.equal(await add({ ...rule, text: "Новый текст" }), null);
  assert.equal(saved().reminders[0].text, "Новый текст");
});

test("добавление второго времени тому же напоминанию не блокируется", async () => {
  freshStore();
  const d = dayAfter(1);
  await add(reminder("a", d, "10:00"));
  const rule = saved().reminders.find((r) => r.id === "a");
  assert.equal(
    await add({ ...rule, schedule: { ...rule.schedule, times: ["10:00", "11:00"] } }),
    null,
  );
});

test("перенос своего напоминания на занятое чужое время отклоняется", async () => {
  freshStore();
  const d = dayAfter(1);
  await add(reminder("a", d, "10:00"));
  await add(reminder("b", d, "11:00"));
  const rule = saved().reminders.find((r) => r.id === "a");
  assert.equal(
    await add({ ...rule, schedule: { ...rule.schedule, times: ["11:00"] } }),
    TIME_CONFLICT_MESSAGE,
  );
  assert.equal(
    saved().reminders.find((r) => r.id === "a").schedule.times[0],
    "10:00",
  );
});

// --- Проверка сама по себе ---

test("findTimeConflict называет день, время и виновника", () => {
  const d = "2027-03-04";
  const first = reminder("a", d, "10:00");
  const clash = findTimeConflict([first], [reminder("b", d, "10:00")], {
    now: new Date("2027-03-01T10:00:00Z").getTime(),
  });
  assert.equal(clash.date, d);
  assert.equal(clash.time, "10:00");
  assert.equal(clash.id, "b");
  assert.equal(clash.withId, "a");
});

test("старая пара в данных не мешает сохранять новое", () => {
  // Такие данные могли остаться с прежних версий: два сохранённых
  // напоминания на одно время. Запрещать из-за них всё сохранение нельзя.
  const d = "2027-03-04";
  const existing = [reminder("old1", d, "10:00"), reminder("old2", d, "10:00")];
  const clash = findTimeConflict(existing, [reminder("new", d, "12:00")], {
    now: new Date("2027-03-01T10:00:00Z").getTime(),
  });
  assert.equal(clash, null);
});

test("прошедшие даты не считаются занятыми", () => {
  const past = localDate(new Date(Date.now() - 5 * 86400000));
  const found = findTimeConflict([], [reminder("b", past, "10:00")]);
  assert.equal(found, null);
});

test("несколько напоминаний проверяются в одной пачке", () => {
  const d = "2027-05-06";
  const clash = findTimeConflict([], [reminder("a", d, "10:00"), reminder("b", d, "10:00")], {
    now: new Date("2027-05-01T10:00:00Z").getTime(),
  });
  assert.ok(clash, "два напоминания пачки на одно время должны конфликтовать");
});

// --- Предупреждение при вводе ---

test("предупреждение при вводе называет то же правило", () => {
  const d = "2027-03-04";
  const reminders = [reminder("a", d, "10:00")];
  const draft = {
    text: "Позвонить",
    times: ["10:00"],
    dates: [d],
    selectedDates: [d],
    schedule: { kind: "dates", dates: [d], times: ["10:00"] },
  };
  assert.equal(timeClashNotice(draft, reminders), TIME_CONFLICT_MESSAGE);
});

test("свободное время при вводе молчит", () => {
  const d = "2027-03-04";
  const reminders = [reminder("a", d, "10:00")];
  const draft = {
    text: "Позвонить",
    times: ["11:00"],
    dates: [d],
    selectedDates: [d],
    schedule: { kind: "dates", dates: [d], times: ["11:00"] },
  };
  assert.equal(timeClashNotice(draft, reminders), "");
});

test("черновик без времени при вводе молчит", () => {
  assert.equal(
    timeClashNotice({ text: "Позвонить", times: [] }, [
      reminder("a", "2027-03-04", "10:00"),
    ]),
    "",
  );
});

test("фраза без даты проверяется по сегодняшнему дню", () => {
  // Напоминание встанет на сегодня — значит, и время занимает сегодняшнее.
  const today = localDate();
  const reminders = [reminder("a", today, "10:00")];
  const draft = {
    text: "Позвонить",
    times: ["10:00"],
    dates: [],
    selectedDates: [],
    schedule: { kind: "dates", dates: [], times: ["10:00"] },
  };
  assert.equal(timeClashNotice(draft, reminders), TIME_CONFLICT_MESSAGE);
});

test("часовой пояс берётся из устройства", () => {
  // Проверка не должна зависеть от машины: сравнение идёт по местным дням.
  assert.ok(zone());
});
