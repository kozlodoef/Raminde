// lib/flip-time.js — логика перекидных цифр времени.
//
// Вынесено из компонента, чтобы ограничения и шаги можно было проверять
// тестами. Компонент только рисует карточки и играет звук, решения о цифрах
// принимает этот модуль.
//
// История дефектов этого места.
//
// 02.12.2026 (В-33, жалоба владельца): «при редактировании времени в
// напоминании с 20 часов сразу перескакивает на 06». Причина: цифра «десятки
// часов» сдвигала ВЕСЬ час на 10 по кругу (20 + 10 = 30 → 30 % 24 = 6).
// Тогда шаг сделали единицей для всех четырёх стрелок.
//
// 03.12.2026 (В-37, жалоба владельца): «я перевожу десятки минут, а они
// переводятся по 1 минуте, нажимаю перевод десятков часов, а они переводятся
// по 1 часу». Единица для всех оказалась неверной: стрелка ПОД РАЗРЯДОМ
// должна двигать именно этот разряд. Теперь правило такое:
//
//   • под разрядом «десятки часов» — шаг 10 часов;
//   • под разрядом «единицы часов» — шаг 1 час;
//   • под разрядом «десятки минут» — шаг 10 минут;
//   • под разрядом «единицы минут» — шаг 1 минута.
//
// Перескока «через круг» больше нет: время упирается в предел, а не
// оборачивается. Верхний предел — 24:00 (требование владельца 03.12.2026:
// «максимальное время можно поставить 24:00»), нижний задаёт показ карточки
// (для сегодняшнего дня это текущее время: «прошедшее время поставить
// нельзя»).
//
// 06.12.2026 (жалоба владельца): «при перещёлкивании десятков часов, начиная
// с 15 до 19 часов, время перескакивает сразу на 24 часа. Нужно чтобы оно
// переходило на 20:00». Причина: шаг 15:00 + 10 часов даёт 25:00, это больше
// предела, и прежний код просто прижимал значение к пределу — получалось
// 24:00. Теперь «десятки часов» вверх, упёршись в предел, доводят время до
// ближайшей подходящей границы десятков — 20:00 (владелец подтвердил
// 06.12.2026: «Подтверждаю»), а на 24:00 попадают только те, кто уже в
// двадцатых часах. Минуты при таком шаге не теряются: 15:30 → 20:30.
//
// Правило зеркальное: та же граница ловит и нижний предел поля — у карточки
// на сегодня он равен текущему времени, и раньше стрелка вниз упиралась в
// него вместо честного 20:00 (жалоба владельца 06.12.2026).

/** Конец суток — верхняя граница поля. 24:00 в расписании не хранится. */
export const END_OF_DAY = 24 * 60;

/** Полночь. */
export const START_OF_DAY = 0;

/** Шаг стрелки по разряду: десятки часов, часы, десятки минут, минуты. */
const STEP_BY_DIGIT = [600, 60, 10, 1];

/**
 * Границы разряда «десятки часов»: полночь, 10:00 и 20:00.
 *
 * Нужны, когда шаг на 10 часов упирается в предел поля: доводим время до
 * ближайшей границы десятков, а не прижимаем к самому пределу. Иначе
 * 15:00 → 20:00 выглядело бы как «перескок сразу на 24:00».
 */
const HOUR_TENS = [0, 600, 1200];

/** Границы поля по умолчанию: от полуночи до 24:00. */
export const FULL_DAY = { min: START_OF_DAY, max: END_OF_DAY };

/** Разбирает "чч:мм" в четыре цифры: [десятки ч, единицы ч, десятки м, единицы м]. */
export function parseTimeDigits(value) {
  const m = String(value ?? "").match(/(\d{1,2}):(\d{1,2})/);
  const hh = (m ? m[1] : "0").padStart(2, "0").slice(-2);
  const mm = (m ? m[2] : "0").padStart(2, "0").slice(-2);
  return [Number(hh[0]), Number(hh[1]), Number(mm[0]), Number(mm[1])];
}

/** Четыре цифры → минуты от полуночи. */
export function digitsToMinutes(digits) {
  const d = digits || [0, 0, 0, 0];
  return (d[0] * 10 + d[1]) * 60 + d[2] * 10 + d[3];
}

/** Минуты от полуночи → четыре цифры. Больше 24:00 не бывает. */
export function minutesToDigits(total) {
  const t = Math.max(START_OF_DAY, Math.min(END_OF_DAY, Math.round(total)));
  const h = Math.floor(t / 60);
  const m = t % 60;
  return [Math.floor(h / 10), h % 10, Math.floor(m / 10), m % 10];
}

