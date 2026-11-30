// Регрессии к рукописному вводу: поле не подменяется, предупреждение не
// мигает, повторяющееся правило остаётся повторяющимся.
//
// Что здесь закреплено (три жалобы человека, проверенные на реальном коде):
//  1. Пока человек печатает, поле переписывалось цифрами: «завтра» → «30.11»,
//     «в семь» → «07:00». На фразу «напомни завтра в семь утра полить цветы»
//     поле подменялось 26 раз из 39 нажатий — курсор прыгал, ввод выглядел
//     сломанным. Понятое время и дата теперь идут строкой под полем.
//  2. «Проверьте время/дату!» вспыхивало посреди набора («напомни в 1» —
//     ещё набор «18:00») и при правке уже сохранённого напоминания, которое
//     «Готово» сохраняет без возражений.
//  3. «Каждый понедельник в 9 утра» показывалось как «каждый 30.11 в 09:00»:
//     подпись обещала разовое напоминание, и подменённый текст, уходя назад
//     в разбор, действительно превращал правило в разовое.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { parseEditor, editorPhrase, reviveDraft } from "../src/domain/home-editor.js";
import {
  pastNotice,
  understoodNote,
  endsWithPartialClock,
} from "../src/domain/draft-model.js";
import { toDigits } from "../src/domain/phrase-digits.js";
import { parseGroup } from "../src/domain/groups.js";
import { PAST_TIME_MESSAGE } from "../src/domain/calendar.js";

// 29 ноября 2026, 14:20 — «сейчас» для всех проверок.
const NOW = new Date(2026, 10, 29, 14, 20, 0);
const fresh = () => ({ selectedDates: [] });

// --- 1. Поле ввода не подменяется во время набора ---

test("набор: поле остаётся ровно тем, что человек набрал", () => {
  // Проверяем сам механизм, на который опирается App.jsx: пока человек
  // печатает, значение поля — это набранная строка, а не её «оцифровка».
  const typed = "напомни завтра в семь утра полить цветы";
  const draft = parseEditor(typed, fresh(), NOW, { dates: true });
  // Понятое вынесено отдельно и НЕ является значением поля.
  assert.match(understoodNote(draft, NOW), /Понял: 30 ноября в 07:00/);
  assert.notEqual(understoodNote(draft, NOW), typed);
});

test("набор: подменённый текст больше не портит повторяющееся правило", () => {
  // Это была настоящая поломка: показанный «каждый 30.11» уходил назад в
  // разбор и превращал еженедельное правило в разовое. Теперь toDigits
  // оставляет день недели словом, и повтор не теряется.
  const typed = "каждый понедельник в 9 утра планёрка";
  const shown = toDigits(typed, parseGroup(typed, [], NOW, { dates: true }), NOW);
  assert.ok(/понедельник/u.test(shown), `день недели потерян: ${shown}`);
  assert.ok(!/30\.11|\d{2}\.\d{2}/u.test(shown), `подставлена дата: ${shown}`);

  // Тот же смысл на правке сохранённого правила: описание не меняет вид.
  const weekly = {
    id: "r",
    text: "Планёрка",
    phrase: typed,
    dates: [],
    times: ["09:00"],
    schedule: {
      kind: "calendar",
      frequency: "weekly",
      weekdays: [1],
      times: ["09:00"],
      timezoneMode: "deviceLocal",
    },
  };
  const again = parseEditor(editorPhrase(weekly, NOW), weekly, NOW, { dates: true });
  assert.equal(again.schedule.kind, "calendar", "правило осталось повторяющимся");
  assert.equal(again.schedule.frequency, "weekly");
  assert.deepEqual(again.schedule.weekdays, [1]);
});

test("набор: «каждый день» остаётся ежедневным и без даты", () => {
  const shown = toDigits("каждый день в 9 утра зарядка", {}, NOW);
  assert.ok(!/\d{2}\.\d{2}/u.test(shown), `подставлена дата: ${shown}`);
  assert.match(shown, /каждый день/u);
});

