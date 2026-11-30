// Текст, который остаётся в поле после «Готово».
//
// Дефект, который здесь закреплён (жалоба владельца 30.11.2026): на холодном
// старте модель распознавания строится около десяти секунд. Человек нажимает
// «Начать», говорит фразу, сразу нажимает «Готово» — текст в поле ещё не
// появился. Приложение сохраняло напоминание правильно, но показываемое брало
// из состояния на момент нажатия (там пусто), очищало поле, и пришедшая
// расшифровка мелькала на доли секунды и исчезала.
//
// Две части проверки:
//  1. функция показа (src/lib/saved-text.js) — на данных, без DOM;
//  2. подключение в App.jsx — по исходнику, как соседние тесты разметки:
//     рендер в node без DOM не проверить.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { shownAfterSave } from "../src/lib/saved-text.js";
import { parseEditor } from "../src/domain/home-editor.js";

const read = (p) => readFile(new URL("../src/" + p, import.meta.url), "utf8");
const [app] = await Promise.all([read("App.jsx")]);

const now = new Date(2026, 10, 30, 11, 0);
const empty = () => ({
  id: "draft",
  color: "#19815d",
  text: "",
  phrase: "",
  dates: [],
  times: [],
  selectedDates: [],
});

// --- 1. Функция показа ---

test("«Готово» раньше текста: показывается распознанное, а не пустота", () => {
  // Момент нажатия: поле пустое, диктовка ведёт поле (typed = true).
  assert.equal(shownAfterSave({ typed: true, live: "", draft: empty() }), "");
  // Через несколько секунд модель построилась, текст пришёл в live.
  // Сохранение должно взять именно его.
  const late = "напомни 30.11 в 11:00 полить цветы";
  assert.equal(shownAfterSave({ typed: true, live: late, draft: empty() }), late);
});

test("набранный человеком текст показывается как есть", () => {
  const draft = parseEditor("Позвонить маме в 21:00", empty(), now);
  assert.equal(
    shownAfterSave({ typed: true, live: "Позвонить маме в 21:00", draft }),
    "Позвонить маме в 21:00",
  );
});

test("без диктовки показывается фраза из черновика", () => {
  // Так выглядит правка сохранённого напоминания: поле ведёт черновик.
  const draft = parseEditor("Позвонить маме в 21:00", empty(), now);
  const shown = shownAfterSave({ typed: false, live: "", draft });
  assert.match(shown, /21:00/u);
  assert.match(shown, /Позвонить маме/iu);
});

test("пустой live не стирает показанное из черновика", () => {
  // Речь не распознана, но текст в черновике уже был (правка сохранённого).
  // Пустое поле выглядело бы так, будто напоминание потеряло текст.
  const draft = parseEditor("Позвонить маме в 21:00", empty(), now);
  const shown = shownAfterSave({ typed: true, live: "", draft });
  assert.match(shown, /Позвонить маме/iu);
});

test("показ обрезает пробелы по краям", () => {
  assert.equal(
    shownAfterSave({ typed: true, live: "  полить цветы  ", draft: empty() }),
    "полить цветы",
  );
});

// --- 2. Подключение в App.jsx ---

test("сохранение берёт показ после распознавания, а не из замыкания", () => {
  // Исходный дефект: `typed ? live : editorPhrase(current)` — значения
  // замыкания на момент нажатия, то есть пустое поле на холодном старте.
  assert.ok(
    !/\(typed \? live : editorPhrase\(current\)\)/u.test(app),
    "сохранение снова берёт показ из замыкания обработчика",
  );
  assert.match(
    app,
    /const shown = shownAfterSave\(\{\s*\n\s*typed: typedRef\.current,\s*\n\s*live: liveRef\.current,/u,
    "сохранение не использует «живые» значения поля",
  );
});

test("«живые» копии поля обновляются в тех же местах, что и состояние", () => {
  // Если копия отстанет, показ снова возьмёт устаревшее значение.
  assert.match(
    app,
    /const showLive = \(text\) => \{\s*\n\s*liveRef\.current = text;\s*\n\s*setLive\(text\);/u,
    "нет записи в живую копию текста поля",
  );
  assert.match(
    app,
    /const showTyped = \(on\) => \{\s*\n\s*typedRef\.current = on;\s*\n\s*setTyped\(on\);/u,
    "нет записи в живую копию признака «поле ведёт человек»",
  );
  // Прямых вызовов состояния вне этих функций быть не должно: они обошли бы
  // копию. Внутри определения — ровно по одному.
  const directLive = (app.match(/(?<!show)setLive\(/gu) || []).length;
  const directTyped = (app.match(/(?<!show)setTyped\(/gu) || []).length;
  assert.equal(directLive, 1, "setLive вызывается в обход живой копии");
  assert.equal(directTyped, 1, "setTyped вызывается в обход живой копии");
});
