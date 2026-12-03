// Тесты отсчёта: «через два с половиной часа», «через 60 минут».
//
// Повод — слова владельца (03.12.2026): «напоминалка не понимает через
// полтора часа и через два, три, четыре и т.д. с половиной часа», затем
// «через 60 минут тоже не понимает».
//
// Что было не так. Оборот «через <сколько> <чего>» знал только целые числа и
// «полтора»; двузначный предел (\d{1,2}) не пускал «через 100 минут», а в
// словаре чисел не было «шестьдесят», «семьдесят», «сто». Отсчёт не находился,
// и слово «часа» внутри него разбиралось как время суток: «через два с
// половиной часа» ставило напоминание на завтра 13:00, а «через два с
// половиной» оставалось в тексте напоминания.
//
// Здесь проверяются все три пути сразу: разбор фразы (when), сохранение
// (times) и текст для поля ввода (toDigits). Оборот понимается один раз —
// в domain/relative-time.js — и все три пути обязаны давать одно и то же.
import test from "node:test";
import assert from "node:assert/strict";

import { parseEditor, editorPhrase } from "../src/domain/home-editor.js";
import { parseReminder } from "../src/lib/timeParser.js";
import { toDigits } from "../src/domain/phrase-digits.js";
import { findRelative, relativeDate } from "../src/domain/relative-time.js";

const NOW = new Date("2026-12-03T14:16:00");

/** Ожидаемый момент: столько минут от NOW. */
function expected(minutes) {
  return new Date(NOW.getTime() + Math.round(minutes * 60000));
}

/** Разбор фразы: когда сработает. */
function whenOf(phrase) {
  const r = parseReminder(phrase, NOW);
  return r.when;
}

/** Полный путь сохранения: время, которое встанет в напоминание. */
function savedAt(phrase) {
  const d = parseEditor(phrase, { selectedDates: [] }, NOW);
  return d.schedule?.at ? new Date(d.schedule.at) : null;
}

/** Текст, который человек видит в поле ввода. */
function shown(phrase) {
  const d = parseEditor(phrase, { selectedDates: [] }, NOW);
  return toDigits(phrase, d, NOW);
}

const halfHours = [
  // [что сказано, сколько минут ждём]
  ["через полтора часа позвонить", 90],
  ["через час с половиной позвонить", 90],
  ["через два с половиной часа позвонить", 150],
  ["через три с половиной часа позвонить", 210],
  ["через четыре с половиной часа позвонить", 270],
  ["через пять с половиной часов позвонить", 330],
  ["через десять с половиной часов позвонить", 630],
];

for (const [phrase, minutes] of halfHours) {
  test(`отсчёт с половиной: «${phrase}»`, () => {
    assert.equal(
      whenOf(phrase)?.getTime(),
      expected(minutes).getTime(),
      "разбор фразы",
    );
    assert.equal(
      savedAt(phrase)?.getTime(),
      expected(minutes).getTime(),
      "сохранение",
    );
  });
}

test("«через два с половиной часа» не превращается во время суток", () => {
  // Раньше здесь было завтра 13:00: слово «часа» принималось за час дня.
  const at = savedAt("напомни через два с половиной часа выключить духовку");
  assert.equal(at.getTime(), expected(150).getTime());
  assert.notEqual(at.getDate(), NOW.getDate() + 1);
});

test("слова отсчёта не остаются в тексте напоминания", () => {
  const d = parseEditor(
    "напомни через два с половиной часа выключить духовку",
    { selectedDates: [] },
    NOW,
  );
  assert.equal(d.text, "Выключить духовку");
});

test("«через два с половиной часа» показывается цифрами", () => {
  assert.equal(shown("через два с половиной часа позвонить"), "через 2 ч 30 мин позвонить");
  assert.equal(shown("через час с половиной позвонить"), "через 1 ч 30 мин позвонить");
  assert.equal(shown("через полтора часа позвонить"), "через 1 ч 30 мин позвонить");
});

test("полчаса по-прежнему читается как 30 минут", () => {
  assert.equal(savedAt("через полчаса позвонить").getTime(), expected(30).getTime());
  assert.equal(shown("через полчаса позвонить"), "через 30 мин позвонить");
});

// ——— «через 60 минут» ———

const minutesCounts = [
  [10, 10],
  [30, 30],
  [45, 45],
  [59, 59],
  [60, 60],
  [61, 61],
  [70, 70],
  [90, 90],
  [99, 99],
  [100, 100],
  [120, 120],
  [180, 180],
];

for (const [n, minutes] of minutesCounts) {
  test(`отсчёт «через ${n} минут»`, () => {
    const phrase = `через ${n} минут позвонить`;
    assert.equal(whenOf(phrase)?.getTime(), expected(minutes).getTime(), "разбор фразы");
    assert.equal(savedAt(phrase)?.getTime(), expected(minutes).getTime(), "сохранение");
  });
}

