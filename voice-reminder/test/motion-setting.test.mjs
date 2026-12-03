// Переключатель «Анимации: как на устройстве / всегда».
//
// Что здесь закреплено.
//
// 1. Настройка по умолчанию — «как на устройстве»: у тех, кто ничего не
//    выбирал, поведение не меняется.
// 2. Значение «всегда» публикуется атрибутом data-motion="always" на корне
//    документа. Это единственный рычаг: его читают и CSS, и lib/motion.js.
// 3. При «всегда» движение не гасится, даже если в телефоне включено
//    «удалить анимацию». Иначе настройка была бы обманом: человек выбрал
//    «всегда», а приложение продолжало слушать телефон.
// 4. Все блоки @media (prefers-reduced-motion: reduce) в стилях обёрнуты
//    этим признаком. Забытый блок — тихая поломка: на одном экране анимации
//    играют, на другом нет.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import {
  applyMotionSetting,
  motionAlwaysOn,
  prefersReducedMotion,
  motionMs,
} from "../src/lib/motion.js";
import { normalizeSettings, defaults } from "../src/domain/repository.js";

/** Ставит минимальную заглушку документа и браузерных настроек. */
function withDocument({ systemReduced = false } = {}) {
  const previous = { document: globalThis.document, window: globalThis.window };
  const dataset = {};
  globalThis.document = { documentElement: { dataset } };
  globalThis.window = {
    matchMedia: (query) => ({
      matches: systemReduced && query.includes("prefers-reduced-motion"),
    }),
  };
  return {
    dataset,
    restore() {
      globalThis.document = previous.document;
      globalThis.window = previous.window;
    },
  };
}

test("по умолчанию анимации зависят от устройства", () => {
  assert.equal(defaults.motion, "system");
  assert.equal(normalizeSettings({}).motion, "system");
  assert.equal(normalizeSettings(undefined).motion, "system");
});

test("негодное значение анимаций не остаётся в настройках", () => {
  // Мусор в хранилище не должен оставлять интерфейс без выбранного пункта.
  for (const bad of ["on", "true", "", 0, null, "System"]) {
    assert.equal(normalizeSettings({ ...defaults, motion: bad }).motion, "system");
  }
});

test("выбор «всегда» сохраняется как есть", () => {
  assert.equal(normalizeSettings({ ...defaults, motion: "always" }).motion, "always");
});

test("атрибут появляется и снимается вместе с настройкой", () => {
  const env = withDocument();
  try {
    applyMotionSetting("always");
    assert.equal(env.dataset.motion, "always");
    assert.equal(motionAlwaysOn(), true);
    applyMotionSetting("system");
    assert.equal(env.dataset.motion, undefined);
    assert.equal(motionAlwaysOn(), false);
    // Настройка ещё не загружена — атрибута нет, поведение прежнее.
    applyMotionSetting(undefined);
    assert.equal(env.dataset.motion, undefined);
  } finally {
    env.restore();
  }
});

test("«всегда» отменяет системный запрет движения", () => {
  const env = withDocument({ systemReduced: true });
  try {
    assert.equal(prefersReducedMotion(), true, "система запретила, приложение слушает");
    assert.equal(motionMs(220), 0);

    applyMotionSetting("always");
    assert.equal(prefersReducedMotion(), false, "настройка «всегда» не подействовала");
    // Ожидание окончания анимации — важнее прочих: при нуле список
    // обновлялся бы раньше, чем карточка уехала.
    assert.equal(motionMs(220), 220);
  } finally {
    env.restore();
  }
});

test("«как на устройстве» по-прежнему гасит движение", () => {
  const env = withDocument({ systemReduced: true });
  try {
    applyMotionSetting("system");
    assert.equal(prefersReducedMotion(), true);
    assert.equal(motionMs(220), 0);
  } finally {
    env.restore();
  }
});

test("без браузера функции не падают", () => {
  // Их вызывают тесты и сборка в Node, где нет ни document, ни matchMedia.
  const previous = { document: globalThis.document, window: globalThis.window };
  delete globalThis.document;
  delete globalThis.window;
  try {
    assert.equal(motionAlwaysOn(), false);
    assert.equal(prefersReducedMotion(), false);
    assert.equal(motionMs(150), 150);
    applyMotionSetting("always");
  } finally {
    globalThis.document = previous.document;
    globalThis.window = previous.window;
  }
});

test("каждый блок гашения анимаций подчиняется настройке приложения", async () => {
  // Проверка по исходникам: рендер в node без DOM не проверить, а правила —
  // обычный текст. Если появится новый файл со своим @media — он попадёт в
  // список ниже и будет проверен так же.
  const files = [
    "styles.css",
    "theme.css",
    "planner.css",
    "agenda.css",
    "focus-home.css",
    "sections.css",
  ];
  for (const name of files) {
    const text = await readFile(new URL("../src/" + name, import.meta.url), "utf8");
    const blocks = text.split("@media (prefers-reduced-motion: reduce)").slice(1);
    for (const [index, block] of blocks.entries()) {
      // Берём тело медиазапроса: от первой { до парной }. Считать надо именно
      // парную, иначе внутренние селекторы и вложенные правила обрежут тело.
      let depth = 0;
      let body = "";
      let opened = false;
      for (const ch of block) {
        if (ch === "{") {
          depth++;
          opened = true;
        }
        if (ch === "}") depth--;
        body += ch;
        if (opened && depth === 0) break;
      }
      assert.ok(
        body.includes(':root:not([data-motion="always"])'),
        `${name}: блок №${index + 1} гасит анимации в обход настройки приложения`,
      );
    }
  }
});