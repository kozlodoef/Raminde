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
  //
  // Границы эффекта ищем по самому вызову, а не по окну фиксированной длины:
  // раньше здесь стояло «не дальше 2200 символов от начала useEffect», и
  // подписка на готовность модели перед прогревом этот предел переросла —
  // при том что сам код оставался верным.
  const at = app.indexOf("warmUpRecognition()");
  assert.ok(at > 0, "прогрев не подключён к запуску приложения");
  const effectStart = app.lastIndexOf("useEffect(", at);
  assert.ok(effectStart > 0, "прогрев стоит вне useEffect");
  const effectEnd = app.indexOf("}, []);", at);
  assert.ok(effectEnd > at, "эффект запуска не закрывается «}, []);»");
  assert.match(
    app.slice(effectStart, effectEnd),
    /if \(!isNative\(\)\) return;/,
    "эффект запуска не проверяет нативную среду",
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
    plugin.indexOf("private void ensureModelLoading()"),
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
  // В эффекте запуска обязательна проверка нативной среды и вызов прогрева.
  // Ищем границы эффекта, а не окно фиксированной длины: раньше здесь стояли
  // 2000 символов, и любое новое пояснение в коде ломало проверку — при том
  // что сам код оставался верным. Считаем эффект от ближайшего useEffect( до
  // закрывающей "}, []);" после вызова.
  const at = app.indexOf("warmUpRecognition()");
  assert.ok(at > 0, "вызов прогрева не найден");
  const effectStart = app.lastIndexOf("useEffect(", at);
  const effectEnd = app.indexOf("}, []);", at);
  assert.ok(effectStart > 0, "вызов прогрева стоит вне useEffect");
  assert.ok(effectEnd > at, "не найден конец эффекта прогрева");
  const effect = app.slice(effectStart, effectEnd);
  assert.match(
    effect,
    /if \(!isNative\(\)\) return;/,
    "App.jsx не проверяет нативную среду перед прогревом",
  );
});

test("ошибка прогрева не показывается человеку", () => {
  // Сбой прогрева — не повод пугать: настоящая ошибка проявится при записи.
  // Важно и то, что отказ уходит в false, а не в исключение: иначе полоска
  // загрузки осталась бы висеть.
  assert.match(
    app,
    /warmUpRecognition\(\)\.catch\(\(\) => false\)/,
    "ошибка прогрева не перехвачена",
  );
  // Сам прогрев тоже не должен ронять интерфейс: ошибку гасит vosk.js.
  assert.match(
    vosk,
    /return prepareVosk\(\)\.catch\(\(\) => \{/,
    "прогрев в vosk.js не перехватывает ошибку",
  );
});

test("повторный прогрев не грузит модель второй раз", () => {
  // prepareVosk() кэширует промис: второй вызов получает тот же результат.
  assert.match(
    vosk,
    /export function warmUpRecognition\(\) \{\s*\r?\n\s*return prepareVosk\(\)/,
    "прогрев не использует кэш prepareVosk()",
  );
  // Обёртка над прогревом обязана прокинуть кэш наружу, а не запускать вторую
  // загрузку: иначе warming через speech.js и vosk.js разошлись бы.
  assert.match(
    speech,
    /await warm\(\);/,
    "прогрев в speech.js больше не вызывает прогрев из vosk.js",
  );
  assert.match(vosk, /let prepared = null;/, "кэш готовности пропал");
});

test("кнопка не обещает «Готово», пока микрофон не открыт", () => {
  // Пока идёт открытие микрофона, на кнопке честный текст.
  //
  // Раньше здесь стояло «Готовлю распознавание...»: тогда микрофон открывался
  // только после построения модели (~10 с). Теперь запись начинается сразу,
  // ждать приходится лишь открытие микрофона (~0,5 с), и надпись говорит
  // ровно то, что происходит.
  assert.match(app, /const startingVoice = voice === "starting";/);
  assert.match(app, /"Открываю микрофон\.\.\."/);
  // Обещание «Готово» до открытия микрофона — исходный дефект: человек
  // говорил в выключенный микрофон.
  assert.ok(
    !/"Готовлю распознавание/.test(app),
    "кнопка снова обещает подготовку распознавания",
  );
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
    "ветка «Открываю микрофон» перебивается «Готово»",
  );
});

test("запись не ждёт построения модели", () => {
  // Главная правка: startVosk больше не делает await prepareVosk().
  // Ждать модель значило держать микрофон закрытым все 10 секунд холодного
  // старта, а сказанное в это время терять.
  const startFn = vosk.slice(vosk.indexOf("export async function startVosk"));
  const head = startFn.slice(0, 900);
  assert.ok(
    !/await prepareVosk\(\)/.test(head),
    "startVosk снова ждёт построения модели перед открытием микрофона",
  );
  assert.match(
    head,
    /prepareVosk\(\)\.catch\(\(\) => \{\}\)/,
    "startVosk не запускает подготовку модели в фоне",
  );

  // Нативная сторона обязана принимать запись до готовности модели: иначе
  // отказ model-not-ready вернёт то же ожидание.
  assert.ok(
    !/call\.reject\("model-not-ready"\)/.test(plugin),
    "start() снова отказывается записывать до готовности модели",
  );
  // И обязана дождаться модели в потоке распознавания, а не выбрасывать куски.
  assert.match(
    plugin,
    /private OfflineRecognizer awaitRecognizer\(\)/,
    "нет ожидания модели в потоке распознавания",
  );
  assert.match(
    plugin,
    /OfflineRecognizer engine = awaitRecognizer\(\);/,
    "распознавание не дожидается модели",
  );
});

test("человек видит, почему расшифровки пока нет", () => {
  // Микрофон пишет сразу, текст появляется через несколько секунд. Без
  // признака «идёт загрузка» человек решит, что приложение его не слышит.
  //
  // Раньше здесь была строка «Слушаю. Расшифровка появится через несколько
  // секунд»; владелец убрал её 29.11.2026 («никаких дополнительных уведомлений
  // быть не должно»). Признак переехал в полоску под полем — проверяем её.
  // Прежняя проверка искала этот текст в App.jsx и находила его в
  // комментарии о том, что строки больше нет: тест проходил, ничего не
  // проверяя.
  assert.match(
    app,
    /className="model-load-bar"/,
    "нет полоски загрузки модели на главной",
  );
  assert.match(
    vosk,
    /export function onModelReady/,
    "нет сигнала о готовности модели для интерфейса",
  );
  assert.match(
    plugin,
    /notifyListeners\("modelReady"/,
    "нативная сторона не сообщает о готовности модели",
  );
});

test("отменённая запись не возвращает текст в следующую", () => {
  // Кусок звука попадает в очередь раньше, чем человек нажимает «Готово».
  // Задача дождётся модели и без проверки дописала бы текст прошлой попытки
  // в новую запись.
  assert.match(
    plugin,
    /if \(session != sessionId\.get\(\)\) return;/,
    "нет проверки номера сессии при дописывании текста",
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