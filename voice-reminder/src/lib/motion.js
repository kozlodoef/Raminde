// lib/motion.js — один рычаг для всех анимаций приложения.
//
// История. Сначала здесь была только системная настройка «меньше движения»:
// CSS гасил анимации через @media (prefers-reduced-motion: reduce), а этот
// модуль повторял то же решение в JavaScript — иначе таймер ждал окончания
// движения, которого не было, и удаление выглядело подвисшим.
//
// Потом появилась настройка самого приложения «Анимации: как на устройстве /
// всегда». Она должна управлять всем сразу. Поэтому решение теперь одно:
// на корне документа лежит data-motion="always" («всегда») либо атрибута нет
// («как на устройстве»). CSS-блоки гашения обёрнуты в
// :root:not([data-motion="always"]), а функции ниже читают тот же атрибут.
// Один признак — один рычаг: не надо править шесть файлов, чтобы что-то
// поменять в поведении анимаций.
//
// Функции обязаны работать без браузера: их вызывают тесты в Node.

/**
 * Включено ли в настройках «Всегда» (анимации не гасить).
 *
 * @returns {boolean}
 */
export function motionAlwaysOn() {
  try {
    if (typeof document === "undefined") return false;
    return document.documentElement?.dataset?.motion === "always";
  } catch {
    return false;
  }
}

/**
 * Гасить ли движение прямо сейчас.
 *
 * Порядок решения: настройка приложения главнее системной. Если человек выбрал
 * «Всегда», системный запрет игнорируется — он выбрал это осознанно. Иначе
 * спрашиваем систему.
 *
 * @returns {boolean} false там, где проверить нечем (Node, старый WebView).
 */
export function prefersReducedMotion() {
  if (motionAlwaysOn()) return false;
  try {
    if (typeof window === "undefined" || !window.matchMedia) return false;
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches === true;
  } catch {
    return false;
  }
}

/**
 * Сколько ждать окончания перехода.
 *
 * @param {number} ms — длительность анимации из CSS.
 * @returns {number} 0, если движение отключено: ждать нечего.
 */
export function motionMs(ms) {
  return prefersReducedMotion() ? 0 : ms;
}

/**
 * Публикует настройку анимаций в разметку — её читают и CSS, и функции выше.
 *
 * Вызывается при запуске и при каждой смене настройки. Пока настройка не
 * загружена, атрибута нет: поведение по умолчанию совпадает с прежним
 * («как на устройстве»), поэтому первый кадр ничего не ломает.
 *
 * @param {"system"|"always"|undefined} value
 */
export function applyMotionSetting(value) {
  try {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    if (!root) return;
    if (value === "always") root.dataset.motion = "always";
    else delete root.dataset.motion;
  } catch {
    // Разметки нет (тесты, ранний вызов) — не повод падать.
  }
}