// domain/draft-model.js — черновик напоминания и его вспомогательные функции.
//
// Вынесено из App.jsx: это чистые данные и форматирование, не связанные
// с React. Благодаря этому их можно покрыть тестами без рендера интерфейса.
import { COLORS } from "./groups.js";
import {
  localDate,
  pad,
  hasPastOccurrence,
  nextDateForTimes,
  PAST_TIME_MESSAGE,
  describe,
} from "./calendar.js";
import { editorPhrase } from "./home-editor.js";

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
export function dateNote(draft, now = new Date()) {
  // Собираем даты из всех мест, где человек их задал, а не берём первое
  // непустое: пустой массив — тоже «истинное» значение, и если дата пришла
  // из речи (она лежит в dates), первой оказывалась пустая selectedDates.
  // Проверка обрывалась на ней, и человек, сохранив «завтра в 10:00», читал
  // «записано на сегодня», хотя напоминание стояло на завтра.
  //
  // schedule.dates сюда НЕ входит: когда дату не называли и не отмечали,
  // parseGroup кладёт туда запасной день — и пояснение «записано на сегодня»
  // пропало бы именно в том случае, для которого оно и написано. Но сам этот
  // день теперь может быть и завтрашним (nextDateForTimes), и тогда назвать
  // его всё равно нужно: см. plannedDay ниже.
  const chosen = [...(draft?.selectedDates || []), ...(draft?.dates || [])];
  if (chosen.length) return "";
  // Разовое («через час») и повторяющееся («каждый понедельник») правило
  // хранят свой день в самом расписании. «Сегодня» здесь было бы догадкой:
  // «через час», сказанное в 23:30, срабатывает завтра.
  const kind = draft?.schedule?.kind;
  if (kind === "once" || kind === "interval" || kind === "calendar") return "";
  const word = draft?.spokenDateWord;
  const byCalendar = word === "tomorrow" || word === "afterTomorrow";
  // День, который выбрал не человек, а правило «ближайшее будущее время».
  // 29.11 в 12:47 фраза «в девять утра» встаёт на 30-е, и подпись «записано
  // на сегодня» противоречила бы самому напоминанию. Называем день прямо.
  const planned = (draft?.schedule?.dates || []).filter(Boolean);
  const plannedDay = planned.length === 1 ? planned[0] : null;
  if (plannedDay && plannedDay !== localDate(now)) {
    const note = `напоминание записано на ${dateLabel(plannedDay)}.`;
    return byCalendar
      ? `Дата не выбрана, ${note} Чтобы перенести на другой день, отметьте его в календаре.`
      : note[0].toUpperCase() + note.slice(1);
  }
  if (byCalendar)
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
 * Незаконченный ли набор времени в конце фразы.
 *
 * Человек печатает «напомни в 18:00» посимвольно, и на шаге «напомни в 1»
 * разбор видел готовое время 01:00 (или 13:00) и сразу показывал «Проверьте
 * время/дату!» — предупреждение мигало посреди набора, хотя дописать ещё
 * ничего не мешало. Здесь мы узнаём такие шаги и молчим.
 *
 * Слово времени («в семь») не считаем незаконченным: это законченное слово.
 * Частичные слова вида «в сем» тоже не ловим намеренно — их разбор всё равно
 * не примет за час, и предупреждения не будет.
 *
 * @param {object} current — текущий черновик
 * @returns {boolean}
 */
export function endsWithPartialClock(current) {
  const phrase = String(current?.phrase ?? "").trimEnd();
  if (!phrase) return false;
  // «в 1», «в 18», «на 7»: число часов без минут и без продолжения фразы.
  // «в 18 часов» — законченная запись, её не трогаем.
  if (/(?:^|\s)(?:в|на)\s*\d{1,2}\s*$/iu.test(phrase)) return true;
  // «в 18:», «в 18:0»: минуты ещё набирают.
  if (/(?:^|\s)(?:в|на)\s*\d{1,2}:\d?\s*$/iu.test(phrase)) return true;
  return false;
}

/**
 * Что приложение поняло из фразы — отдельной строкой под полем ввода.
 *
 * Зачем это отдельно от поля. Раньше распознанные дату и время показывали,
 * переписывая сам текст («завтра» → «30.11»). Пока человек печатал, поле
 * подменялось 26 раз на одну фразу, курсор прыгал, и ввод выглядел
 * «сломанным». Теперь поле остаётся ровно тем, что человек набрал, а
 * понятое время и дата видны рядом — проверить можно, мешать нельзя.
 *
 * Возвращает пустую строку, когда показывать нечего: нет времени, время ещё
 * набирают или в поле пусто.
 *
 * @param {object} current — текущий черновик
 * @param {Date} [now] — для подписи «сегодня»
 * @param {object} [options] — allowPast: правка сохранённого, см. pastNotice
 * @returns {string}
 */
export function understoodNote(current, now = new Date()) {
  if (endsWithPartialClock(current)) return "";
  const times = (current?.times || current?.schedule?.times || []).filter(
    Boolean,
  );
  if (!times.length) return "";
  const schedule = current?.schedule || {};
  // Повторяющееся правило уже называет себя словами («каждый понедельник»),
  // и повторять его датой в подсказке незачем — это вернуло бы ту же
  // подмену, от которой мы ушли.
  if (schedule.kind === "calendar" || schedule.kind === "interval") {
    const parts = [describe(schedule), times.join(" · ")].filter(Boolean);
    return "Понял: " + parts.join(" · ");
  }
  const dates = current?.selectedDates?.length
    ? current.selectedDates
    : current?.dates?.length
      ? current.dates
      : schedule?.dates?.length
        ? schedule.dates
        : [nextDateForTimes(now, times)];
  const day = dates.length
    ? dates
        .slice(0, 3)
        .map((d) => dateLabel(d))
        .join(", ") + (dates.length > 3 ? " и ещё " + (dates.length - 3) : "")
    : "сегодня";
  return "Понял: " + day + " в " + times.join(" · ");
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
export function pastNotice(current, now = new Date(), options = {}) {
  // Пока время не дописано, судить не о чем: «напомни в 1» — это ещё набор
  // «18:00», а не напоминание на час дня. Без этой проверки предупреждение
  // вспыхивало посреди набора и гасло на следующем нажатии.
  if (endsWithPartialClock(current)) return "";
  // Правка уже сохранённого напоминания: прошлые срабатывания в нём законны,
  // и сохранение такие правила пропускает (buildGroup с allowPast). Молчим,
  // иначе при открытии карточки на правку человек сразу видел ошибку, хотя
  // «Готово» сохраняет без возражений.
  if (options.allowPast) return "";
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

  // Дата не названа и не отмечена — напоминание встанет на ближайший день,
  // когда это время ещё впереди (так решает nextDateForTimes в groups.js).
  // «Ближайший», а не «сегодня»: время без даты, сказанное после полудня
  // («в девять утра»), переносится на завтра, и предупреждать о прошлом
  // не о чем. Если же день назван явно («сегодня в 10 утра») — он и берётся.
  const dates = current?.selectedDates?.length
    ? current.selectedDates
    : current?.dates?.length
      ? current.dates
      : schedule?.dates?.length
        ? schedule.dates
        : [nextDateForTimes(now, times)];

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
 * Сдвиг месяца на step: «2026-11», -1 → «2026-10». */
export function shiftMonth(m, step) {
  const [y, n] = m.split("-").map(Number),
    d = new Date(y, n - 1 + step, 1);
  return d.getFullYear() + "-" + pad(d.getMonth() + 1);
}
