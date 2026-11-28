// Прогрев распознавания при запуске.
//
// Дефект, который здесь закреплён: на холодном старте модель (~70 МБ) грузилась
// внутри первого нажатия «Начать» и на слабом телефоне занимала около 10 секунд.
// Всё это время кнопка уже показывала «Готово», а микрофон ещё не был открыт —
// сказанное пропадало, и напоминание создавалось только со второй попытки.
//
// Лечение: загрузка начинается сразу после запуска приложения, при этом
// микрофон не включается и разрешение не запрашивается. Рендер в node без DOM
// не проверить, поэтому тест смотрит исходники — так же, как соседние тесты
// разметки (bubbles.test.mjs, section-style.test.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (p) => readFile(new URL("../src/" + p, import.meta.url), "utf8");
const [app, speech, vosk, plugin] = await Promise.all([
  read("App.jsx"),
  read("lib/speech.js"),
  read("lib/vosk.js"),
  readFile(
    new URL(
      "../android/app/src/main/java/ru/voicereminder/app/reminders/VoskRecognitionPlugin.java",
      import.meta.url,
    ),
    "utf8",
  ),
]);

test("прогрев запускается при старте приложения", () => {
  // Вызов должен стоять в useEffect без зависимостей — то есть один раз
  // после первого показа экрана, до действий человека.
  assert.match(
    app,
    /useEffect\(\(\) => \{[\s\S]{0,900}?warmUpRecognition\(\)[\s\S]{0,200}?\}, \[\]\);/,
    "прогрев не подключён к запуску приложения",
  );
});

test("прогрев не включает микрофон и не просит разрешение", () => {
  // Прогрев — это только чтение модели из APK. Разрешение спрашивается
  // отдельно, в start(), то есть по нажатию «Начать».
  //
  // Ловим возврат запроса разрешения в загрузку модели: тогда системное окно
  // всплывало бы само при каждом запуске приложения.
  const prepareBody = plugin.slice(
    plugin.indexOf("public void prepare(PluginCall call)") - 400,
    plugin.indexOf("private void loadModel(PluginCall call)"),
  );
  assert.ok(prepareBody.length > 0, "метод prepare не найден");
  assert.ok(
    !/requestPermissionForAlias/.test(prepareBody),
    "prepare снова запрашивает разрешение на микрофон",
  );
  // В start() оно как раз обязано быть — иначе запись не начнётся.
  const startAt = plugin.indexOf("public void start(PluginCall call)");
  const startBody = plugin.slice(startAt, startAt + 600);
  assert.match(
    startBody,
    /requestPermissionForAlias\("microphone"/,
    "start() больше не запрашивает разрешение на микрофон",
  );
});

test("прогрев не запускается в браузере", () => {
  assert.match(
    speech,
    /export async function warmUpRecognition\(\) \{[\s\S]{0,120}if \(!isNative\(\)\) return false;/,
    "прогрев не отсекает браузер",
  );
  assert.match(
    app,
    /if \(!isNative\(\)\) return;\s*\r?\n\s*warmUpRecognition/,
    "App.jsx не проверяет нативную среду перед прогревом",
  );
});

test("ошибка прогрева не показывается человеку", () => {
  // Сбой прогрева — не повод пугать: настоящая ошибка проявится при записи.
  assert.match(
    app,
    /warmUpRecognition\(\)\.catch\(\(\) => \{\}\)/,
    "ошибка прогрева не перехвачена",
  );
});

test("повторный прогрев не грузит модель второй раз", () => {
  // prepareVosk() кэширует промис: второй вызов получает тот же результат.
  assert.match(
    vosk,
    /export function warmUpRecognition\(\) \{\s*\r?\n\s*return prepareVosk\(\)/,
    "прогрев не использует кэш prepareVosk()",
  );
  assert.match(vosk, /let prepared = null;/, "кэш готовности пропал");
});

test("кнопка не обещает «Готово», пока микрофон не открыт", () => {
  // Пока идёт подготовка распознавания, на кнопке честный текст.
  assert.match(app, /const startingVoice = voice === "starting";/);
  assert.match(app, /"Готовлю распознавание\.\.\."/);
  // И проверка этого состояния стоит раньше общего «Готово», иначе она
  // недостижима: ветка «Готово» перебила бы её.
  const at = app.indexOf("focus-record ");
  assert.ok(at > 0, "кнопка записи не найдена");
  const button = app.slice(at, app.indexOf("</button>", at));
  const starting = button.indexOf("startingVoice");
  const done = button.indexOf('"Готово"');
  assert.ok(starting > 0 && done > 0, "ветки кнопки не найдены");
  assert.ok(
    starting < done,
    "ветка «Готовлю распознавание» перебивается «Готово»",
  );
});

test("нажатие во время подготовки не отменяет попытку", () => {
  // «Готово» во время подготовки должно завершать запись, а не сбрасывать
  // её: иначе первая попытка снова уходила бы в пустоту.
  assert.match(
    app,
    /onClick=\{composing \? save : listen\}/,
    "кнопка снова умеет отменять подготовку",
  );
  assert.ok(
    !/startingVoice \? cancelRecording/.test(app),
    "нажатие во время подготовки отменяет запись",
  );
});

test("ожидание результата покрывает холодную загрузку модели", async () => {
  // Раньше 12 с: при нажатии «Готово» сразу после «Начать» ожидание включало
  // догрузку модели и обрывалось сообщением об ошибке.
  const finish = await read("lib/finish-dictation.js");
  // Ищем значение в подписи функции, а не в комментарии: в комментарии
  // стоит «20 с», и он сбивает простой шаблон.
  const m = finish.match(/timeoutMs = (\d+) \}/);
  assert.ok(m, "таймаут ожидания не найден");
  assert.ok(
    Number(m[1]) >= 20000,
    "таймаут ожидания меньше холодной загрузки модели: " + m[1],
  );
});