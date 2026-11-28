// domain/draft-model.js — черновик напоминания и его вспомогательные функции.
//
// Вынесено из App.jsx: это чистые данные и форматирование, не связанные
// с React. Благодаря этому их можно покрыть тестами без рендера интерфейса.
import { COLORS } from "./groups.js";
import {
  localDate,
  pad,
  hasPastOccurrence,
  PAST_TIME_MESSAGE,
} from "./calendar.js";
import { editorPhrase } from "./home-editor.js";
import { findTimeConflict, TIME_CONFLICT_MESSAGE } from "./time-conflicts.js";

export const uid = () => crypto.randomUUID();

/** «1 событие», «2 события», «5 событий» — русские формы множественного числа. */
export const eventCount = (n) =>
  `${n} ${new Intl.PluralRules("ru").select(n) === "one" ? "событие" : new Intl.PluralRules("ru").select(n) === "few" ? "события" : "событий"}`;

/** Пустой черновик правила. Цвет берётся по кругу, чтобы группы различались. */
export const blank = (index = 0) => ({
  id: uid(),
  text: "",
  phrase: "",
  selectedDates: [],
  dates: [],
  times: [],
  color: COLORS[index % COLORS.length],
  issues: [],
  // Сомнения разбора: неоднозначный час («в час»), несколько дат во фразе.
  // По ним показывается переспрос перед сохранением — не ошибка, поэтому
  // отдельно от issues.
  doubts: [],
  // Слово даты, которое человек произнёс: «сегодня», «завтра»,
  // «послезавтра» или ничего. В бесплатной версии дату из него не берём,
  // но по нему сообщаем, что напоминание записано на сегодня.
  spokenDateWord: null,
});

/**
 * Пояснение к дате после сохранения. *
 * В бесплатной версии дата берётся только с календаря. Если человек её не
 * отметил, напоминание встаёт на сегодня — и об этом надо сказать, иначе
 * сказанное «завтра» останется у него в голове, а сработает сегодня.
 */
export function dateNote(draft) {
  // Собираем даты из всех мест, где человек их задал, а не берём первое
  // непустое: пустой массив — тоже «истинное» значение, и если дата пришла
  // из речи (она лежит в dates), первой оказывалась пустая selectedDates.
  // Проверка обрывалась на ней, и человек, сохранив «завтра в 10:00», читал
  // «записано на сегодня», хотя напоминание стояло на завтра.
  //
  // schedule.dates сюда НЕ входит: когда дату не называли и не отмечали,
  // parseGroup кладёт туда сегодняшний день как запасной — и пояснение
  // «записано на сегодня» пропало бы именно в том случае, для которого оно
  // и написано.
  const chosen = [...(draft?.selectedDates || []), ...(draft?.dates || [])];
  if (chosen.length) return "";
  // Разовое («через час») и повторяющееся («каждый понедельник») правило
  // хранят свой день в самом расписании. «Сегодня» здесь было бы догадкой:
  // «через час», сказанное в 23:30, срабатывает завтра.
  const kind = draft?.schedule?.kind;
  if (kind === "once" || kind === "interval" || kind === "calendar") return "";
  const word = draft?.spokenDateWord;
  if (word === "tomorrow" || word === "afterTomorrow")
    return "Дата не выбрана, напоминание записано на сегодня. Чтобы перенести на другой день, отметьте его в календаре.";
  return "Напоминание записано на сегодня.";
}

/**
 * Черновик, сохранённый в прошлый раз.
 * localStorage может содержать мусор (например, после ручной правки или
 * старой версии) — тогда возвращаем пустой объект, а не падаем.
 */
export function cachedDrafts() {
  try {
    return JSON.parse(localStorage.getItem("raminde.drafts.v3") || "{}");
  } catch {
    return {};
  }
}

/** «7 ноября» из строки вида 2026-11-07. */
export const dateLabel = (d) =>
  new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long" }).format(
    new Date(d + "T12:00:00"),
  );

