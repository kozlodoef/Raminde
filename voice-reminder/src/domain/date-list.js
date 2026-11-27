// domain/date-list.js — несколько дат в одной фразе.
//
// Зачем отдельный модуль. Напоминание ставится на одну дату, поэтому список
// дат раньше разрешался вопросом в окне: одна дата используется, остальные
// человек добавляет вручную. Но если даты названы прямо и недвусмысленно,
// спрашивать не о чем: «28 и 29 ноября» — это ровно два дня, и оба можно
// поставить сразу.
//
// Что понимаем:
//   • список дней с общим месяцем: «28 и 29 ноября», «двадцать восьмого и
//     двадцать девятого декабря»;
//   • перечисление полных дат: «28 ноября и 29 ноября», «28.11 и 29.11»;
//   • перечисление относительных дней и дней недели: «завтра и послезавтра»,
//     «в пятницу и в субботу».
//
// Чего не понимаем намеренно: фразы, где даты перемешаны с лишними словами
// («28 ноября, а если не выйдет, то в пятницу»). Такие остаются на прежнем
// пути с вопросом в окне: лучше переспросить, чем угадать.

import { MONTHS, ORDINAL_DAYS, CARDINAL, isoDate, build, spokenDate } from "./dates-spoken.js";
import { WEEKDAY_CLAUSE_SRC } from "./time-lexicon.js";

const LB = "(?<!\\p{L})";
const RB = "(?!\\p{L})";

/** День месяца во всех формах: «28», «двадцать восьмого», «двадцать восемь». */
const DAY_ALT =
  "(?:" +
  [...Object.keys(ORDINAL_DAYS), ...Object.keys(CARDINAL)]
    .sort((a, b) => b.length - a.length)
    .join("|") +
  "|\\d{1,2})";

/** Название месяца во всех падежах: «ноября», «декабрь», «мая». */
const MONTH_ALT = "(?:" + Object.keys(MONTHS).join("|") + ")";

/**
 * Список дней на один месяц: «28 и 29 ноября».
 *
 * Вторая половина обязательна: без неё «28 ноября» считалось бы списком из
 * одного дня. Союзы перечислены явно, чтобы «28 мая в 10 и 12» не стало
 * списком дат (там перечислены времена, а не дни).
 */
const DAY_LIST_RE = new RegExp(
  LB +
    "(" +
    DAY_ALT +
    ")" +
    "((?:\\s*(?:,|и)\\s*(?:в\\s+)?" +
    DAY_ALT +
    ")+)" +
    "\\s+(?:числа\\s+)?" +
    "(" +
    MONTH_ALT +
    ")" +
    "(?:\\s+(\\d{4}))?" +
    RB,
  "iu",
);

const pad2 = (n) => String(n).padStart(2, "0");

function addDays(now, days) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  return isoDate(d);
}

/** Номер дня месяца из «28», «двадцать восьмого», «двадцать восемь». */
function dayNumber(raw) {
  const k = String(raw || "").toLowerCase().replaceAll("ё", "е").trim();
  if (/^\d+$/.test(k)) return Number(k);
  if (ORDINAL_DAYS[k] !== undefined) return ORDINAL_DAYS[k];
  if (CARDINAL[k] !== undefined) return CARDINAL[k];
  return null;
}

/** Номер дня недели: понедельник — 1, воскресенье — 0. */
function weekdayNumber(word) {
  const k = String(word || "").toLowerCase().replaceAll("ё", "е");
  if (/^понедельник/u.test(k)) return 1;
  if (/^вторник/u.test(k)) return 2;
  if (/^сред/u.test(k)) return 3;
  if (/^четверг/u.test(k)) return 4;
  if (/^пятниц/u.test(k)) return 5;
  if (/^суббот/u.test(k)) return 6;
  if (/^воскресень/u.test(k)) return 0;
  return null;
}

/**
 * Находит списки дней с общим месяцем: «28 и 29 ноября».
 *
 * Возвращает и позиции совпадения: вызывающий код вырезает кусок и не ищет
 * те же дни повторно, иначе «29 ноября» после списка нашлось бы ещё раз.
 */
export function findDayLists(text) {
  const source = String(text || "").toLowerCase().replaceAll("ё", "е");
  const out = [];
  const re = new RegExp(DAY_LIST_RE.source, "giu");
  for (const m of source.matchAll(re)) {
    const first = dayNumber(m[1]);
    const rest = (m[2].match(new RegExp(DAY_ALT, "giu")) || []).map(dayNumber);
    const days = [first, ...rest].filter((d) => d !== null);
    if (days.length < 2) continue;
    out.push({
      start: m.index,
      end: m.index + m[0].length,
      match: m[0],
      days,
      month: MONTHS[m[3]],
      year: m[4] ? Number(m[4]) : null,
    });
  }
  return out;
}

/** Даты одного списка. Невозможный день («31 ноября») отменяет весь список. */
function datesOfList(list, now) {
  const out = [];
  for (const day of list.days) {
    const built = build(day, list.month, list.year, list.match, now);
    if (!built) return [];
    out.push({ date: built.date, match: list.match });
  }
  return out;
}

