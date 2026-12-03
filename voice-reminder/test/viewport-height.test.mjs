import test from "node:test";
import assert from "node:assert/strict";

import { watchViewportHeight } from "../src/lib/viewport-height.js";

// Проверяем поведение без настоящего браузера: подменяем document и
// visualViewport минимальными заглушками. Задача — убедиться, что высота
// приложения следует за видимой областью, а не за окном.

function makeEnv({ windowHeight = 800, viewportHeight = 800 } = {}) {
  const props = new Map();
  const dataset = {};
  const listeners = new Map();
  const root = {
    style: {
      setProperty(name, value) {
        props.set(name, value);
      },
    },
    dataset,
  };
  const viewport = {
    height: viewportHeight,
    addEventListener(name, handler) {
      listeners.set("viewport:" + name, handler);
    },
    removeEventListener(name) {
      listeners.delete("viewport:" + name);
    },
  };
  const previous = {
    document: globalThis.document,
    window: globalThis.window,
    visualViewport: globalThis.visualViewport,
  };
  const win = {
    innerHeight: windowHeight,
    addEventListener(name, handler) {
      listeners.set("window:" + name, handler);
    },
    removeEventListener(name) {
      listeners.delete("window:" + name);
    },
  };
  globalThis.document = { documentElement: root };
  globalThis.window = win;
  globalThis.visualViewport = viewport;
  return {
    props,
    dataset,
    viewport,
    win,
    listeners,
    setHeights(newWindow, newViewport) {
      win.innerHeight = newWindow;
      viewport.height = newViewport;
    },
    restore() {
      globalThis.document = previous.document;
      globalThis.window = previous.window;
      globalThis.visualViewport = previous.visualViewport;
    },
  };
}

test("высота берётся по видимой области, а не по окну", () => {
  const env = makeEnv({ windowHeight: 800, viewportHeight: 800 });
  try {
    const stop = watchViewportHeight();
    assert.equal(env.props.get("--app-height"), "800px");
    stop();
  } finally {
    env.restore();
  }
});

test("при клавиатуре высота уменьшается и ставится признак", () => {
  const env = makeEnv({ windowHeight: 800, viewportHeight: 800 });
  try {
    const stop = watchViewportHeight();
    // Клавиатура на 300 px. Так это выглядит на телефоне: WebView уменьшает
    // и окно, и видимую область — обе величины, а не только одну.
    env.setHeights(500, 500);
    env.listeners.get("viewport:resize")?.();
    assert.equal(env.props.get("--app-height"), "500px");
    assert.equal(env.props.get("--keyboard-height"), "300px");
    assert.equal(env.dataset.keyboard, "open");
    stop();
  } finally {
    env.restore();
  }
});

// Регрессия В-47. Замер на телефоне (Xiaomi Mi Max 3, Android 10):
// окно 745 → 459 px, видимая область 745 → 460 px. Разница между ними
// около 1 px, и прежнее условие «окно минус видимая область больше 120»
// не срабатывало — признак не появлялся, высота поля не удерживалась,
// и поле съёживалось до одной строки (278 px → 60 px).
test("клавиатура видна, даже когда окно уменьшается вместе с видимой областью", () => {
  const env = makeEnv({ windowHeight: 745, viewportHeight: 745 });
  try {
    const stop = watchViewportHeight();
    assert.equal(env.dataset.keyboard, undefined);
    // Обе величины уменьшились на 285 px — как на живом устройстве.
    env.setHeights(459, 460);
    env.listeners.get("viewport:resize")?.();
    assert.equal(env.dataset.keyboard, "open");
    assert.equal(env.props.get("--keyboard-height"), "285px");
    assert.equal(env.props.get("--app-height"), "460px");
    stop();
  } finally {
    env.restore();
  }
});

test("разница в считаные пиксели клавиатурой не считается", () => {
  const env = makeEnv({ windowHeight: 800, viewportHeight: 800 });
  try {
    const stop = watchViewportHeight();
    // Полоска адреса или системная панель — это не клавиатура.
    env.setHeights(790, 780);
    env.listeners.get("viewport:resize")?.();
    assert.equal(env.dataset.keyboard, undefined);
    stop();
  } finally {
    env.restore();
  }
});

// Поворот экрана: в альбомной ориентации полная высота вдвое меньше
// портретной. Если меру не сбросить, прежнее портретное значение будет
// выглядеть как открытая клавиатура и включит удержание поля навсегда.
test("поворот экрана сбрасывает меру полной высоты", () => {
  const env = makeEnv({ windowHeight: 800, viewportHeight: 800 });
  try {
    const stop = watchViewportHeight();
    env.setHeights(400, 400);
    env.listeners.get("window:orientationchange")?.();
    assert.equal(env.dataset.keyboard, undefined);
    assert.equal(env.props.get("--app-height"), "400px");
    // Клавиатура в альбомной ориентации по-прежнему распознаётся.
    env.setHeights(260, 260);
    env.listeners.get("viewport:resize")?.();
    assert.equal(env.dataset.keyboard, "open");
    stop();
  } finally {
    env.restore();
  }
});

test("после закрытия клавиатуры признак снимается", () => {
  const env = makeEnv({ windowHeight: 800, viewportHeight: 800 });
  try {
    const stop = watchViewportHeight();
    env.setHeights(800, 500);
    env.listeners.get("viewport:resize")?.();
    assert.equal(env.dataset.keyboard, "open");
    env.setHeights(800, 800);
    env.listeners.get("viewport:resize")?.();
    assert.equal(env.dataset.keyboard, undefined);
    assert.equal(env.props.get("--keyboard-height"), "0px");
    stop();
  } finally {
    env.restore();
  }
});

test("без visualViewport используется высота окна", () => {
  const env = makeEnv({ windowHeight: 640, viewportHeight: 640 });
  try {
    const saved = globalThis.visualViewport;
    globalThis.visualViewport = undefined;
    const stop = watchViewportHeight();
    assert.equal(env.props.get("--app-height"), "640px");
    stop();
    globalThis.visualViewport = saved;
  } finally {
    env.restore();
  }
});

test("отписка снимает обработчики", () => {
  const env = makeEnv();
  try {
    const stop = watchViewportHeight();
    assert.ok(env.listeners.size > 0, "обработчики должны быть поставлены");
    stop();
    assert.equal(env.listeners.size, 0);
  } finally {
    env.restore();
  }
});

test("без document вызов безопасен", () => {
  const env = makeEnv();
  try {
    globalThis.document = undefined;
    const stop = watchViewportHeight();
    assert.equal(typeof stop, "function");
    stop();
  } finally {
    env.restore();
  }
});