/**
 * Нужно ли переспросить о двусмысленном разборе перед сохранением.
 *
 * Вынесено из App.jsx: это решение о данных, а не о разметке, и его нужно
 * проверять тестом. Ошибка здесь дорогая в обе стороны — лишний вопрос
 * раздражает на каждой обычной фразе, а пропущенный сохраняет напоминание
 * не на то время.
 *
 * Спрашиваем о часе, когда есть из чего выбрать: «в час» — 13:00 или 01:00,
 * «полчетвёртого» — 15:30 или 03:30. Ошибка стоит полсуток, поэтому вопрос
 * уместен.
 *
 * О нескольких датах — только когда дата уже известна: иначе человек сначала
 * выбирает время, и вопрос о датах был бы преждевременным.
 */
export function wantsTimeConfirm(current) {
  const doubts = current?.doubts || [];
  if (doubts.some((d) => d.kind === "hour")) return true;
  return (
    doubts.some((d) => d.kind === "dates") &&
    Boolean(current?.dates?.length || current?.selectedDates?.length)
  );
}

/**
 * Переносит разбор на другое чтение часа.
 *
 * Нужно для переспроса «13:00 или 01:00?»: показываем оба варианта, и выбор
 * человека должен попасть и в расписание, и в текст в поле ввода. Иначе
 * напоминание сработало бы по одному времени, а человек видел бы другое.
 *
 * В поле ввода время уже показано цифрами (в этом и смысл подсказки), поэтому
 * заменяем прежнее «13:00» на выбранное — по исходной фразе («в час позвонить»)
 * такую замену сделать нельзя: выбранного времени в ней ещё нет.
 *
 * @param {object} draft — текущий черновик
 * @param {string} clock — выбранное время «ЧЧ:ММ»
 * @param {string} [previous] — прежнее время, которое заменяем
 * @param {Date} [now] — для сборки текста поля
 */
export function applyHourChoice(draft, clock, previous, now = new Date()) {
  if (!draft || !clock) return draft;
  const [h, m] = clock.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return draft;
  const old = previous || draft.doubts?.find((d) => d.kind === "hour")?.chosen;
  const next = { ...draft };

  // Время в расписании.
  if (draft.schedule?.kind === "once" && draft.schedule.at) {
    const at = new Date(draft.schedule.at);
    at.setHours(h, m, 0, 0);
    next.schedule = { ...draft.schedule, at: at.toISOString() };
  }
  const times = draft.times?.length ? draft.times : draft.schedule?.times;
  if (times?.length) {
    const patched = times.map((t) => (t === old ? clock : t));
    next.times = patched;
    if (next.schedule) next.schedule = { ...next.schedule, times: patched };
  }

  // Текст в поле ввода: «в 13:00 позвонить» → «в 01:00 позвонить».
  if (old) {
    const shown = editorPhrase(draft, now);
    const patched = shown.replace(old, clock);
    if (patched !== shown) next.phrase = patched;
  }
  return next;
}

/**
 * Предупреждение о прошедшем времени, которое показывается прямо при вводе.
 *
 * Вынесено из App.jsx: это решение о данных, и его нужно проверять тестом.
 * Раньше проверка смотрела только на отмеченные даты и потому молчала на
 * самой частой фразе — «выйти в 13 часов»: дату не называли, значит список
 * дат пуст, и предупреждения не было. Человек узнавал о проблеме только
 * по нажатию «Готово», когда всё уже набрано.
 *
 * Если дата не выбрана и не названа, напоминание встанет на сегодня (так
 * решает buildGroup). Поэтому проверяем именно то расписание, которое
 * получится при сохранении: сегодняшний день плюс названное время.
 *
 * @param {object} current — текущий черновик
 * @param {Date} [now] — текущий момент
 * @returns {string} текст сообщения или пустая строка
 */