test("словами: «через шестьдесят минут» и «через сто двадцать минут»", () => {
  assert.equal(
    savedAt("через шестьдесят минут позвонить").getTime(),
    expected(60).getTime(),
  );
  assert.equal(
    savedAt("через сто двадцать минут позвонить").getTime(),
    expected(120).getTime(),
  );
  assert.equal(
    savedAt("через девяносто минут позвонить").getTime(),
    expected(90).getTime(),
  );
});

test("два знака в числе минут больше не предел", () => {
  // Раньше шаблон брал \d{1,2}: «через 100 минут» не разбиралось вовсе.
  const at = savedAt("через 100 минут позвонить");
  assert.equal(at.getTime(), expected(100).getTime());
  assert.ok(at.getTime() > NOW.getTime());
});

test("«через 60 минут» не путается с часом дня", () => {
  const phrase = "через 60 минут позвонить";
  assert.equal(savedAt(phrase).getTime(), expected(60).getTime());
  assert.equal(shown(phrase), "через 60 мин позвонить");
});

// ——— Дни, недели, дроби ———

test("дробные дни и недели считаются, а не округляются", () => {
  assert.equal(
    savedAt("через два с половиной дня позвонить").getTime(),
    expected(2.5 * 1440).getTime(),
  );
  assert.equal(
    savedAt("через полтора дня позвонить").getTime(),
    expected(1.5 * 1440).getTime(),
  );
  assert.equal(
    savedAt("через полторы недели позвонить").getTime(),
    expected(10.5 * 1440).getTime(),
  );
});

test("«через 1,5 часа» — это полтора часа", () => {
  assert.equal(savedAt("через 1,5 часа позвонить").getTime(), expected(90).getTime());
  assert.equal(savedAt("через 2,5 часа позвонить").getTime(), expected(150).getTime());
});

test("«через 2 ч 30 мин» разбирается обратно — так поле и пишет", () => {
  const phrase = "через 2 ч 30 мин позвонить";
  assert.equal(savedAt(phrase).getTime(), expected(150).getTime());
  assert.equal(shown(phrase), "через 2 ч 30 мин позвонить");
});

// ——— Общий модуль разбора ———

test("findRelative называет единицу и длину оборота", () => {
  const rel = findRelative("напомни через два с половиной часа выключить");
  assert.equal(rel.amount, 2.5);
  assert.equal(rel.unit, "h");
  assert.equal(rel.index, 8);
  assert.equal(rel.length, 26);
  assert.equal(relativeDate(rel, NOW).getTime(), expected(150).getTime());
});

test("findRelative не находит отсчёта там, где его нет", () => {
  assert.equal(findRelative("через дорогу перейти"), null);
  assert.equal(findRelative("полить цветы"), null);
  assert.equal(findRelative(""), null);
});

test("в поле ввода отсчёт показывается часами и минутами", () => {
  assert.equal(editorPhrase({ phrase: "через два с половиной часа позвонить" }, NOW),
    "через 2 ч 30 мин позвонить");
});

// ——— Единица перед числом: «через час сорок» ———

test("«через час сорок» — это 1 ч 40 мин, а не «через час»", () => {
  // ДЕФЕКТ из базы телефона: там лежало напоминание с текстом «Сорок
  // посмотреть в окно» — оборот «через час сорок» разбирался как «через час»
  // (60 минут), а «сорок» оставалось в тексте напоминания.
  assert.equal(
    savedAt("через час сорок посмотреть в окно").getTime(),
    expected(100).getTime(),
  );
  assert.equal(
    parseEditor("через час сорок посмотреть в окно", { selectedDates: [] }, NOW).text,
    "Посмотреть в окно",
  );
});

test("«через час двадцать минут» — это 1 ч 20 мин, слово «минут» не остаётся", () => {
  assert.equal(
    savedAt("через час двадцать минут поесть").getTime(),
    expected(80).getTime(),
  );
  assert.equal(
    parseEditor("через час двадцать минут поесть", { selectedDates: [] }, NOW).text,
    "Поесть",
  );
});

test("«через час пятнадцать минут» — это 1 ч 15 мин", () => {
  assert.equal(
    savedAt("через час пятнадцать минут позвонить").getTime(),
    expected(75).getTime(),
  );
});

test("единица перед числом работает только для часа и минуты", () => {
  // «через день двадцать» — не оборот: число после дня не приписываем к нему,
  // иначе «через день двадцать» читалось бы как двадцать дней.
  const rel = findRelative("через день двадцать");
  assert.equal(rel.unit, "d");
  assert.equal(rel.amount, 1);
  assert.equal(rel.compound, null);
});

