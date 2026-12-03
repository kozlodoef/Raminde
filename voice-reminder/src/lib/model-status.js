// lib/model-status.js — сколько времени занимает загрузка модели распознавания.
//
// Зачем. Владелец тестирует приложение на разных телефонах и хочет знать, как
// быстро на каждом из них поднимается распознавание. Точный процент загрузки
// показать нельзя: движок не сообщает, сколько уже прочитано из ~70 МБ.
// Поэтому полоска в поле отвечает на вопрос «идёт или нет», а цифра здесь —
// на вопрос «сколько». Цифра живёт в настройках, а не на главной: владелец
// просил не засорять главный экран пояснениями.
//
// Измеряет время нативная часть и присылает его готовым (поле loadMs в событии
// modelReady и в ответе stop). Здесь оно только проверяется, запоминается и
// переводится в текст. Благодаря этому модуль можно проверить тестами без
// телефона и без движка.
//
// Модуль обязан работать без браузера: его вызывают тесты в Node.

/** Где лежит последнее измерение. */
export const MODEL_LOAD_KEY = "raminde.modelLoadMs";

/**
 * Через сколько показывать полоску загрузки.
 *
 * На быстром телефоне модель поднимается быстрее, чем человек успевает
 * заметить, и мигающая полоска раздражала бы сильнее, чем её отсутствие.
 * Поэтому до этого срока не показываем ничего.
 */
export const PROGRESS_DELAY_MS = 400;

/**
 * Сколько полоска имеет право висеть, если о готовности так и не сообщили.
 *
 * Загрузка модели на самой медленной из проверенных машин занимает около
 * 10 секунд; минута — запас на порядок. Страховка нужна потому, что полоску
 * гасит только событие «модель готова»: если модель не построится вовсе, без
 * срока обещание «идёт загрузка» осталось бы на экране навсегда.
 */
export const PROGRESS_MAX_MS = 60000;

/**
 * Приводит измерение к пригодному виду.
 *
 * Нативная часть может прислать 0 (модель уже была загружена) или мусор.
 * Ноль — не измерение: показывать «готово за 0,0 с» значило бы врать.
 *
 * @param {unknown} value
 * @returns {number|null} целые миллисекунды или null
 */
export function sanitizeLoadMs(value) {
  const ms = Number(value);
  if (!Number.isFinite(ms) || ms <= 0) return null;
  // Больше десяти минут — не загрузка модели, а сбой измерения.
  if (ms > 600000) return null;
  return Math.round(ms);
}

/** Последнее измеренное время (мс) или null, если ещё не измеряли. */
export function loadModelMs() {
  try {
    if (typeof localStorage === "undefined") return null;
    return sanitizeLoadMs(localStorage.getItem(MODEL_LOAD_KEY));
  } catch {
    return null;
  }
}

/**
 * Запоминает измерение.
 *
 * @param {unknown} value миллисекунды от нативной части
 * @returns {number|null} что именно запомнили (null — запоминать было нечего)
 */
export function recordModelLoad(value) {
  const ms = sanitizeLoadMs(value);
  if (ms === null) return null;
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(MODEL_LOAD_KEY, String(ms));
    }
  } catch {
    // Хранилище недоступно (приватный режим, тесты) — цифра просто не
    // переживёт перезапуск. Показывать её в этой сессии это не мешает.
  }
  return ms;
}

/**
 * Время загрузки словами.
 *
 * @param {unknown} value миллисекунды
 * @returns {string} «6,2 с», «6 с», «меньше секунды» или «—»
 */
export function formatLoadSeconds(value) {
  const ms = sanitizeLoadMs(value);
  if (ms === null) return "—";
  if (ms < 1000) return "меньше секунды";
  const tenths = Math.round(ms / 100) / 10;
  // Ровные секунды пишем без дробной части: «6 с» читается лучше, чем «6,0 с».
  const text = Number.isInteger(tenths)
    ? String(tenths)
    : tenths.toFixed(1).replace(".", ",");
  return text + " с";
}

/**
 * Пора ли показывать полоску загрузки.
 *
 * @param {number} elapsedMs сколько уже грузится
 * @returns {boolean}
 */
export function progressVisible(elapsedMs) {
  return Number(elapsedMs) >= PROGRESS_DELAY_MS;
}