test("набор: обычная дата по-прежнему показывается цифрами", () => {
  // Исправление не должно отменить прежнюю пользу: у разового напоминания
  // дата и время видны цифрами — так ошибку распознавания заметнее.
  assert.equal(
    toDigits("напомни завтра в семь утра полить цветы", {}, NOW),
    "напомни 30.11 в 07:00 полить цветы",
  );
});

// --- 2. Предупреждение не мигает и не пугает зря ---

test("набор: незаконченное время не даёт предупреждения", () => {
  assert.equal(endsWithPartialClock({ phrase: "напомни в 1" }), true);
  assert.equal(endsWithPartialClock({ phrase: "напомни в 18" }), true);
  assert.equal(endsWithPartialClock({ phrase: "напомни в 18:" }), true);
  assert.equal(endsWithPartialClock({ phrase: "напомни в 18:0" }), true);
  // Дописанное время — уже не набор.
  assert.equal(endsWithPartialClock({ phrase: "напомни в 18:00" }), false);
  assert.equal(endsWithPartialClock({ phrase: "выйти в 13 часов" }), false);
  assert.equal(endsWithPartialClock({ phrase: "позвонить маме" }), false);
});

test("набор: предупреждение не вспыхивает на полпути к «18:00»", () => {
  // Раньше на шагах «напомни в 1» и «напомни в 2» появлялось «Проверьте
  // время/дату!»: разбор видел 01:00/02:00, а это уже прошло.
  let draft = fresh();
  for (const typed of ["напомни в 1", "напомни в 18", "напомни в 18:", "напомни в 18:0"]) {
    draft = parseEditor(typed, draft, NOW, { dates: true });
    assert.equal(pastNotice(draft, NOW), "", `предупреждение на шаге «${typed}»`);
  }
  const done = parseEditor("напомни в 18:00 позвонить", draft, NOW, { dates: true });
  assert.equal(pastNotice(done, NOW), "");
});

// --- 5. Во время набора предупреждений нет вообще ---
//
// Требование владельца (29.11.2026): предупреждение появляется ТОЛЬКО по
// нажатию «Готово», и при голосовом вводе, и при ручном. Пока человек
// печатает или диктует, приложение молчит: фраза ещё не закончена.
//
// Прежнее поведение от 26.11 (предупреждение «видно сразу при вводе»)
// отменено прямым указанием владельца.

test("набор посимвольно не показывает предупреждений ни на одном шаге", () => {
  // Фразы подобраны так, чтобы раньше предупреждение вспыхивало: время
  // словами и цифрами, прошедшее сегодня, и незаконченный набор.
  const phrases = [
    "в девять утра тридцать минут съесть котлету",
    "в 9 утра 30 минут поесть шаурмы",
    "выйти в 13 часов",
    "позвонить в 10 утра",
    "напомни в 18:00 позвонить",
    "напомни сегодня в 10 утра позвонить",
  ];
  for (const phrase of phrases) {
    let draft = fresh();
    for (let i = 1; i <= phrase.length; i++) {
      const typed = phrase.slice(0, i);
      draft = parseEditor(typed, draft, NOW, { dates: true });
      // Обработчик набора (typePhrase) больше не зовёт pastNotice вовсе,
      // поэтому проверяем то, что он делает: сообщение очищается.
      assert.equal(
        draft.issues.filter((e) => e === PAST_TIME_MESSAGE).length,
        0,
        `разбор не должен класть предупреждение в issues на шаге «${typed}»`,
      );
    }
  }
});

