// lib/motion.js — учёт системной настройки «меньше движения».
//
// Зачем отдельный модуль. Анимации уезда запускаются из CSS, но их длительность
// продублирована в JavaScript: список обновляется ровно тогда, когда движение
// закончилось. Если человек включил в системе «удалить анимацию», CSS-анимация
// не играет — а таймер в JS продолжал ждать впустую, и удаление выглядело
// подвисшим. Здесь собрано одно место, где это решается.
//
// Функция обязана работать без браузера: она вызывается из тестов в Node.

/**
 * Включена ли системная настройка «меньше движения».
 *
 * @returns {boolean} false там, где проверить нечем (Node, старый WebView).
 */
export function prefersReducedMotion() {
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
