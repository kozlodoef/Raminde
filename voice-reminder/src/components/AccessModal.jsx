// components/AccessModal.jsx — подписка и восстановление доступа.
//
// Окно сознательно работает без эквайринга, если он не настроен: вместо
// кнопок оплаты показывается честное сообщение о тестовой сборке. Так
// пользователь не упирается в неработающую кнопку.
//
// Главное отличие от прежней версии: здесь больше нет «пробный месяц
// закончился, поэтому работать нельзя». Срок в трое суток
// (src/domain/access.js) — ограничение демонстрационной сборки для знакомых;
// в обычной сборке его нет вовсе, и движок помечает доступ признаком
// noExpiry (владелец, 05.12.2026: «убрать срок из обычной сборки»).
import React from "react";
import Modal from "./Modal.jsx";
import { FREE_REMINDERS_PER_DAY, DEMO_DAYS } from "../domain/access.js";

export default function AccessModal({
  billingConfigured,
  bill,
  email,
  onEmail,
  keyValue,
  onKey,
  onCheckout,
  onCheckStatus,
  onRecoveryKey,
  onRestore,
  // Признак сборки без срока. Приходит из App.jsx: там он читается из
  // состояния доступа один раз, и в окне не появляется второй источник правды.
  unlimited = false,
  onClose,
}) {
  const premium = !!bill?.premium;
  // Сборка без срока: рассказываем про неё, а не про демонстрационный срок.
  if (unlimited) {
    return (
      <Modal title="Доступ" onClose={onClose}>
        <p>
          В этой версии срока нет: напоминания работают всегда, сколько бы
          времени ни прошло после установки. Предела на день тоже нет.
        </p>
        <p className="hint">
          Сохранённые напоминания не удаляются и не отключаются: они остаются
          в календаре и в списке при любом состоянии оплаты.
        </p>
        {billingConfigured ? (
          <>
            <p className="notice">
              Эквайринг в этой версии не нужен: платить не за что. Оплата
              отключена.
            </p>
            <button className="text-button full" onClick={onRecoveryKey}>
              Показать ключ восстановления
            </button>
          </>
        ) : null}
      </Modal>
    );
  }
  return (
    <Modal title="Демоверсия и подписка" onClose={onClose}>
      <p>
        {FREE_REMINDERS_PER_DAY === null
          ? `Это демонстрационная сборка: ${DEMO_DAYS} суток после первого запуска напоминания срабатывают, дальше приложение работает, но напоминания не звонят. Предела на день нет.`
          : `Без подписки можно ставить до ${FREE_REMINDERS_PER_DAY} напоминаний в день. С подпиской предел снимается — остаётся только технический максимум 24, по числу часов в сутках.`}
      </p>
      <p className="hint">
        {FREE_REMINDERS_PER_DAY === null
          ? "Сохранённые напоминания не удаляются: они остаются в календаре и в списке, даже когда срок демонстрации вышел."
          : premium
            ? "Подписка активна. Предел на день снят."
            : "Сохранённые напоминания не отключаются и продолжают звучать при любом состоянии подписки."}
      </p>
      {!billingConfigured || !bill?.configured ? (
        <p className="notice">
          В этой сборке эквайринг ещё не настроен. Настоящая оплата
          недоступна.
        </p>
      ) : (
        <>
          <p className="hint">
            {bill.prices?.monthly && bill.prices?.yearly
              ? `Месяц — ${bill.prices.monthly} ₽, год — ${bill.prices.yearly} ₽.`
              : ""}{" "}
            Списание — раз в месяц или раз в год, начиная с дня оплаты.
            Отменить можно в любой момент: подписка действует до конца
            оплаченного периода.
          </p>
          <label className="field">
            Email для чека
            <input
              type="email"
              value={email}
              onChange={(e) => onEmail(e.target.value)}
            />
          </label>
          {["monthly", "yearly"].map((plan) => (
            <button
              className="primary full"
              key={plan}
              onClick={() => onCheckout(plan, email)}
            >
              {plan === "monthly" ? "Месяц" : "Год"} · {bill.prices[plan]} ₽
            </button>
          ))}
          <button className="secondary full" onClick={onCheckStatus}>
            Проверить оплату
          </button>
        </>
      )}
      {billingConfigured && (
        <>
          <button className="text-button full" onClick={onRecoveryKey}>
            Показать ключ восстановления
          </button>
          <label className="field">
            Ключ доступа
            <input
              value={keyValue || ""}
              onChange={(e) => onKey(e.target.value)}
              autoComplete="off"
            />
          </label>
          <button className="secondary full" onClick={() => onRestore(keyValue)}>
            Восстановить доступ
          </button>
        </>
      )}
    </Modal>
  );
}