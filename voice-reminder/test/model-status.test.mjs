// Время загрузки модели распознавания: цифра для настроек и полоска на главной.
//
// Зачем проверять. Владелец тестирует приложение на разных телефонах и хочет
// сравнивать их между собой по времени загрузки. Ошибиться тут легко и
// незаметно: «готово за 0,0 с» из-за нуля от нативной части, «—» вместо
// объяснения, полоска, которая мелькает на быстром телефоне или остаётся
// навсегда после сбоя. Всё это проверяется здесь без телефона и без движка.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  sanitizeLoadMs,
  formatLoadSeconds,
  recordModelLoad,
  loadModelMs,
  progressVisible,
  PROGRESS_DELAY_MS,
  PROGRESS_MAX_MS,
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

test("полоску гасит событие «модель готова», а не ответ «начал грузить»", () => {
  // Дефект, который здесь закреплён (В-58): полоски не было вообще.
  //
  // Снятие флага висело на завершении прогрева, а нативный prepare() отвечает
  // сразу — «принял, гружу». Флаг опускался через десятки миллисекунд, а
  // полоске нужно PROGRESS_DELAY_MS, чтобы показаться. Признак «идёт загрузка»
  // убирала не готовая модель, а сам факт запуска загрузки.
  //
  // Проверка смотрит исходник: рендер React в Node без DOM не выполнить —
  // так же поступают соседние тесты разметки.
  const app = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");
  const at = app.indexOf("warmUpRecognition()");
  assert.ok(at > 0, "прогрев не найден в App.jsx");
  const effectStart = app.lastIndexOf("useEffect(", at);
  const effectEnd = app.indexOf("}, []);", at);
  assert.ok(effectStart > 0 && effectEnd > at, "эффект прогрева не найден");
  const effect = app.slice(effectStart, effectEnd);
  // Обещание «идёт» снимается обработчиком события готовности.
  assert.match(
    effect,
    /onModelReady\(\(event\) => \{[\s\S]{0,200}?setModelLoading\(false\)/,
    "готовность модели больше не снимает полоску",
  );
  // И не снимается там, где загрузка только началась: иначе полоска снова
  // не успеет появиться.
  assert.ok(
    !/warmUpRecognition\(\)[\s\S]{0,200}?setModelLoading\(false\)/.test(effect),
    "ответ «начал грузить» снова гасит полоску раньше её появления",
  );
});

test("полоска не может висеть вечно", () => {
  // Если модель не построится, события о готовности не будет. Без страховки
  // обещание «идёт загрузка» осталось бы на экране навсегда.
  assert.ok(
    PROGRESS_MAX_MS > 10000,
    "страховка срабатывает раньше, чем самая медленная загрузка",
  );
  assert.ok(PROGRESS_MAX_MS <= 300000, "страховка слишком долгая");
  const app = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.match(
    app,
    /setTimeout\(\(\) => setModelLoading\(false\), PROGRESS_MAX_MS\)/,
    "нет страховки от вечной полоски",
  );
});

test("уже загруженная модель не показывает полоску", () => {
  // prepare() отвечает «уже готово», и повторного события не будет. Без этой
  // проверки полоска висела бы при каждой перезагрузке страницы.
  const app = readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.match(
    app,
    /setModelLoading\(!alreadyReady/,
    "нет проверки «модель уже готова»",
  );
  // И упавшая загрузка не должна выдавать себя за идущую: иначе полоска
  // висела бы до страховки целую минуту.
  assert.match(
    app,
    /voskModelState\(\) !== "failed"/,
    "сбой загрузки показывается как «идёт загрузка»",
  );
  // Прогрев обязан уметь отличить «уже готово» от «начал грузить»: раньше он
  // всегда возвращал true.
  const speech = readFileSync(
    new URL("../src/lib/speech.js", import.meta.url),
    "utf8",
  );
  assert.match(
    speech,
    /return voskModelState\(\) === "ready";/,
    "прогрев не сообщает, была ли модель готова на момент вызова",
  );
});