// components/ScopeModal.jsx — «только этот день» или «все дни».
//
// Напоминание может стоять на один день, а может занимать несколько дат.
// Действуя с карточкой одного дня, человек должен понимать, что именно
// изменится: иначе легко задеть всю серию, думая, что правишь один день.
//
// Окно показывается только когда выбор действительно есть. Если событие
// одно, спрашивать не о чем — действие выполняется сразу.
import React from "react";
import Modal from "./Modal.jsx";

export default function ScopeModal({
  action = "delete",
  text,
  dateLabel,
  wording,
  onOne,
  onAll,
  onBack,
  busy,
}) {
  const deleting = action === "delete";
  const editingText = action === "text";
  // Заголовок правки времени сам коротко называет действие. Владелец просил
  // убрать длинный вопрос-подпись и написать вместо него «Изменить время:»,
  // а дальше сразу дать две кнопки — это место и занимает заголовок.
  const title = deleting
    ? "Удалить напоминание"
    : editingText
      ? "Изменить текст"
      : "Изменить время:";
  // У текста «только этот день» означает отдельную запись с новым текстом:
  // остальные дни группы сохранят прежний.
  const oneLabel = deleting
    ? `Удалить только ${dateLabel}`
    : editingText
      ? `Изменить только ${dateLabel}`
      : `Только ${dateLabel}`;
  const allLabel = deleting
    ? "Удалить все даты"
    : editingText
      ? "Изменить текст везде"
      : "На всех запланированных датах";
  return (
    // Креста закрытия нет намеренно: внизу есть «Отмена», и две кнопки,
    // делающие одно и то же, только путают. Заголовок остаётся.
    <Modal title={title}>
      <p>
        «{text}»
        {wording ? ` ${wording}` : ""}.
      </p>
      {/* Длинного вопроса здесь больше нет: действие называет заголовок, а
          что именно изменится — сами кнопки. */}
      <button className="primary full" disabled={busy} onClick={onOne}>
        {oneLabel}
      </button>
      {/* Вторая кнопка — синяя заливка, а не серая рамка: серая читалась как
          выключенная, и владелец сомневался, можно ли на неё нажать. У
          удаления она остаётся сдержанной: «Удалить все даты» не должно
          выглядеть главным выбором — так всю серию сносят по ошибке. */}
      <button
        className={deleting ? "secondary full" : "primary scope-all full"}
        disabled={busy}
        onClick={onAll}
      >
        {allLabel}
      </button>
      <button className="text-button full" disabled={busy} onClick={onBack}>
        Отмена
      </button>
    </Modal>
  );
}