test("typePhrase не показывает предупреждение во время набора", () => {
  // Проверяем сам обработчик в App.jsx: именно он раньше вызывал pastNotice
  // через 140 мс после каждого нажатия. Если вызов вернётся, предупреждение
  // снова начнёт мигать под руками.
  return readFile(new URL("../src/App.jsx", import.meta.url), "utf8").then(
    (app) => {
      const start = app.indexOf("function typePhrase");
      assert.ok(start > 0, "typePhrase не найден");
      const body = app.slice(start, app.indexOf("\n  }", start));
      assert.ok(
        !/setMessage\s*\(\s*pastNotice/u.test(body),
        "typePhrase снова показывает предупреждение при наборе",
      );
      assert.match(
        body,
        /setMessage\(""\)/u,
        "набор должен очищать прежнее сообщение, а не выставлять новое",
      );
    },
  );
});

test("голосовой ввод не показывает предупреждений во время диктовки", () => {
  // Диктовка ведёт поле через applyTranscript/onInterim в runListen. Ни один
  // из этих обработчиков не должен выставлять сообщение о прошлом времени:
  // проверка ждёт «Готово».
  return readFile(new URL("../src/App.jsx", import.meta.url), "utf8").then(
    (app) => {
      const start = app.indexOf("async function runListen");
      assert.ok(start > 0, "runListen не найден");
      const body = app.slice(start, app.indexOf("\n  // Never auto-start", start));
      assert.ok(
        !/pastNotice/u.test(body),
        "во время диктовки не должно быть проверки прошлого времени",
      );
    },
  );
});

test("«Готово» по-прежнему предупреждает о прошедшем времени", () => {
  // Требование касается только набора: сама проверка при сохранении остаётся
  // и говорит тем же текстом — и для голоса, и для рук.
  const d = parseEditor("напомни сегодня в 10 утра позвонить", fresh(), NOW, {
    dates: true,
  });
  assert.equal(pastNotice(d, NOW), PAST_TIME_MESSAGE);
});

test("правка сохранённого напоминания не встречает ошибкой", () => {
  const rule = {
    id: "r1",
    text: "Позвонить маме",
    phrase: "28.11 в 10:00 позвонить маме",
    dates: ["2026-11-28"],
    times: ["10:00"],
    schedule: {
      kind: "dates",
      dates: ["2026-11-28"],
      times: ["10:00"],
      timezoneMode: "deviceLocal",
    },
  };
  assert.equal(pastNotice(rule, NOW), PAST_TIME_MESSAGE, "для проверки: время прошло");
  assert.equal(
    pastNotice(rule, NOW, { allowPast: true }),
    "",
    "при правке предупреждения быть не должно",
  );
});

test("время без даты, которое уже прошло, — завтра, без предупреждения", () => {
  // Сейчас 14:20, сказано «в 10 утра». Дня человек не называл, поэтому
  // напоминание встаёт на ближайший день, когда время ещё впереди, — на завтра.
  // Раньше здесь появлялось «Проверьте время/дату!».
  const d = parseEditor("позвонить маме в 10 утра", fresh(), NOW, { dates: true });
  assert.equal(pastNotice(d, NOW), "");
  assert.equal(understoodNote(d, NOW), "Понял: 30 ноября в 10:00");
});

test("сказанное «сегодня» с прошедшим временем предупреждает", () => {
  // День назван прямо — переносить нельзя, это и есть ошибка ввода.
  const d = parseEditor("напомни сегодня в 10 утра позвонить", fresh(), NOW, {
    dates: true,
  });
  assert.equal(pastNotice(d, NOW), PAST_TIME_MESSAGE);
});

// --- 3. Подсказка «Понял: …» ---

test("подсказка показывает понятые дату и время", () => {
  const d = parseEditor("напомни завтра в семь утра полить цветы", fresh(), NOW, { dates: true });
  assert.equal(understoodNote(d, NOW), "Понял: 30 ноября в 07:00");
});

test("подсказка без даты называет сегодняшний день", () => {
  const d = parseEditor("позвонить в 20:00", fresh(), NOW, { dates: true });
  assert.equal(understoodNote(d, NOW), "Понял: 29 ноября в 20:00");
});

test("подсказка для повтора не подменяет правило датой", () => {
  const d = parseEditor("каждый понедельник в 9 утра планёрка", fresh(), NOW, { dates: true });
  const note = understoodNote(d, NOW);
  assert.match(note, /Пн/u, `ожидали дни недели, получили: ${note}`);
  assert.match(note, /09:00/);
  assert.ok(!/\d{2}\.\d{2}/u.test(note), `подставлена дата: ${note}`);
});

test("подсказка молчит, пока время не дописано", () => {
  for (const typed of ["напомни в 1", "напомни в 18:", "позвонить маме", ""]) {
    const d = parseEditor(typed, fresh(), NOW, { dates: true });
    assert.equal(understoodNote(d, NOW), "", `подсказка на шаге «${typed}»`);
  }
});

// --- 4. Страховка по исходнику экрана ---

test("App.jsx не переписывает текст поля при наборе", () => {
  // Логика выше проверяет модули, но подмена жила именно в обработчике
  // набора: typePhrase заново записывал в поле «оцифрованный» текст. Если
  // такая запись вернётся, дефект вернётся целиком — поэтому проверяем
  // сам обработчик, а не только его результат.
  return readFile(new URL("../src/App.jsx", import.meta.url), "utf8").then(
    (app) => {
      const start = app.indexOf("function typePhrase");
      assert.ok(start > 0, "typePhrase не найден");
      const body = app.slice(start, app.indexOf("\n  }", start));
      // Поле обновляется через showLive: он пишет и в состояние, и в «живую»
      // копию, которую читает сохранение. Проверяем обе стороны: и что запись
      // идёт набранным текстом, и что она не подменяется цифрами.
      assert.ok(
        !/(?:show|set)Live\s*\(\s*(?:datesFromSpeech|dropDateWords|toDigits)/u.test(
          body,
        ),
        "typePhrase снова переписывает поле цифрами",
      );
      assert.match(
        body,
        /(?:show|set)Live\(phrase\)/u,
        "поле должно получать набранный текст",
      );
      // Строка «Понял: …» убрана 29.11.2026 по требованию владельца:
      // «Вся информация содержится в поле ввода и дата и время». Проверяем,
      // что она не вернулась: любое уведомление, кроме ошибок, запрещено.
      assert.ok(
        !/understood-note|understood &&/u.test(app),
        "строка «Понял: …» снова выводится под полем",
      );
      // Ищем именно вывод элемента, а не упоминание в комментарии: пояснение
      // было строкой <p className="understood-note">.
      assert.ok(
        !/<p className="understood-note"/u.test(app),
        "пояснение «Слушаю…» снова выводится под полем",
      );
    },
  );
});

test("сохранённый текст остаётся в поле на две секунды", () => {
  // Требование владельца (29.11.2026): «текст напоминания в поле ввода
  // появляется только на доли секунды, но сохраняется в событиях».
  // Замер на телефоне: текст жил 254–570 мс после «Готово». Теперь поле
  // показывает сохранённую фразу SHOWN_AFTER_SAVE_MS и только потом пустеет.
  return readFile(new URL("../src/App.jsx", import.meta.url), "utf8").then(
    (app) => {
      assert.match(
        app,
        /const SHOWN_AFTER_SAVE_MS = 2000;/u,
        "текст должен держаться в поле две секунды",
      );
      assert.match(
        app,
        /setTimeout\(\(\) => \{[\s\S]{0,120}setSavedText\(""\);/u,
        "по таймеру поле должно очищаться",
      );
      // Поле показывает сохранённый текст раньше черновика.
      assert.ok(
        /value=\{savedText \|\| \(typed \? live : editorPhrase\(draft\)\)\}/u.test(
          app,
        ),
        "поле должно показывать сохранённый текст",
      );
      // Новое действие снимает показ, не дожидаясь таймера.
      assert.match(app, /function clearSavedText\(\)/u, "нет снятия показа");
      assert.match(
        app,
        /clearSavedText\(\);\s*\n\s*setCreating\(true\);/u,
        "«Начать» должно снимать показанный текст",
      );
      // Об успехе пузыря нет: уведомления — только про ошибки.
      assert.ok(
        !/setMessage\([^)]*Сохранено/u.test(app),
        "успешное сохранение не должно показывать пузырь",
      );
    },
  );
});

test("поле не подменяется, когда источник — набранный текст", () => {
  // Проверка самого правила показа: пока человек работает с полем, показываем
  // live; иначе — фразу из черновика (так открывается правка сохранённого).
  // Раньше стояло `live || editorPhrase(draft)`: после стирания всех слов
  // поле на миг возвращало прежнюю фразу из черновика.
  return readFile(new URL("../src/App.jsx", import.meta.url), "utf8").then(
    (app) => {
      assert.ok(
        /value=\{savedText \|\| \(typed \? live : editorPhrase\(draft\)\)\}/u.test(
          app,
        ),
        "поле должно переключаться между набранным текстом и черновиком",
      );
      assert.ok(
        !/value=\{live \|\| editorPhrase\(draft\)\}/u.test(app),
        "старое правило возвращает прежнюю фразу после стирания",
      );
    },
  );
});

// --- 4. Черновик из прошлого запуска не приносит вчерашнюю дату ---
//
// Жалоба владельца (29.11.2026): «в 9 утра 30 минут поесть шаурмы. Тоже пишет
// проверить дату время». Фраза разбиралась верно, но черновик сохраняется в
// localStorage и поднимается при следующем запуске вместе со вчерашней датой.
// Наутро «09:30» с ней уже в прошлом — предупреждение появляется само, без
// единого нажатия.

test("черновик из прошлого запуска не приносит прошедшую дату", () => {
  const cached = {
    ...fresh(),
    phrase: "поесть шаурмы",
    text: "Поесть шаурмы",
    times: ["09:30"],
    dates: ["2026-11-28"],
    selectedDates: ["2026-11-28"],
    schedule: { kind: "dates", dates: ["2026-11-28"], times: ["09:30"] },
  };
  // До правки: предупреждение видно сразу, ничего не набрав.
  assert.equal(pastNotice(cached, NOW), PAST_TIME_MESSAGE, "для проверки: дефект есть");
  const revived = reviveDraft(cached, NOW);
  assert.deepEqual(revived.dates, [], "прошедший день должен быть убран");
  assert.deepEqual(revived.selectedDates, []);
  assert.equal(pastNotice(revived, NOW), "", "предупреждения быть не должно");
});

test("после оживления черновика время встаёт на ближайший день", () => {
  // Сейчас 29.11 14:20, время 09:30 уже прошло — значит завтра, 30-го.
  const cached = {
    ...fresh(),
    times: ["09:30"],
    dates: ["2026-11-28"],
    selectedDates: ["2026-11-28"],
    schedule: { kind: "dates", dates: ["2026-11-28"], times: ["09:30"] },
  };
  const revived = reviveDraft(cached, NOW);
  assert.equal(understoodNote(revived, NOW), "Понял: 30 ноября в 09:30");
});

test("набор заново поверх вчерашнего черновика не садится на прошедший день", () => {
  const cached = {
    ...fresh(),
    times: [],
    dates: ["2026-11-28"],
    selectedDates: ["2026-11-28"],
    schedule: { kind: "dates", dates: ["2026-11-28"], times: [] },
  };
  const revived = reviveDraft(cached, NOW);
  const d = parseEditor("в 9 утра 30 минут поесть шаурмы", revived, NOW, {
    dates: true,
  });
  assert.deepEqual(d.dates, [], "прошедшая дата не должна воскресать");
  assert.equal(pastNotice(d, NOW), "");
  assert.equal(understoodNote(d, NOW), "Понял: 30 ноября в 09:30");
});

test("будущая дата в черновике не страдает при запуске", () => {
  // Черновик, набранный заранее на 5 декабря, приложение не должно терять.
  const cached = {
    ...fresh(),
    times: ["10:00"],
    dates: ["2026-12-05"],
    selectedDates: ["2026-12-05"],
    schedule: { kind: "dates", dates: ["2026-12-05"], times: ["10:00"] },
  };
  const revived = reviveDraft(cached, NOW);
  assert.deepEqual(revived.dates, ["2026-12-05"]);
  assert.deepEqual(revived.selectedDates, ["2026-12-05"]);
});

test("App.jsx оживляет черновик из кэша, а не берёт как есть", () => {
  // Проверяем точку входа: если reviveDraft перестанет вызываться, вчерашняя
  // дата снова начнёт подниматься при запуске.
  return readFile(new URL("../src/App.jsx", import.meta.url), "utf8").then(
    (app) => {
      assert.match(
        app,
        /reviveDraft\(cachedDrafts\(\)\.draft\)/u,
        "черновик из localStorage должен проходить через reviveDraft",
      );
    },
  );
});