export function pastNotice(current, now = new Date()) {
  const schedule = current?.schedule;
  const times = (current?.times || schedule?.times || []).filter(Boolean);

  // Разовый запуск («через два часа») и интервал хранят свой момент в самом
  // расписании. Подставлять вместо него сегодняшний день нельзя: «через час»,
  // сказанное в 23:30, сработает завтра, и предупреждение было бы ложным.
  if (schedule?.kind === "once" || schedule?.kind === "interval")
    return hasPastOccurrence(schedule, now.getTime()) ? PAST_TIME_MESSAGE : "";

  // Повторяющееся правило («каждый понедельник в 9 утра»): у него есть будущие
  // срабатывания, а hasPastOccurrence ругается только тогда, когда их не
  // осталось. Часы берём из черновика: их могли поменять вручную.
  if (schedule?.kind === "calendar")
    return hasPastOccurrence(
      times.length ? { ...schedule, times } : schedule,
      now.getTime(),
    )
      ? PAST_TIME_MESSAGE
      : "";

  if (!times.length) return "";

  // Дата не названа и не отмечена — напоминание встанет на сегодня (так решает
  // buildGroup). Поэтому проверяем то расписание, которое получится при
  // сохранении: сегодняшний день плюс названное время.
  const dates = current?.selectedDates?.length
    ? current.selectedDates
    : current?.dates?.length
      ? current.dates
      : schedule?.dates?.length
        ? schedule.dates
        : [localDate(now)];

  return hasPastOccurrence(
    {
      ...schedule,
      kind: "dates",
      dates,
      times,
      timezoneMode: schedule?.timezoneMode || "deviceLocal",
    },
    now.getTime(),
  )
    ? PAST_TIME_MESSAGE
    : "";
}

/**
 * Предупреждение «на это время уже есть напоминание» при вводе.
 *
 * То же правило, что проверяется при сохранении (domain/time-conflicts.js), но
 * показанное заранее: человек узнаёт о столкновении, пока набирает фразу или
 * отмечает дату, а не после нажатия «Готово», когда всё уже набрано.
 *
 * Пустой черновик молчит, чтобы новый ввод не открывался чужим сообщением.
 * Текст напоминания здесь не важен — важно время: проверка идёт по
 * расписанию, которое получится при сохранении, и по уже сохранённым
 * напоминаниям без текущего (правка сама с собой не конфликтует).
 *
 * @param {object} current — текущий черновик
 * @param {object[]} reminders — сохранённые напоминания
 * @returns {string} текст сообщения или пустая строка
 */
export function timeClashNotice(current, reminders) {
  const schedule = current?.schedule;
  const times = (current?.times || schedule?.times || []).filter(Boolean);
  if (!times.length) return "";
  const dates = current?.selectedDates?.length
    ? current.selectedDates
    : current?.dates?.length
      ? current.dates
      : null;
  // Без даты сохранение поставит напоминание на сегодня — проверяем именно
  // это, как и в pastNotice. У повторяющегося правила свои дни в расписании.
  const upcoming =
    dates || schedule?.kind === "dates" || schedule?.kind === "calendar"
      ? schedule
      : null;
  const candidate = {
    ...(current || {}),
    enabled: true,
    schedule:
      upcoming?.kind && upcoming.kind !== "dates"
        ? { ...upcoming, times }
        : {
            ...(upcoming || {}),
            kind: "dates",
            dates: dates || [localDate(new Date())],
            times,
            timezoneMode: upcoming?.timezoneMode || "deviceLocal",
          },
  };
  return findTimeConflict(reminders || [], [candidate])
    ? TIME_CONFLICT_MESSAGE
    : "";
}

/** Сдвиг месяца на step: «2026-11», -1 → «2026-10». */
export function shiftMonth(m, step) {
  const [y, n] = m.split("-").map(Number),
    d = new Date(y, n - 1 + step, 1);
  return d.getFullYear() + "-" + pad(d.getMonth() + 1);
}
