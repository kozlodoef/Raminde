// Stop recording, then wait for the final parsing task. Never save an interim transcript.
//
// timeoutMs = 20 с, а не 12 с, из-за холодной загрузки модели распознавания:
// если человек нажал «Начать» и сразу «Готово», ожидание включает в себя
// догрузку модели (на слабом телефоне около 10 с). При прежних 12 с такое
// нажатие давало «Распознавание не завершилось» вместо результата.
export async function finishDictation({ task, session, timeoutMs = 20000 }) {
  if (!task) throw Error('Не удалось завершить запись. Повторите диктовку.');
  let stopped = false, poll, timeout;
  const stop = () => {
    const current = session();
    if (!current || stopped) return;
    stopped = true;
    Promise.resolve().then(() => current.stop()).catch(() => {});
  };
  stop();
  poll = setInterval(stop, 25);
  try {
    return await Promise.race([
      task,
      new Promise((_, reject) => {
        timeout = setTimeout(() => {
          const current = session();
          Promise.resolve().then(() => current?.abort()).catch(() => {});
          reject(Error('Распознавание не завершилось. Напоминание не сохранено. Повторите диктовку или введите текст вручную.'));
        }, timeoutMs);
      }),
    ]);
  } finally {
    clearInterval(poll);
    clearTimeout(timeout);
  }
}
