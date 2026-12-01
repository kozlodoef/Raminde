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
  const title = deleting
    ? "Удалить напоминание"
    : editingText
      ? "Изменить текст"
      : "Изменить время";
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
      {/* Вопроса «только этот день или все?» здесь больше нет: на него
          отвечают сами кнопки, и повторять его словами незачем. */}
      <p>
        «{text}»
        {wording ? ` ${wording}` : ""}.
      </p>
      {/* У правки времени кнопки названы по-разному («Только 2 декабря» и
          «На всех запланированных датах»), поэтому одной строкой поясняем,
          что именно произойдёт: владелец просил спрашивать «менять только
          сегодня или на все запланированные даты». */}
      {!deleting && !editingText && (
        <p className="scope-hint">
          Изменить время только в этот день или на всех запланированных датах?
        </p>
      )}
      <button className="primary full" disabled={busy} onClick={onOne}>
        {oneLabel}
      </button>
      <button className="secondary full" disabled={busy} onClick={onAll}>
        {allLabel}
      </button>
      <button className="text-button full" disabled={busy} onClick={onBack}>
        Отмена
      </button>
    </Modal>
  );
}
