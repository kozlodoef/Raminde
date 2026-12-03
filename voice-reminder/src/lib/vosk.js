// lib/vosk.js — офлайн-распознавание речи на Vosk.
//
// Главное отличие от системного SpeechRecognizer: запись не прерывается
// таймаутом тишины. Сессия живёт до вызова stop()/abort().
//
// Контракт совпадает с startRecognition() из speech.js:
//   { promise, stop, abort }
import { registerPlugin } from "@capacitor/core";
import { recordModelLoad } from "./model-status.js";

const VoskRecognition = registerPlugin("VoskRecognition");

let prepared = null;
/**
 * Состояние движка: "idle" | "loading" | "ready" | "failed".
 *
 * Нужно, чтобы отличить «человек ничего не сказал» от «движок не загрузился»:
 * в первом случае показывается обычное «речь не распознана», во втором —
 * честная причина, иначе человек ищет проблему в микрофоне.
 */
let modelState = "idle";

// Последнее измеренное время загрузки модели (мс). Нужно для настроек: там
// владелец сравнивает телефоны между собой. Значение приходит от нативной
// части уже готовым — она замеряет его сама.
let lastLoadMs = null;

export function voskModelState() {
  return modelState;
}

/** Сколько заняла загрузка модели в этой сессии (мс) или null. */
export function voskLoadMs() {
  return lastLoadMs;
}

/** Готовит модель в фоне. Первый запуск читает её из APK (~70 МБ). */
export function prepareVosk() {
  if (!prepared) {
    modelState = "loading";
    prepared = VoskRecognition.prepare()
      .then((result) => {
        // Плагин отвечает сразу, не дожидаясь построения модели: сама загрузка
        // идёт в нативном потоке. Готовность видна по полю ready.
        modelState = result?.ready ? "ready" : "loading";
        return result;
      })
      .catch((error) => {
        modelState = "failed";
        prepared = null;
        throw error;
      });
  }
  return prepared;
}

/** Сбросить кэш готовности (для повторной попытки после ошибки). */
export function resetVosk() {
  prepared = null;
  modelState = "idle";
  lastLoadMs = null;
}

/**
 * Сообщает, когда модель распознавания действительно построена.
 *
 * Зачем. Запись теперь начинается сразу, до готовности модели, и человек
 * говорит, не видя текста. Без этой информации он решил бы, что приложение
 * его не слышит. Получив сигнал, интерфейс убирает пояснение «готовится».
 *
 * Возвращает функцию отписки. Вызывается один раз за запуск приложения.
 */
export function onModelReady(callback) {
  let handle = null;
  let cancelled = false;
  VoskRecognition.addListener("modelReady", (event) => {
    modelState = "ready";
    // Нативная часть присылает время загрузки — запоминаем, чтобы показать
    // его в настройках. Поле может отсутствовать (старая сборка APK).
    const ms = recordModelLoad(event?.loadMs);
    if (ms !== null) lastLoadMs = ms;
    callback?.(event || {});
  })
    .then((h) => {
      if (cancelled) h.remove().catch(() => {});
      else handle = h;
    })
    .catch(() => {});
  return () => {
    cancelled = true;
    handle?.remove?.().catch(() => {});
  };
}

/**
 * Прогрев движка при запуске приложения.
 *
 * Зачем. Модель (~70 МБ) грузится лениво, при первом обращении к записи, и
 * на слабом телефоне это занимает около 10 секунд. Всё это время микрофон
 * ещё закрыт, а кнопка уже показывала «Готово»: человек говорил в тишину, и
 * первая попытка пропадала. Теперь загрузка начинается сразу после запуска,
 * пока человек читает экран и тянется к кнопке. Микрофон при этом не
 * открывается — прогрев только читает модель из APK.
 *
 * Повторный вызов безопасен: prepareVosk() возвращает тот же промис, поэтому
 * второй загрузки не будет. Ошибку не показываем: приложение работает и без
 * прогрева, а о настоящем сбое человек узнает при нажатии «Начать».
 */
export function warmUpRecognition() {
  return prepareVosk().catch(() => {
    // Следующая попытка будет при нажатии «Начать»: resetVosk() в catch
    // внутри prepareVosk() уже сбросил кэш.
    if (typeof console !== "undefined") {
      console.warn("Прогрев распознавания не удался, повторим при записи");
    }
  });
}

/**
 * Запускает распознавание до явной остановки.
 * onInterim(text) получает накопленный текст по мере распознавания.
 *
 * Записи не нужно ждать модель. Раньше здесь стояло `await prepareVosk()`:
 * микрофон открывался только после построения модели (~10 секунд на слабом
 * телефоне), а всё сказанное в эти секунды пропадало. Кнопка при этом уже
 * показывала «Готово», и человек говорил в выключенный микрофон.
 *
 * Теперь микрофон открывается сразу. Нативная сторона сама дождётся модели в
 * потоке распознавания и обработает накопленные фрагменты — в том порядке, в
 * каком их сказали. Подготовка модели по-прежнему запускается в фоне, чтобы
 * она началась как можно раньше.
 */
export async function startVosk({ onInterim, onEnd, onError, onStart } = {}) {
  prepareVosk().catch(() => {});

  // Показ речи, которая ещё не закончилась, идёт до момента остановки.
  //
  // После «Готово» поле очищается, и поздний показ вернул бы в него текст
  // «из ниоткуда». Поэтому, как только запись останавливают, новые показы
  // игнорируются — ровно так же, как это делает sessionGate в App.jsx для
  // поздних результатов распознавания.
  let stopping = false;

  const listener = await VoskRecognition.addListener("partial", (event) => {
    if (stopping) return;
    onInterim?.(event.text || "");
  });

  // Событие "partial" приходит только за закрытый фрагмент — то есть после
  // паузы. Пока человек говорит без пауз, в поле не появлялось ничего, и
  // расшифровка выглядела мелькнувшей в самом конце. Отдельное событие
  // приходит по мере речи; в итоговый текст оно не попадает.
  const preview = await VoskRecognition.addListener("partialPreview", (event) => {
    if (stopping) return;
    onInterim?.(event.text || "");
  });

  let finish = null;
  const result = new Promise((resolve) => {
    finish = resolve;
  });
  let settled = false;
  const settle = (value) => {
    if (settled) return;
    settled = true;
    finish(value);
  };

  const cleanup = async () => {
    stopping = true;
    await listener.remove().catch(() => {});
    await preview.remove().catch(() => {});
    onEnd?.();
  };

  const promise = VoskRecognition.start()
    .then(() => {
      onStart?.();
      return result;
    })
    .catch((error) => {
      onError?.(error.message);
      throw error;
    })
    .finally(cleanup);

  return {
    promise,
    stop: async () => {
      stopping = true;
      try {
        const stopped = await VoskRecognition.stop();
        // Модель могла построиться уже во время записи: stop присылает
        // накопленное время загрузки. Так измерение не потеряется, даже если
        // событие «модель готова» пришло раньше, чем веб-часть его поймала.
        const ms = recordModelLoad(stopped?.modelLoadMs);
        if (ms !== null) lastLoadMs = ms;
        settle(stopped?.text || "");
      } catch (error) {
        onError?.(error.message);
        settle("");
      }
    },
    abort: async () => {
      stopping = true;
      try {
        await VoskRecognition.abort();
      } catch (_) {}
      settle("");
    },
  };
}

/** Доступен ли Vosk в текущей среде (только нативное приложение). */
export function isVoskSupported() {
  return typeof window !== "undefined" && !!window.Capacitor?.Plugins?.VoskRecognition;
}
