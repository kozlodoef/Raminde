// Время загрузки модели распознавания: цифра для настроек и полоска на главной.
//
// Зачем проверять. Владелец тестирует приложение на разных телефонах и хочет
// сравнивать их между собой по времени загрузки. Ошибиться тут легко и
// незаметно: «готово за 0,0 с» из-за нуля от нативной части, «—» вместо
// объяснения, полоска, которая мелькает на быстром телефоне или остаётся
// навсегда после сбоя. Всё это проверяется здесь без телефона и без движка.
import test from "node:test";
import assert from "node:assert/strict";

import {
  sanitizeLoadMs,
  formatLoadSeconds,
  recordModelLoad,
  loadModelMs,
  progressVisible,
  PROGRESS_DELAY_MS,
  MODEL_LOAD_KEY,
} from "../src/lib/model-status.js";

/** Заглушка localStorage: в Node его нет. */
function withStorage() {
  const previous = globalThis.localStorage;
  const map = new Map();
  globalThis.localStorage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
  };
  return {
    map,
    restore() {
      if (previous === undefined) delete globalThis.localStorage;
      else globalThis.localStorage = previous;
    },
  };
}

test("измерение приводится к целым миллисекундам", () => {
  assert.equal(sanitizeLoadMs(6200), 6200);
  assert.equal(sanitizeLoadMs(6200.7), 6201);
  assert.equal(sanitizeLoadMs("4800"), 4800);
});

test("ноль и мусор не считаются измерением", () => {
  // Ноль нативная часть присылает, когда модель уже была загружена.
  // Показать из-за этого «готово за 0,0 с» значит соврать про замер.
  for (const bad of [0, -1, null, undefined, NaN, Infinity, "быстро", {}, []]) {
    assert.equal(sanitizeLoadMs(bad), null, "принято как измерение: " + bad);
  }
});

test("неправдоподобно большое время тоже отбрасывается", () => {
  // Больше десяти минут — это не загрузка модели, а сбой измерения.
  assert.equal(sanitizeLoadMs(600001), null);
  assert.equal(sanitizeLoadMs(600000), 600000);
});

test("время читается по-русски и с запятой", () => {
  assert.equal(formatLoadSeconds(6200), "6,2 с");
  assert.equal(formatLoadSeconds(6000), "6 с");
  assert.equal(formatLoadSeconds(11500), "11,5 с");
  assert.equal(formatLoadSeconds(999), "меньше секунды");
  assert.equal(formatLoadSeconds(0), "—");
  assert.equal(formatLoadSeconds(null), "—");
});

test("измерение переживает перезапуск приложения", () => {
  const env = withStorage();
  try {
    assert.equal(loadModelMs(), null);
    assert.equal(recordModelLoad(7100), 7100);
    assert.equal(loadModelMs(), 7100);
    // Ноль не должен затирать прежнее измерение.
    assert.equal(recordModelLoad(0), null);
    assert.equal(loadModelMs(), 7100);
  } finally {
    env.restore();
  }
});

test("без хранилища функции не падают", () => {
  // Приватный режим или тесты: запись недоступна, но показать время в этой
  // сессии всё равно нужно.
  const previous = globalThis.localStorage;
  delete globalThis.localStorage;
  try {
    assert.equal(loadModelMs(), null);
    assert.equal(recordModelLoad(5000), 5000);
  } finally {
    if (previous !== undefined) globalThis.localStorage = previous;
  }
});

test("полоска появляется не сразу", () => {
  // На быстром телефоне модель поднимается быстрее, чем человек замечает
  // полоску; мигание раздражало бы сильнее, чем её отсутствие.
  assert.equal(PROGRESS_DELAY_MS, 400);
  assert.equal(progressVisible(0), false);
  assert.equal(progressVisible(399), false);
  assert.equal(progressVisible(400), true);
  assert.equal(progressVisible(6000), true);
  assert.equal(progressVisible(undefined), false);
});

test("ключ измерения не менялся", () => {
  // Смена ключа обнулила бы измерение у тех, кто уже обновился.
  assert.equal(MODEL_LOAD_KEY, "raminde.modelLoadMs");
});