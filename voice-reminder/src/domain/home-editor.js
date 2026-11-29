import { parseGroup, dropDateWords, spokenDateKind } from "./groups.js";
import { localDate } from "./calendar.js";
import { toDigits } from "./phrase-digits.js";
import { spokenDate, stripDate, dateComplaint } from "./dates-spoken.js";

// The editor shows the complete phrase; the stored reminder keeps only its subject.
//
// Дату и время показываем цифрами: «завтра в семь утра» читается медленнее,
// чем «18.11 в 07:00», и в цифрах легче заметить ошибку распознавания.
// Исходная расшифровка при этом сохраняется в originalTranscript и не теряется.
export function editorPhrase(draft, now = new Date()) {
  const source =
    typeof draft.phrase === "string"
      ? draft.phrase
      : draft.originalTranscript || "";
  if (source) return toDigits(source, draft, now);
  return [
    draft.text || "",
    ...(draft.times || draft.schedule?.times || []).map((t) => `в ${t}`),
  ]
    .join(" ")
    .trim();
}
/**
 * Разбирает фразу из поля ввода.
 *
 * options.dates — понимать ли даты, сказанные словами. Сейчас это доступно
 * всем: «завтра», «в пятницу», «двадцать пятого декабря» разбираются и
 * голосом, и при наборе. Флаг остался для совместимости: выключить разбор
 * можно явно ({ dates: false }), и тогда слова даты не станут текстом
 * напоминания — их снимет dropDateWords.
 */
export function parseEditor(phrase, current, now = new Date(), options = {}) {
  const dateSpeech = options.dates !== false;
  const parsed = parseGroup(
    phrase,
    current.selectedDates || [],
    now,
    { dates: dateSpeech },
  );
  // Даты, уже стоящие в черновике, — вернуть, если фраза своей даты не назвала.
  //
  // Так черновик открывает правку сохранённого напоминания (editRule в
  // App.jsx): дни лежат в dates, а selectedDates пуст. Раньше при наборе
  // следующего же слова разбор не находил дат и подставлял сегодняшний день —
  // человек правил текст, а напоминание молча переезжало на сегодня.
  //
  // Даты не подмешиваются в разбор (иначе фраза «завтра», сказанная при уже
  // выбранной дате, давала бы лишний вопрос «какие даты использовать»), а
  // возвращаются только тогда, когда разбор сам оказался без даты. Прошедшие
  // дни отбрасываем: их разбор не принимает, и держать их в черновике нельзя.
  const keptDates = (
    current?.selectedDates?.length ? current.selectedDates : current?.dates || []
  ).filter((d) => d >= localDate(now));
  const keepDates = (draft) =>
    !keptDates.length ||
    draft.dates?.length ||
    !(draft.schedule?.kind === undefined || draft.schedule.kind === "dates")
      ? draft
      : {
          ...draft,
          dates: [...keptDates].sort(),
          schedule: {
            ...draft.schedule,
            kind: "dates",
            dates: [...keptDates].sort(),
            times: draft.times || draft.schedule?.times || [],
          },
        };

  // Распознавание дат из речи — платная возможность. Когда она недоступна,
  // слова даты из фразы не разбираем, но и в текст напоминания не пускаем:
  // иначе получилось бы «Завтра полить цветы» вместо «Полить цветы».
  if (!dateSpeech) {
    const clean = dropDateWords(phrase);
    const rest = parseGroup(clean || "", [], now, { dates: false });
    return keepDates({
      ...current,
      ...rest,
      phrase: clean,
      text: rest.text,
      dates: current.selectedDates || [],
      selectedDates: current.selectedDates || [],
      dateConflict: null,
      schedule: {
        ...rest.schedule,
        kind: "dates",
        dates: current.selectedDates || [],
        times: rest.times || [],
      },
      // Запоминаем, какое слово даты человек произнёс. Дату из него не
      // берём — день выбирается на календаре, — но при сохранении скажем,
      // что записали на сегодня. Иначе «завтра полить цветы» молча встало
      // бы на сегодня, а человек ждал бы завтра.
      spokenDateWord: spokenDateKind(phrase),
      id: current.id,
      color: current.color,
    });
  }

  // Дату, произнесённую словами («двадцать пятого декабря», «первого
  // сентября»), parseGroup не понимает — она уходила в текст, и
  // напоминание срабатывало сегодня. Разбираем её отдельно и, если
  // нашли, подставляем вместо сегодняшней даты.
  //
  // Но не тогда, когда дат уже несколько: «28 и 29 ноября», «завтра и
  // послезавтра» разобраны списком, и подстановка одной даты стёрла бы
  // вторую. Признак списка — больше одной даты в разборе.
  const spoken = parsed.dates?.length > 1 ? null : spokenDate(phrase, now);
  if (spoken) {
    const alreadySame =
      parsed.dates && parsed.dates.length === 1 && parsed.dates[0] === spoken.date;
    if (!alreadySame) {
      const rest = stripDate(phrase, spoken.match).trim();
      const withoutDate = parseGroup(rest || phrase, [], now, { dates: dateSpeech });
      return keepDates({
        ...current,
        ...withoutDate,
        phrase: rest || withoutDate.text || parsed.text,
        text: withoutDate.text || parsed.text,
        dateConflict: null,
        selectedDates: [spoken.date],
        dates: [spoken.date],
        schedule: {
          ...withoutDate.schedule,
          kind: "dates",
          dates: [spoken.date],
          times:
            (withoutDate.times && withoutDate.times.length
              ? withoutDate.times
              : parsed.times) || [],
        },
        id: current.id,
        color: current.color,
      });
    }
  } else {
    // Дата названа, но такой не бывает: «двадцать девятого февраля» в
    // невисокосный год, «тридцатого февраля», «тридцать первого апреля».
    // Раньше фраза молча вставала на сегодня, и человек был уверен, что
    // поставил напоминание на другой день. Теперь говорим об этом прямо,
    // а разбирать дату не пытаемся: пусть поправит её сам.
    const complaint = dateComplaint(phrase, now);
    if (complaint) {
      // Названную дату убираем и из текста: иначе в напоминании остался бы
      // обрывок «Тридцатого февраля проверить» — дата не поставилась, а
      // слова от неё уцелели.
      const cleaned = dropDateWords(phrase);
      const rest = parseGroup(cleaned || "", [], now, { dates: false });
      // Сообщения может быть два — своё и от разборщика числовой даты
      // («29.02.2027»). Оставляем одно, иначе человек читает одно и то же
      // дважды разными словами.
      const others = (parsed.issues || []).filter(
        (e) => !/Такой даты/i.test(e),
      );
      return keepDates({
        ...current,
        ...parsed,
        phrase: cleaned || phrase,
        text: rest.text || current.text || "",
        issues: [...new Set([...others, complaint])],
        dateConflict: null,
        id: current.id,
        color: current.color,
      });
    }
  }

  return keepDates({
    ...current,
    ...parsed,
    phrase,
    id: current.id,
    color: current.color,
  });
}
/**
 * Отмечает или снимает дату на календаре.
 *
 * options.maxDates — предел дат на одно событие. Сейчас ограничения нет:
 * несколько дат доступны всем, поэтому параметр не передаётся. Оставлен на
 * случай, если предел понадобится вернуть. Снять уже выбранную дату можно
 * всегда, иначе человек не смог бы передумать.
 *
 * Возвращает { draft, blocked }: blocked сообщает, что попытка отклонена, и
 * вызывающий код показывает пояснение. Возвращать ошибку исключением здесь
 * неудобно: выбор даты — обычное действие, и оно не должно ломать экран.
 */