/** Собирает строку "чч:мм" из четырёх цифр; 24:00 показывается как есть. */
export function formatTimeDigits(digits) {
  const t = Math.max(START_OF_DAY, Math.min(END_OF_DAY, digitsToMinutes(digits)));
  if (t >= END_OF_DAY) return "24:00";
  const h = Math.floor(t / 60);
  const m = t % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/**
 * Строка времени → минуты от полуночи. Понимает «24:00».
 *
 * @returns {number} минуты или NaN, если строку разобрать нельзя
 */
export function parseTimeMinutes(value) {
  const m = String(value ?? "").match(/^(\d{1,2}):(\d{1,2})$/);
  if (!m) return NaN;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(min) || min > 59) return NaN;
  const total = h * 60 + min;
  if (total > END_OF_DAY) return NaN;
  return total;
}

/** Границы поля: недостающие берутся от полных суток. */
function boundsOf(bounds) {
  const b = bounds || {};
  const min = Number.isFinite(b.min) ? b.min : START_OF_DAY;
  const max = Number.isFinite(b.max) ? b.max : END_OF_DAY;
  return { min: Math.max(START_OF_DAY, min), max: Math.min(END_OF_DAY, max) };
}

/**
 * Ближайшая граница десятков часов В СТОРОНУ движения.
 *
 * Вверх — следующая граница после текущего времени: 15:30 → 20:30, а если
 * границы выше уже нет, встаём на верхний предел поля. Вниз — наоборот:
 * 15:30 → 10:30, ниже — на нижний предел. Минуты при этом сохраняются: шаг
 * должен двигать часы, а не стирать минуты.
 *
 * @param {number} current — минуты от полуночи
 * @param {number} dir — +1 вперёд, −1 назад
 * @param {number} min — нижняя граница поля
 * @param {number} max — верхняя граница поля
 * @returns {number} минуты ближайшей границы
 */
function hourTensStop(current, dir, min, max) {
  const minutes = ((current % 60) + 60) % 60;
  const hour = Math.floor(current / 60);
  // Границы берём только те, что стоят на своём часе: 05:40 при нижней
  // границе 05:30 не может встать на «06:40», минуты часа не перескакивают.
  const stops = HOUR_TENS.filter((t) => t >= min && t <= max);
  if (dir > 0) {
    const next = stops.find((t) => Math.floor(t / 60) > hour);
    // Выше подходящей границы нет — идём на верхний предел поля.
    if (next === undefined) return max;
    const candidate = Math.min(max, next + minutes);
    // ПОСЛЕ границы время не растёт: иначе стрелка вниз двигала бы вперёд.
    return candidate > current ? candidate : max;
  }
  const back = [...stops].reverse().find((t) => Math.floor(t / 60) < hour);
  if (back === undefined) return min;
  const candidate = Math.max(min, back + minutes);
  return candidate < current ? candidate : min;
}

/**
 * Сдвигает время на один шаг разряда.
 *
 * @param {number[]} digits — четыре цифры
 * @param {number} i — какой разряд нажали (0–1 часы, 2–3 минуты)
 * @param {number} dir — +1 вперёд, −1 назад
 * @param {{min?: number, max?: number}} [bounds] — границы в минутах
 * @returns {number[]} новые цифры; исходный массив не меняется
 */
export function stepTimeDigit(digits, i, dir, bounds) {
  const { min, max } = boundsOf(bounds);
  const step = STEP_BY_DIGIT[i] ?? 1;
  const current = digitsToMinutes(digits);
  const next = Math.min(max, Math.max(min, current + dir * step));
  // Шаг упирается в предел поля и не даёт обещанные десять часов. «Десятки
  // часов» в этом случае встают на ближайшую границу десятков — 20:00 вверх
  // (жалоба владельца 06.12.2026), 10:00 вниз. Другие стрелки просто
  // останавливаются на пределе, как раньше.
  if (i === 0 && next === current + dir * step) return minutesToDigits(next);
  if (i === 0) return minutesToDigits(hourTensStop(current, dir, min, max));
  return minutesToDigits(next);
}

/** Может ли эта стрелка сдвинуть время: у предела она неподвижна. */
export function canStepTimeDigit(digits, i, dir, bounds) {
  return (
    digitsToMinutes(stepTimeDigit(digits, i, dir, bounds)) !==
    digitsToMinutes(digits)
  );
}
