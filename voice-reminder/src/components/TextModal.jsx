// components/TextModal.jsx — правка только ТЕКСТА напоминания.
//
// Почему отдельное окно, а не общий редактор на главной: там поле — это
// целая фраза («02.12 в 15:30 позвонить маме»), и человек, стирающий её
// целиком, вместе с текстом случайно стирает дату и время. Здесь в поле
// лежит только сам текст, а расписание не трогается вовсе.
import React, { useEffect, useRef, useState } from "react";
import Modal from "./Modal.jsx";

export default function TextModal({ text, saving, onSave, onClose }) {
  const [value, setValue] = useState(text || "");
  const area = useRef(null);
  // Курсор сразу в поле и в конце текста: человек пришёл править текст,
  // лишнее нажатие ему ни к чему.
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  const trimmed = value.trim();
  const canSave = !!trimmed && !saving;
  return (
    <Modal title="Текст напоминания" onClose={onClose}>
      <label className="sr-only" htmlFor="text-edit">
        Текст напоминания
      </label>
      <textarea
        id="text-edit"
        ref={area}
        className="text-edit-area"
        value={value}
        rows={3}
        onChange={(e) => setValue(e.target.value)}
      />
      <button
        className="primary full"
        disabled={!canSave}
        onClick={() => onSave(trimmed)}
      >
        {saving ? "Сохраняю..." : "Сохранить"}
      </button>
      <button className="text-button full" disabled={saving} onClick={onClose}>
        Отмена
      </button>
    </Modal>
  );
}