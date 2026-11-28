// domain/time-conflicts.js — одно напоминание на одно время.
//
// Правило владельца: разные напоминания не могут стоять на одну и ту же дату
// и одно и то же время. Два дела в одну минуту всё равно не сделать, а на
// экране они сольются в одну карточку — человек будет уверен, что поставил
// оба, и одно из них пропустит.
//
// Проверка считается по срабатываниям, а не по записям расписания. Это важно
// для повторов: «каждый понедельник в 9:00» и разовое напоминание на
// ближайший понедельник в 9:00 — разные записи, но одно и то же время.
//
// Месяцы для проверки берутся те же, что и для дневного предела
// (day-capacity.js): конкретные даты правил плюс год вперёд, если есть
// повторяющиеся. Так две проверки видят один и тот же набор дней.
import { localDate } from "./calendar.js";
import { occurrencesInMonth } from "./groups.js";

/**
 * Единственный текст отказа на это правило.
 *
 * Формулировка владельца, дословно. Она же показывается при вводе, до нажатия
 * «Готово»: человек должен узнать о столкновении, пока ещё просто набирает
 * фразу, а не после того, как всё набрал.
 */
export const TIME_CONFLICT_MESSAGE =
  "На это время назначено другое напоминание! Измените время/дату!";

/** Месяц «ГГГГ-ММ» для момента времени. */
function monthOf(t) {
  return localDate(new Date(t)).slice(0, 7);
}

/**
 * Находит столкновение «та же дата + то же время» у разных напоминаний.
 *
 * @param {object[]} existing — уже сохранённые напоминания
 * @param {object[]} candidates — те, что сейчас сохраняются
 * @param {{now?: number}} [options]
 * @returns {{date: string, time: string, id: string, withId: string}|null}
 *   null означает, что время свободно.
 */
export function findTimeConflict(existing, candidates, options = {}) {
  const now = Number.isFinite(options.now) ? options.now : Date.now();
  const enabled = (candidates || []).filter(
    (r) => r && r.schedule && r.enabled !== false,
  );
  if (!enabled.length) return null;

  const months = new Set();
  let recurring = false;
  for (const r of enabled) {
    const s = r.schedule;
    if (s.kind === "dates") for (const d of s.dates || []) months.add(d.slice(0, 7));
    else if (s.kind === "once" && Number.isFinite(new Date(s.at).getTime()))
      months.add(monthOf(s.at));
    else recurring = true;
  }
  // Повторяющееся правило может совпасть с любым днём, поэтому смотрим год
  // вперёд — так же, как дневной предел. Уже сохранённые конкретные даты
  // добавляем отдельно: они могут лежать дальше этого года.
  if (recurring) {
    const start = new Date(now);
    for (let i = 0; i <= 12; i++)
      months.add(
        localDate(
          new Date(start.getFullYear(), start.getMonth() + i, 1, 12),
        ).slice(0, 7),
      );
    for (const r of existing || []) {
      const s = r?.schedule;
      if (!s) continue;
      if (s.kind === "dates")
        for (const d of s.dates || []) months.add(d.slice(0, 7));
      if (s.kind === "once" && Number.isFinite(new Date(s.at).getTime()))
        months.add(monthOf(s.at));
    }
  }

  const ids = new Set(enabled.map((r) => r.id));
  const rules = [
    ...(existing || []).filter((r) => !ids.has(r?.id)),
    ...enabled,
  ];

  for (const month of [...months].sort()) {
    // Ключ — «дата@время». Владелец запоминается, чтобы столкновение внутри
    // одного напоминания (одно и то же время дважды у него самого) не
    // считалось ошибкой: за это правило не отвечает.
    const owner = new Map();
    for (const e of occurrencesInMonth(rules, month)) {
      const key = e.date + "@" + e.time;
      const first = owner.get(key);
      if (!first) {
        owner.set(key, e.reminderId);
        continue;
      }
      if (first === e.reminderId) continue;
      // Мешает только то, в чём участвует сохраняемое напоминание. Иначе
      // старая пара, оставшаяся в данных с прежних версий, запрещала бы
      // сохранять вообще всё.
      if (!ids.has(first) && !ids.has(e.reminderId)) continue;
      return {
        date: e.date,
        time: e.time,
        id: e.reminderId,
        withId: first,
      };
    }
  }
  return null;
}

/**
 * То же, что findTimeConflict, но отказом.
 *
 * Выбрасывает ошибку с текстом владельца — вызывающий код показывает её тем
 * же путём, что и остальные отказы сохранения, и введённое не теряется.
 */
export function assertNoTimeConflict(existing, candidates, options = {}) {
  if (findTimeConflict(existing, candidates, options))
    throw Error(TIME_CONFLICT_MESSAGE);
}