/**
 * Дата из одного куска фразы: относительное слово, день недели или дата.
 *
 * «Послезавтра» проверяется раньше «завтра»: короткое слово откусило бы хвост
 * длинного. День недели — раньше даты без месяца: в «в пятницу» месяца нет, и
 * поиск одинокого числительного там ничего не найдёт, но порядок надо держать
 * явным, чтобы правки не разъехались.
 */
function dateFromPart(part, now) {
  if (new RegExp(LB + "послезавтра" + RB, "u").test(part))
    return { date: addDays(now, 2), match: "послезавтра" };
  if (new RegExp(LB + "завтра" + RB, "u").test(part))
    return { date: addDays(now, 1), match: "завтра" };
  if (new RegExp(LB + "сегодня" + RB, "u").test(part))
    return { date: addDays(now, 0), match: "сегодня" };

  const clause = part.match(
    new RegExp(LB + "(?:" + WEEKDAY_CLAUSE_SRC + ")" + RB, "u"),
  );
  if (clause) {
    const name = clause[0].match(/([\p{L}]+)$/u);
    const target = name ? weekdayNumber(name[1]) : null;
    if (target !== null) {
      // День недели в перечислении берётся той же неделей, что и предыдущая
      // дата: «в пятницу и в субботу», сказанное в пятницу, — это пятница и
      // следующая за ней суббота, а не суббота раньше пятницы. Отдельно
      // взятое «в пятницу» по-прежнему значит следующую пятницу — это
      // поправляется в collectDates по уже найденным датам.
      const diff = (target - now.getDay() + 7) % 7;
      const d = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + diff,
      );
      return { date: isoDate(d), match: clause[0], weekday: true };
    }
  }

  const one = spokenDate(part, now);
  return one ? { date: one.date, match: one.match } : null;
}

/**
 * Все даты, названные во фразе.
 *
 * Возвращает пустой список, если дата одна или их не удалось разобрать:
 * тогда работает прежний путь с одной датой и вопросом в окне.
 *
 * @param {string} phrase
 * @param {Date} now
 * @returns {Array<{date:string, match:string}>}
 */
export function collectDates(phrase, now = new Date()) {
  if (typeof phrase !== "string" || !phrase.trim()) return [];
  const text = phrase.toLowerCase().replaceAll("ё", "е");
  const found = [];

  // Списки с общим месяцем забирают свой кусок целиком, поэтому идут первыми.
  let rest = text;
  const lists = findDayLists(text);
  for (const list of lists) {
    const dates = datesOfList(list, now);
    if (!dates.length) continue;
    found.push(...dates);
    rest = rest.slice(0, list.start) + " " + rest.slice(list.end);
    void pad2;
  }

  // Остальное — перечисление через запятую, «и» или «а также».
  for (const part of rest.split(/\s*(?:,|;|\s+и\s+|\s+а\s+также\s+)\s*/u)) {
    if (!part.trim()) continue;
    const one = dateFromPart(part, now);
    if (one) found.push(one);
  }

  // Одна и та же дата могла встретиться дважды: «завтра, завтра в 10».
  const unique = [];
  for (const d of found)
    if (!unique.some((u) => u.date === d.date)) unique.push(d);

  // Перечисление — это одна неделя. Сегодняшний день в перечислении означает
  // свой же день недели, но отдельно взятое «в пятницу» значит следующую
  // пятницу. Оставляем порядок как в фразе, а прошедшие даты переносим на
  // неделю вперёд: «в пятницу и в субботу» в пятницу — это пятница и
  // суббота, а не суббота раньше пятницы.
  const ordered = [];
  for (const d of unique) {
    const last = ordered[ordered.length - 1];
    let date = d.date;
    if (last && date < last.date) {
      const shifted = new Date(date + "T12:00:00");
      shifted.setDate(shifted.getDate() + 7);
      date = isoDate(shifted);
    }
    ordered.push({ ...d, date });
  }
  return ordered.length > 1 ? ordered : [];
}

/**
 * Убирает названные даты из текста напоминания.
 *
 * Нужно, потому что разбор текста снимает только одну дату — ту, которую
 * принял за главную. Без этой чистки в напоминании остались бы обрывки:
 * «Позвонить маме завтра и», «Позвонить маме и в субботу».
 *
 * @param {string} text — текст напоминания
 * @param {string[]} matches — что вырезать («завтра», «в субботу», «28 и 29 ноября»)
 */
export function stripDatesFromText(text, matches) {
  let out = String(text || "");
  const unique = [...new Set(matches.filter(Boolean))].sort(
    (a, b) => b.length - a.length,
  );
  for (const m of unique) {
    const re = new RegExp(
      LB + m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + RB,
      "giu",
    );
    out = out.replace(re, " ");
  }
  return (
    out
      .replace(/\s{2,}/g, " ")
      // Союз, оставшийся от перечисления перед временем:
      // «позвонить маме и в 15:00» → «позвонить маме в 15:00».
      .replace(/\s+(?:и|а)\s+(?=(?:в|во)\s*\d)/giu, " ")
      // Висящий союз: «Позвонить маме и» → «Позвонить маме».
      .replace(/(?:^|\s)(?:и|а)\s*$/iu, "")
      .replace(/^[\s,;]+|[\s,;]+$/g, "")
      .trim()
  );
}