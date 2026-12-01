// domain/time-edit.js — как именно меняется время у одного срабатывания.
//
// Раньше это правило жило прямо в App.jsx (changeTimeOne), и проверить его
// тестом было нельзя. Дефект, найденный на телефоне 01.12.2026: человек менял
// время карточки «22:51» на «23:30» и вместо одной карточки на новом времени
// видел две — «22:51» и «23:30».
//
// Причина. Старое срабатывание исключается из расписания по точному моменту
// времени (excludedInstants), а у разового напоминания (kind: "once") этот
// момент хранится с секундами и миллисекундами: «…T18:51:36.674Z». Показ
// события их отбрасывает, а исключение совпадало только с точностью до
// миллисекунды. Исключение не срабатывало никогда, время из расписания не
// убиралось, а новое — добавлялось.
//
// Второй дефект того же места: у правила на несколько дат время добавлялось
// сразу ВСЕМ датам. «Изменить только 2 декабря на 11:00» переносило и 3-е
// число. Теперь «только этот день» — это отдельное напоминание на этот день
// (см. splitDayAsOwn в App.jsx), а здесь день из серии убирается.
//
// Все времена здесь — целые минуты. Секунд и миллисекунд в моменте
// срабатывания быть не должно: иначе исключение снова не совпадёт.

import { shortTime, zone, zonedTime } from "./calendar.js";

/** Момент срабатывания, округлённый вниз до минуты. */
export function minuteOf(t) {
  const n = Number(t);
  if (!Number.isFinite(n)) return NaN;
  return n - (((n % 60000) + 60000) % 60000);
}

/**
 * Время карточки как «ЧЧ:ММ».
 *
 * Берём его из самого момента срабатывания, а не из строки расписания: у
 * правила с несколькими временами строка может не совпасть с показанным.
 */
export function entryTime(entry) {
  if (!entry) return "";
  if (typeof entry.time === "string" && /^\d{1,2}:\d{2}$/.test(entry.time))
    return entry.time;
  const n = Number(entry.at);
  return Number.isFinite(n) ? shortTime(n) : "";
}

/** Часовой пояс, в котором живёт расписание правила. */
function tzOf(rule) {
  return rule?.schedule?.timezoneMode === "fixed"
    ? rule.schedule.timezone
    : undefined;
}

/**
 * Момент «эта дата в это время» — всегда целая минута.
 *
 * Нужен, чтобы исключить старое срабатывание именно тем числом, которое
 * потом увидит показ событий.
 */
export function instantOf(date, time, rule) {
  if (!date || !/^\d{1,2}:\d{2}$/.test(time || "")) return NaN;
  return zonedTime(date, time, tzOf(rule) || zone());
}

/**
 * Идентификатор срабатывания так, как его собирает показ событий
 * (occurrencesInMonth в domain/groups.js): «id правила@момент».
 *
 * Нужен, чтобы после отделения дня сразу открыть правку времени именно у
 * новой карточки.
 */
export function occurrenceId(rule, date, time) {
  const at = instantOf(date, time, rule);
  return Number.isFinite(at) ? `${rule.id}@${at}` : null;
}

/**
 * Нужно ли отделять день в своё напоминание, прежде чем менять ему время.
 *
 * У правила на несколько конкретных дат времена хранятся одним списком на все
 * дни. Заменить время «только второму декабря» внутри такого правила
 * невозможно: 3-е число отставало бы от 2-го. Поэтому такой день сначала
 * отделяется в самостоятельное напоминание (splitDayAsOwn в App.jsx), и уже
 * у него меняется время. Показ списка об этом спрашивает: «только этот день
 * или все даты».
 */
export function needsDaySplit(rule) {
  return (
    rule?.schedule?.kind === "dates" &&
    (rule.schedule.dates || []).length > 1
  );
}

/**
 * Переносит время ОДНОГО срабатывания на эту же дату.
 *
 * Повтор («каждый четверг») переносить по одному дню не умеет: в правиле
 * одно время на все дни. Поэтому такой случай здесь не обрабатывается —
 * вызывающий код меняет время всего правила.
 *
 * @returns {object} копия правила с новым временем
 */
export function retimeOccurrence(rule, entry, time) {
  const date = entry.date,
    oldTime = entryTime(entry),
    // Исключаем и отброшенный до минуты момент из карточки, и старое время
    // на этот день. Оба числа целые до минуты — так исключение совпадёт с
    // тем, что показывает список событий.
    drop = [
      minuteOf(entry.at),
      instantOf(date, oldTime, rule),
    ].filter((t) => Number.isFinite(t)),
    excluded = [
      ...new Set([
        ...(rule.schedule.excludedInstants || []).map(minuteOf),
        ...drop,
      ]),
    ].filter((t) => Number.isFinite(t));

  if (rule.schedule.kind === "once") {
    // Разовое остаётся разовым: дата одна, время одно. Раньше здесь
    // получался список дат с двумя временами — отсюда вторая карточка.
    return {
      ...rule,
      schedule: {
        ...rule.schedule,
        kind: "once",
        at: new Date(instantOf(date, time, rule)).toISOString(),
        excludedInstants: excluded,
      },
    };
  }

  // Правило на конкретные даты. У него времена хранятся ОДНИМ списком на все
  // дни, поэтому «поменять время только этому дню» внутри правила
  // невозможно: вместе с ним переехали бы и соседние даты. Именно так и
  // получалось «поменял 2 декабря, а сдвинулось и 3-е». Такой день сначала
  // отделяется в своё напоминание (needsDaySplit / splitDayAsOwn в App.jsx),
  // и сюда приходит уже правило с одной датой.
  if (needsDaySplit(rule))
    throw new Error(
      "Этот день нужно отделить от серии, прежде чем менять ему время",
    );

  const sameDay = entryTime(entry),
    times = [...new Set(rule.schedule.times || [])],
    nextTimes = [
      ...new Set([
        ...times.filter((t) => t !== sameDay),
        time,
      ]),
    ].sort();
  return {
    ...rule,
    schedule: {
      ...rule.schedule,
      kind: "dates",
      dates: [...new Set(rule.schedule.dates || [date])].sort(),
      times: nextTimes,
      excludedInstants: excluded,
    },
  };
}