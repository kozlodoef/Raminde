// «Обед» — обычное слово, а не время.
//
// Владелец 07.12.2026: «При диктовке напоминаний обед расшифровывается как
// 13 часов, а должен понимать как просто слово "обед"».
//
// Проверяем все три пути разбора сразу: голос (parseReminder), сохранение
// (parseGroup/parseEditor) и показ в поле ввода (toDigits). Раньше «в обед»
// превращалось в 13:00 во всех трёх, а само слово из текста исчезало:
// «напомни в обед поесть» сохранялось как «Поесть», а «напомни в обед» —
// вообще пустым, с ошибкой «Добавьте, о чём напомнить».
import test from "node:test";
import assert from "node:assert/strict";

import { parseReminder } from "../src/lib/timeParser.js";
import { parseEditor } from "../src/domain/home-editor.js";
import { parseGroup } from "../src/domain/groups.js";
import { toDigits } from "../src/domain/phrase-digits.js";

// Утро: если бы время подставлялось, оно было бы впереди и не перенеслось
// на завтра — иначе проверка «время не задано» стала бы непоказательной.
const NOW = new Date(2026, 11, 15, 8, 0, 0);

/** Время, которое сохранится: parseGroup → times. */
function savedTimes(phrase) {
  return parseGroup(phrase, [], NOW, { dates: false }).times || [];
}

/** Что видно в поле ввода и что сохранено (редактор). */
function editor(phrase) {
  const draft = parseEditor(phrase, { selectedDates: [] }, NOW, { dates: false });
  return { shown: toDigits(phrase, draft, NOW), times: draft.times || [] };
}

test("«обед» не задаёт время ни в одном из трёх путей", () => {
  const phrases = [
    "напомни в обед поесть",
    "купить хлеб в обед",
    "напомни обед",
    "съесть обед",
  ];
  // Голосовой разбор без названного времени ставит время по умолчанию
  // (ближайший час вперёд), поэтому сравниваем не с пустотой, а с фразой,
  // где «обеда» нет вовсе: время должно совпасть с ней, а не стать 13:00.
  const plain = parseReminder("купить хлеб", NOW).when;
  for (const phrase of phrases) {
    assert.deepEqual(savedTimes(phrase), [], `сохраняется время: «${phrase}»`);
    assert.deepEqual(editor(phrase).times, [], `редактор: время: «${phrase}»`);
    const r = parseReminder(phrase, NOW);
    assert.equal(
      r.when && r.when.getTime(),
      plain && plain.getTime(),
      `голос поставил время по «обеду»: «${phrase}»`,
    );
  }
});

test("слово «обед» остаётся в тексте напоминания", () => {
  const r = parseReminder("напомни в обед поесть", NOW);
  assert.match(r.text, /обед/iu, `текст напоминания: «${r.text}»`);
  assert.match(r.text, /поесть/iu, `текст напоминания: «${r.text}»`);
});

test("«обед» не превращается в 13:00 в поле ввода", () => {
  const { shown } = editor("напомни в обед поесть");
  assert.ok(
    !/13:00/u.test(shown),
    `в поле появилось 13:00: «${shown}»`,
  );
  assert.match(shown, /обед/iu, `в поле пропало слово «обед»: «${shown}»`);
});

test("без времени приложение спрашивает «Во сколько напомнить?»", () => {
  const draft = parseEditor("напомни в обед поесть", { selectedDates: [] }, NOW, {
    dates: false,
  });
  assert.ok(
    (draft.issues || []).some((e) => /Во сколько/u.test(e)),
    `нет вопроса о времени: ${JSON.stringify(draft.issues)}`,
  );
  // И текст при этом цел: «обед поесть», а не пустая строка.
  assert.ok(draft.text, "текст напоминания потерялся");
});

test("«полдень» и «полночь» время по-прежнему задают", () => {
  // Их поведение не меняется: это однозначные названия времени.
  assert.deepEqual(savedTimes("напомни в полдень поесть"), ["12:00"]);
  assert.deepEqual(savedTimes("напомни в полночь встретить"), ["00:00"]);
  assert.equal(parseReminder("напомни в полдень поесть", NOW).when.getHours(), 12);
});

test("названное время рядом с «обедом» работает как обычно", () => {
  // «Обед» — слово, и оно не мешает явному часу.
  assert.deepEqual(savedTimes("в 13:00 обед"), ["13:00"]);
  const { shown } = editor("в 13:00 обед");
  assert.match(shown, /13:00/u);
  assert.match(shown, /обед/iu);
});
