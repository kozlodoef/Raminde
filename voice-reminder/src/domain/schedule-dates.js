// domain/schedule-dates.js — на какие дни и сколько раз рассчитано напоминание.
//
// Нужно, чтобы отличить «одно событие» от «серии»: удаляя карточку одного
// дня, человек должен знать, исчезнет ли только этот день или вся серия.
//
// Важно различать две разные вещи, которые раньше смешивались:
//  - несколько ДАТ: «24 и 26 ноября»;
//  - несколько ВРЕМЁН в один день: «24 ноября в 9:00 и в 12:00».
// Раньше количество считалось как даты × времена и любое число больше
// одного подписывалось «запланировано на несколько дат». Для одного дня с
// двумя временами это было неправдой.

import { localDate, nextOccurrences } from "./calendar.js";

/**
 * Даты, на которые расписано правило.
 *
 * У повтора конечного списка дат нет, поэтому раньше здесь возвращался пустой
 * список. Из-за этого повтор выглядел как «правило без дат»: в App.jsx
 * удаление карточки считало, что убирает последний день серии, и стирало
 * напоминание целиком, не спрашивая.
 *
 * Теперь у повтора возвращается показанный день (date), а если его не
 * передали — ближайшее будущее срабатывание. Пустым список остаётся только
 * у правила без единого будущего срабатывания: тогда удалять и правда нечего.
 *
 * @param {object} rule — напоминание
 * @param {string} [date] — день, о котором спрашивают («ГГГГ-ММ-ДД»)
 */
export function ruleDates(rule, date = null) {
  const s = rule?.schedule;
  if (!s) return [];
  if (s.kind === "dates") return [...new Set(s.dates || [])].sort();
  if (s.kind === "once") return s.at ? [localDate(new Date(s.at))] : [];
  if (s.kind === "interval") return [];
  // Повтор: сначала названный день, иначе — ближайшее срабатывание.
  if (typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date))
    return [date];
  const next = nextOccurrences(s, Date.now(), 1, null)[0];
  return next ? [localDate(new Date(next))] : [];
}

/** Времена, на которые расписано правило. */
export function ruleTimes(rule) {
  const s = rule?.schedule;
  if (!s) return [];
  if (s.kind === "dates") return [...new Set(s.times || [])].sort();
  if (s.kind === "once") return s.at ? [localDate(new Date(s.at))] : [];
  return [];
}

/** Стоит ли правило больше чем на один день. */
export function spansSeveralDays(rule) {
  return ruleDates(rule).length > 1;
}

/**
 * Что именно предстоит изменить или удалить.
 *
 * Возвращает разбор, по которому строятся и решение «спрашивать ли», и сама
 * подпись.
 *
 * Про повторы («каждый четверг», «каждое 5-е число», «каждый день») раньше
 * здесь стояло «спрашивать не о чем»: конечного списка дат у них нет. На
 * практике вышло наоборот — именно у повтора удаление одной карточки стирало
 * всю серию, и человек об этом не спрашивал. Поэтому спрашиваем и у повтора:
 * «удалить только этот день» (день исключается) или «удалить все даты»
 * (правило убирается целиком).
 *
 * Одна дата с двумя временами — это два события в один день: удаляя карточку
 * одного времени, про остальные время того же дня не спрашивают, их и так
 * видно рядом.
 */
export function occurrenceScope(rule, date = null) {
  const s = rule?.schedule;
  if (!s)
    return {
      days: 0,
      times: 0,
      total: 0,
      recurring: false,
      multiDay: false,
      multiTime: false,
      ask: false,
    };
  const days = ruleDates(rule, date).length;
  const times = Math.max(1, (s.times || []).length);
  // Повторы (ежедневно, по будням) не имеют конечного списка: число
  // срабатываний у них не считается.
  const recurring = !["dates", "once"].includes(s.kind);
  return {
    days,
    times,
    total: recurring ? 0 : Math.max(days, 1) * times,
    recurring,
    multiDay: days > 1,
    multiTime: times > 1,
    // Спрашиваем при нескольких датах и у любого повтора: у повтора «этот
    // день» и «все даты» — разные действия.
    ask: recurring || days > 1,
  };
}

/**
 * Подпись к выбору «только это или все».
 *
 * Окно показывается у серии из нескольких дат и у повтора, поэтому текст
 * строится вокруг них. Повтору «запланировано на 1 дату» не подходит: дата
 * у него одна только в показанном дне.
 */
export function scopeWording(rule, date = null) {
  const { days, times, multiDay, multiTime, recurring } = occurrenceScope(
    rule,
    date,
  );
  if (recurring) {
    const f = rule?.schedule?.frequency;
    if (f === "weekly") return "повторяется каждую неделю";
    if (f === "monthly") return "повторяется каждый месяц";
    if (f === "yearly") return "повторяется каждый год";
    return "повторяется каждый день";
  }
  if (multiDay && multiTime)
    return `запланировано на ${days} даты, по ${times} раза в день`;
  if (multiDay) return `запланировано на несколько дат (${days})`;
  return "запланировано один раз";
}

/** Сколько всего срабатываний даёт правило. */
export function ruleOccurrenceCount(rule) {
  return occurrenceScope(rule).total;
}