// ——— «через час и N минут» — союз «и» ———

test("«через час и десять минут» — союз «и» не мешает", () => {
  // Слова владельца (03.12.2026): «проверь ещё: через час и десять минут,
  // двадцать минут и т.д. Короче все что через час минутами». Без союза
  // оборот разбирался, с союзом — нет: «и» разрывало совпадение, и в
  // напоминание уходило «через час» (60 минут).
  assert.equal(
    savedAt("через час и десять минут позвонить").getTime(),
    expected(70).getTime(),
  );
  assert.equal(
    parseEditor("через час и десять минут позвонить", { selectedDates: [] }, NOW).text,
    "Позвонить",
  );
});

test("«час и N минут» — все минуты от 1 до 59", () => {
  const minutes = [
    "одну", "две", "три", "четыре", "пять", "шесть", "семь", "восемь",
    "девять", "десять", "одиннадцать", "двенадцать", "тринадцать",
    "четырнадцать", "пятнадцать", "шестнадцать", "семнадцать",
    "восемнадцать", "девятнадцать", "двадцать", "двадцать одну",
    "двадцать две", "двадцать пять", "тридцать", "тридцать три",
    "сорок", "сорок пять", "пятьдесят", "пятьдесят пять", "пятьдесят девять",
  ];
  const values = [
    1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20,
    21, 22, 25, 30, 33, 40, 45, 50, 55, 59,
  ];
  for (let i = 0; i < minutes.length; i++) {
    const phrase = `через час и ${minutes[i]} минут позвонить`;
    assert.equal(
      whenOf(phrase)?.getTime(),
      expected(60 + values[i]).getTime(),
      phrase,
    );
  }
});

test("«час и N минут» — то же без союза и с цифрами", () => {
  assert.equal(savedAt("через час десять минут позвонить").getTime(), expected(70).getTime());
  assert.equal(savedAt("через час и 10 минут позвонить").getTime(), expected(70).getTime());
  assert.equal(savedAt("через час 10 минут позвонить").getTime(), expected(70).getTime());
  assert.equal(savedAt("через час и двадцать минут позвонить").getTime(), expected(80).getTime());
});

test("«через час и десять» — минуты без слова «минут»", () => {
  assert.equal(savedAt("через час и десять позвонить").getTime(), expected(70).getTime());
  assert.equal(savedAt("через час и двадцать позвонить").getTime(), expected(80).getTime());
});

test("союз «и» работает и с несколькими часами", () => {
  assert.equal(
    savedAt("через два часа и десять минут позвонить").getTime(),
    expected(130).getTime(),
  );
  assert.equal(
    savedAt("через три часа и двадцать минут позвонить").getTime(),
    expected(200).getTime(),
  );
});

test("союз «и» не ломает «с половиной»", () => {
  assert.equal(
    savedAt("через час с половиной позвонить").getTime(),
    expected(90).getTime(),
  );
  assert.equal(
    savedAt("через два с половиной часа позвонить").getTime(),
    expected(150).getTime(),
  );
});

test("в поле ввода «час и десять минут» показывается как 1 ч 10 мин", () => {
  assert.equal(
    shown("через час и десять минут позвонить"),
    "через 1 ч 10 мин позвонить",
  );
  assert.equal(
    shown("через час и двадцать минут позвонить"),
    "через 1 ч 20 мин позвонить",
  );
});

test("вставное «ещё» внутри оборота не мешает", () => {
  // «через час и ещё десять минут» — так тоже говорят.
  assert.equal(
    savedAt("через час и еще десять минут позвонить").getTime(),
    expected(70).getTime(),
  );
  assert.equal(
    savedAt("через час и ещё двадцать минут позвонить").getTime(),
    expected(80).getTime(),
  );
});

test("составное число словами: «сорок пять» не распадается", () => {
  // Список альтернатив брал «сорок» раньше, чем «сорок пять», и хвост «пять»
  // оставался неразобранным. Теперь составное число собирается явно.
  assert.equal(
    savedAt("через два часа и сорок пять минут позвонить").getTime(),
    expected(165).getTime(),
  );
  assert.equal(
    savedAt("через час и пятьдесят пять минут позвонить").getTime(),
    expected(115).getTime(),
  );
  assert.equal(
    savedAt("через три часа и двадцать пять минут позвонить").getTime(),
    expected(205).getTime(),
  );
});

test("минуты без слова «минут» после «и» понимаются", () => {
  assert.equal(savedAt("через два часа и десять позвонить").getTime(), expected(130).getTime());
  assert.equal(savedAt("через два часа и тридцать позвонить").getTime(), expected(150).getTime());
  assert.equal(savedAt("через час, десять минут позвонить").getTime(), expected(70).getTime());
});
