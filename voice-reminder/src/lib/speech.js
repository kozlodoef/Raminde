// lib/speech.js — распознавание речи в двух средах.
//
// Браузер: Web Speech API (SpeechRecognition) — распознавание идёт в облаке
//          Google/Apple, то есть фактически тоже ИИ.
// Android: нативный плагин @capacitor-community/speech-recognition.
//          В WebView SpeechRecognition не поддерживается, поэтому без плагина
//          микрофон в приложении просто не работал бы.
//
// Наружу отдаём один и тот же контракт: startRecognition() → { promise, stop, abort }.
// Статически нативные модули НЕ импортируем: в браузере они не нужны и грузились бы зря.
import { isNative } from "./native.js";

const DEMO_PHRASES = [
  "Напомни мне завтра в семь утра полить цветы",
  "Напомнить через два часа позвонить маме",
  "Напомни в пятницу вечером купить подарок",
  "Напомни 15 октября в 10 утра сдать отчёт",
  "Напомни сегодня без четверти шесть забрать ребёнка из школы",
];

export function demoPhrase() {
  return DEMO_PHRASES[Math.floor(Math.random() * DEMO_PHRASES.length)];
}

// ---------------------------------------------------------------- браузер ---

function getRecognitionCtor() {
  if (typeof window === "undefined") return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

/** Доступен ли голосовой ввод в текущей среде. */
export function isVoiceSupported() {
  if (isNative()) return true; // нативный плагин почти всегда доступен
  return !!getRecognitionCtor();
}

/** Уже выданное разрешение на микрофон (только для нативной среды). */
export async function hasMicPermission() {
  if (!isNative()) return true;
  try {
    const { SpeechRecognition } =
      await import("@capacitor-community/speech-recognition");
    const st = await SpeechRecognition.checkPermissions();
    return st?.speechRecognition === "granted";
  } catch (e) {
    console.warn("Проверка разрешения не удалась:", e);
    return false;
  }
}

/** Запросить разрешение на микрофон (нативная среда). */
export async function requestMicPermission() {
  if (!isNative()) return true;
  try {
    const { SpeechRecognition } =
      await import("@capacitor-community/speech-recognition");
    const avail = await SpeechRecognition.available();
    if (!avail?.available) return false;
    const st = await SpeechRecognition.requestPermissions();
    return st?.speechRecognition === "granted";
  } catch (e) {
    console.warn("Запрос разрешения не удался:", e);
    return false;
  }
}

// ------------------------------------------------------------- нативный ---

async function startNative({ onInterim, onEnd, onError, onStart, cue = true }) {
  const { registerPlugin } = await import("@capacitor/core");
  const engine = registerPlugin("ReminderEngine");
  const partial = await engine.addListener("recognitionPartial", (e) =>
    onInterim?.(e.text),
  );
  const state = await engine.addListener("recognitionState", (e) => {
    if (e.status === "started") onStart?.();
  });
  const cleanup = async () => {
    await partial.remove();
    await state.remove();
    onEnd?.();
  };
  const promise = engine
    .recognize({ cue })
    .then((r) => r.text || "")
    .catch((e) => {
      onError?.(e.message);
      throw e;
    })
    .finally(cleanup);
  return {
    promise,
    stop: () => engine.stopRecognition(),
    abort: () => engine.abortRecognition(),
  };
}

// ------------------------------------------------------------- браузерная ---

function startWeb({ lang, onInterim, onEnd, onError, onStart }) {
  const Ctor = getRecognitionCtor();
  if (!Ctor) {
    return {
      promise: Promise.reject(new Error("unsupported")),
      stop: () => {},
      abort: () => {},
    };
  }
  const rec = new Ctor();
  rec.lang = lang || "ru-RU";
  rec.continuous = true;
  rec.interimResults = true;
  rec.maxAlternatives = 1;

  let finalText = "";
  let settled = false;

  const promise = new Promise((resolve, reject) => {
    rec.onstart = () => onStart && onStart();
    rec.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) finalText += t;
        else interim += t;
      }
      if (onInterim) onInterim((finalText + " " + interim).trim());
    };
    rec.onerror = (e) => {
      if (!settled) {
        settled = true;
        onError && onError(e.error);
        reject(new Error(e.error || "speech-error"));
      }
    };
    rec.onend = () => {
      if (onEnd) onEnd();
      if (!settled) {
        settled = true;
        resolve(finalText.trim());
      }
    };
    try {
      rec.start();
    } catch (err) {
      settled = true;
      reject(err);
    }
  });

  return {
    promise,
    stop: () => {
      try {
        rec.stop();
      } catch (_) {}
    },
    abort: () => {
      try {
        rec.abort();
      } catch (_) {}
    },
  };
}

// ----------------------------------------------------------------------------

/**
 * Готовит движок распознавания заранее, не включая микрофон.
 *
 * Загрузка модели на слабом телефоне занимает около 10 секунд. Пока она шла
 * внутри первого нажатия, кнопка уже показывала «Готово», а микрофон ещё не
 * был открыт: сказанное в эти секунды пропадало, и человеку казалось, что
 * напоминание создаётся только со второй попытки. Поэтому приложение греет
 * движок сразу после запуска.
 *
 * Возвращает true, если модель была готова уже на момент вызова: тогда событие
 * «модель готова» больше не придёт, и ждать его бессмысленно. Раньше функция
 * всегда возвращала true — из-за этого отличить «уже готово» от «начал
 * грузить» было нельзя, и интерфейс показывал загрузку там, где её не было.
 *
 * В браузере и при недоступном Vosk — тихая пустышка: там греть нечего.
 */
export async function warmUpRecognition() {
  if (!isNative()) return false;
  const { warmUpRecognition: warm, isVoskSupported, voskModelState } =
    await import("./vosk.js");
  if (!isVoskSupported()) return false;
  await warm();
  return voskModelState() === "ready";
}

/**
 * Запускает одноразовое распознавание. Возвращает Promise<string>.
 * onInterim(text) — промежуточные результаты для живой расшифровки на экране.
 *
 * На Android используется офлайн-движок Vosk: он не обрывает запись на паузах.
 * Если Vosk недоступен, приложение откатывается на системный распознаватель.
 */
export async function startRecognition(opts = {}) {
  if (isNative()) {
    const { startVosk, isVoskSupported } = await import("./vosk.js");
    if (isVoskSupported()) {
      try {
        return await startVosk(opts);
      } catch (error) {
        console.warn("Vosk недоступен, используется системный движок:", error);
      }
    }
    return startNative(opts);
  }
  return startWeb(opts);
}
