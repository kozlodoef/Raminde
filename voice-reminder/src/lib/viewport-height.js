// lib/viewport-height.js — высота приложения по видимой области.
//
// Зачем это нужно.
//
// На телефоне при открытии клавиатуры окно (window.innerHeight и 100dvh) не
// меняется, а видимая область (visualViewport.height) уменьшается на высоту
// клавиатуры. Если экран задан как height: 100dvh с запретом прокрутки,
// нижняя часть содержимого — у нас это календарь — оказывается под
// клавиатурой и достать её нельзя: страница не прокручивается, потому что
// по мнению браузера всё содержимое уже помещается в окно.
//
// Поэтому высоту задаём сами и обновляем по visualViewport: в CSS это
// переменная --app-height. Тогда при клавиатуре экран становится ниже,
// содержимое перестаёт помещаться — и появляется прокрутка, которой раньше
// не было.

/**
 * Публикует высоту видимой области в --app-height и следит за изменениями.
 *
 * @param {Document} [doc]
 * @returns {() => void} отписка (нужна для тестов и горячей перезагрузки)
 */
export function watchViewportHeight(doc = globalThis.document) {
  if (!doc) return () => {};
  const root = doc.documentElement;
  if (!root) return () => {};

  const viewport =
    globalThis.visualViewport ||
    (globalThis.window && globalThis.window.visualViewport) ||
    null;

  // Высота экрана без клавиатуры. Запоминаем самое большое значение, которое
  // видели: при открытой клавиатуре его уже не измерить.
  //
  // Почему нельзя, как раньше, сравнивать innerHeight с visualViewport.
  // Замер на телефоне (Xiaomi Mi Max 3, Android 10, окно 745 px) показал:
  // при открытии клавиатуры WebView уменьшает СРАЗУ ОБЕ величины —
  // innerHeight 745 → 459 и visualViewport.height 745 → 460. Разница между
  // ними остаётся ~1 px, поэтому прежнее условие «окно минус видимая область
  // больше 120» не срабатывало никогда: признак data-keyboard не появлялся,
  // и правило, удерживавшее высоту поля, не включалось. Отсюда и жалоба
  // «поле уменьшается до одной строки» (замер: 278 px → 60 px).
  //
  // Признак ставим по самой видимой области: экран стал заметно ниже, чем
  // самый большой виденный, — значит нижнюю часть закрыла клавиатура.
  let fullHeight = 0;

  const apply = () => {
    // Берём видимую область, если браузер её даёт, иначе обычную высоту окна.
    const height = viewport?.height || globalThis.window?.innerHeight || 0;
    if (height > 0) root.style.setProperty("--app-height", Math.round(height) + "px");
    if (!fullHeight || height > fullHeight) fullHeight = height;
    // Клавиатура открыта, когда видимая область заметно ниже полной высоты.
    // Граница 120 px — прежняя: полоски адреса и системные панели дают
    // разницу в считаные пиксели, клавиатура — сотни.
    const keyboard =
      fullHeight > 0 ? Math.max(0, Math.round(fullHeight - height)) : 0;
    root.style.setProperty("--keyboard-height", keyboard + "px");
    if (keyboard > 120) root.dataset.keyboard = "open";
    else delete root.dataset.keyboard;
  };

  apply();

  const events = [];
  const on = (target, name, handler) => {
    if (!target?.addEventListener) return;
    target.addEventListener(name, handler, { passive: true });
    events.push([target, name, handler]);
  };

  if (viewport) {
    on(viewport, "resize", apply);
    // При прокрутке клавиатуры видимая область тоже смещается.
    on(viewport, "scroll", apply);
  }
  const win = globalThis.window;
  on(win, "resize", apply);
  // Поворот экрана меняет саму полную высоту: в альбомной ориентации она
  // вдвое меньше портретной, и запомненное портретное значение выглядело бы
  // как открытая клавиатура. Сбрасываем меру и снимаем её заново.
  on(win, "orientationchange", () => {
    fullHeight = 0;
    apply();
  });

  return () => {
    for (const [target, name, handler] of events)
      target.removeEventListener(name, handler);
  };
}