export function toggleEditorDate(current, date, options = {}) {
  const maxDates = Number.isFinite(options.maxDates) ? options.maxDates : null;
  const selected = current.selectedDates ?? current.dates ?? [];
  const removing = selected.includes(date);
  if (!removing && maxDates !== null && selected.length >= maxDates)
    return { draft: current, blocked: true };
  // Нажатие в календаре заменяет названную голосом дату, а не добавляется к
  // ней: если человек сказал «завтра», а потом отметил 23-е, он передумал.
  // Добавление оставило бы напоминание и на завтра, и на 23-е — то есть
  // сработало бы в день, который человек уже отменил.
  //
  // Несколько дат сразу ставит разбор фразы (domain/date-list.js), поэтому
  // «остальные добавьте по очереди» больше не требуется: «28 и 29 ноября»
  // сохраняется на оба дня.
  const dates = removing
    ? selected.filter((d) => d !== date)
    : [...selected, date].sort();
  return {
    blocked: false,
    draft: {
      ...current,
      selectedDates: dates,
      dates,
      dateConflict: null,
      schedule: {
        ...current.schedule,
        kind: "dates",
        dates,
        times: current.times || [],
      },
    },
  };
}
// Late OS callbacks from a cleared/aborted session must never resurrect its text.
export function sessionGate() {
  let generation = 0;
  return { next: () => ++generation, valid: (token) => token === generation };
}

/**
 * Черновик из прошлого запуска — без прошедших дней и с пересчитанным временем.
 *
 * Черновик сохраняется в localStorage при каждом изменении (App.jsx), и при
 * следующем запуске поднимается обратно. Вчерашний черновик приносит вчерашнюю
 * дату: наутро «09:30» с ней уже в прошлом — и человек, ничего не набрав,
 * видит «Проверьте время/дату!», а фраза, набранная заново, садится на
 * вчерашний день. Именно так и выглядело «в 9 утра 30 минут поесть шаурмы:
 * тоже пишет проверить дату время».
 *
 * Что делаем: прошедшие дни убираем, а если фраза даты не называла — день
 * оставляем пустым, и тогда его выберет обычное правило (nextDateForTimes:
 * ближайший день, когда названное время ещё впереди).
 *
 * Время, которое человек назвал сам, не трогаем: переносить его молча нельзя,
 * иначе правка сохранённого напоминания потеряет своё время.
 *
 * @param {object} cached — черновик из localStorage
 * @param {Date} [now] — текущий момент
 * @returns {object} черновик, безопасный для нового запуска
 */
export function reviveDraft(cached, now = new Date()) {
  if (!cached || typeof cached !== "object") return cached;
  const today = localDate(now);
  const keep = (list) => (list || []).filter((d) => d && d >= today);
  const dates = keep(cached.dates);
  const selectedDates = keep(cached.selectedDates);
  // Ничего не протухло — оставляем черновик ровно как был.
  if (
    dates.length === (cached.dates || []).length &&
    selectedDates.length === (cached.selectedDates || []).length
  )
    return cached;
  const schedule = cached.schedule;
  return {
    ...cached,
    dates,
    selectedDates,
    schedule:
      schedule?.kind === "dates"
        ? { ...schedule, dates: selectedDates.length ? selectedDates : dates }
        : schedule,
    // После смены дня разбор из кэша больше не описывает черновик: его
    // пересчитает обычный набор.
    issues: [],
    dateConflict: null,
  };
}
