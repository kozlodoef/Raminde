// lib/vosk.js — офлайн-распознавание речи на Vosk.
//
// Главное отличие от системного SpeechRecognizer: запись не прерывается
// таймаутом тишины. Сессия живёт до вызова stop()/abort().
//
// Контракт совпадает с startRecognition() из speech.js:
//   { promise, stop, abort }
import { registerPlugin } from "@capacitor/core";

const VoskRecognition = registerPlugin("VoskRecognition");

let prepared = null;

/** Готовит модель. Первый запуск копирует её из assets (~87 МБ). */
export function prepareVosk() {
  if (!prepared) {
    prepared = VoskRecognition.prepare().catch((error) => {
      prepared = null;
      throw error;
    });
  }
  return prepared;
}

/** Сбросить кэш готовности (для повторной попытки после ошибки). */
export function resetVosk() {
  prepared = null;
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
 */
export async function startVosk({ onInterim, onEnd, onError, onStart } = {}) {
  await prepareVosk();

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
