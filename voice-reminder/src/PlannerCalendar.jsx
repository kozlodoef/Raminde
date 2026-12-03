import React, { useEffect, useRef, useState } from "react";
import { monthBounds } from "./domain/groups.js";
import { localDate, pad } from "./domain/calendar.js";
import { daySegments, RING_SEGMENTS } from "./domain/day-capacity.js";
import { playUiSound } from "./lib/ui-sounds.js";
import { motionMs } from "./lib/motion.js";
const label = (d) =>
  new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long" }).format(
    new Date(d + "T12:00:00"),
  );
// Подпись месяца собирается вручную, а не одним Intl-шаблоном с годом.
//
// Почему: в русской локали «month: long, year: numeric» даёт «декабрь 2026 г.»,
// и на телефоне «г.» надо было ещё и не превратить в «Г.» — CSS-правило
// text-transform: capitalize делало заглавной первую букву КАЖДОГО слова, и
// заголовок выглядел как «Декабрь 2026 Г.». Владелец просил маленькую «г»
// (03.12.2026). Теперь год пишется строчной «г.» явно, а capitalize убран.
const monthNames = [
  "январь",
  "февраль",
  "март",
  "апрель",
  "май",
  "июнь",
  "июль",
  "август",
  "сентябрь",
  "октябрь",
  "ноябрь",
  "декабрь",
];
const monthLabel = (month) => {
  const [y, m] = month.split("-").map(Number);
  const name = monthNames[m - 1] || "";
  // Заглавная только у первого слова: «Декабрь 2026 г.»
  return (
    name.charAt(0).toUpperCase() +
    name.slice(1) +
    " " +
    y +
    " г."
  );
};
// Сколько длится уезд старого листа. Совпадает с длительностью анимации
// days-out-* в planner.css: по этой цифре новый месяц выезжает навстречу,
// когда старый уже ушёл. EnterMs — сколько новый лист едет на место.
// Если в системе включено «меньше движения», motionMs() обнулит оба значения:
// анимации не играют, и ждать нечего.
const SLIDE_MS = 180;
const ENTER_MS = 240;
function shift(month, step) {
  const [y, m] = month.split("-").map(Number),
    d = new Date(y, m - 1 + step, 1);
  return d.getFullYear() + "-" + pad(d.getMonth() + 1);
}
function Day({ date, today, selected, segments, onDate, selecting }) {
  const press = useRef({ cancelled: false });
  const n = Math.min(segments.length, RING_SEGMENTS),
    perimeter = 2 * Math.PI * 20;
  return (
    <button
      className={
        "day ring-day " +
        (selected ? "selected " : "") +
        (date === today ? "today" : "")
      }
      aria-label={label(date)}
      aria-pressed={selecting ? selected : undefined}
      aria-describedby="calendar-gestures"
      title={`${label(date)} · ${segments.length} событий. ${selecting ? "Выбрать дату" : "Открыть события дня"}.`}
      data-event-count={segments.length}
      onPointerDown={(e) => {
        if (!e.isPrimary || e.button !== 0) return;
        press.current = { x: e.clientX, y: e.clientY, cancelled: false };
      }}
      onPointerMove={(e) => {
        if (
          Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) >
          10
        )
          press.current.cancelled = true;
      }}
      onPointerCancel={() => {
        press.current.cancelled = true;
      }}
      onClick={(e) => {
        if (press.current.cancelled) {
          e.preventDefault();
          press.current.cancelled = false;
          return;
        }
        onDate(date);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") press.current.cancelled = false;
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {n > 0 && (
        <svg className="day-ring" viewBox="0 0 48 48" aria-hidden="true">
          {segments.slice(0, RING_SEGMENTS).map((s, i) => {
            const arc = perimeter / n,
              gap = n === 1 ? 0 : Math.min(0.9, arc * 0.12);
            return (
              <circle
                key={s.id}
                cx="24"
                cy="24"
                r="20"
                fill="none"
                stroke={s.color}
                strokeWidth={s.pending ? 2.6 : 3.5}
                opacity={s.pending ? 0.72 : 1}
                strokeDasharray={`${arc - gap} ${perimeter - arc + gap}`}
                strokeDashoffset={-i * arc}
                transform="rotate(-90 24 24)"
              />
            );
          })}
        </svg>
      )}
      <span className="date-number">{+date.slice(-2)}</span>
      {selected && <i className="draft-selection" aria-hidden="true" />}
      {segments.length > RING_SEGMENTS && (
        <small className="day-overflow">+</small>
      )}
    </button>
  );
}

/* Сетка дней месяца. Вынесена из Calendar, чтобы её можно было перерисовать
 * отдельно от карточки: при листании уезжает именно лист, а рамка, заголовок
 * и кнопки остаются на месте. */
function MonthGrid({
  month,
  today,
  dates,
  onDate,
  selecting,
  occurrences,
  color,
  draftId,
}) {
  const bounds = monthBounds(month);
  const days = Array.from({ length: bounds.offset + bounds.days }, (_, i) =>
    i < bounds.offset ? null : month + "-" + pad(i - bounds.offset + 1),
  );
  return (
    <>
      {days.map((d, i) =>
        d ? (
          <Day
            key={d}
            date={d}
            today={today}
            selected={dates.includes(d)}
            segments={daySegments(occurrences, d, { dates, color, draftId })}
            onDate={onDate}
            selecting={selecting}
          />
        ) : (
          <span key={"empty" + i} />
        ),
      )}
    </>
  );
}

export default function Calendar({
  month,
  onMonth,
  dates,
  onDate,
  selecting,
  occurrences,
  color,
  draftId,
  sounds,
}) {
  const today = localDate();
  // Листание — переход, а не мгновенная подмена содержимого. Сначала старый
  // месяц уезжает в сторону (‹ — вправо, › — влево), потом на его место с
  // противоположной стороны выезжает новый. Звук даёт тот же отклик на слух,
  // чтобы нажатие не выглядело «ничего не произошло» на медленном телефоне.
  const [shown, setShown] = useState(month);
  // Какое направление сейчас уезжает (0 — покой) и какое выезжает.
  const [leaving, setLeaving] = useState(0);
  const [entering, setEntering] = useState(0);
  const outTimer = useRef(null);
  const inTimer = useRef(null);
  useEffect(() => setShown(month), [month]);
  useEffect(
    () => () => {
      clearTimeout(outTimer.current);
      clearTimeout(inTimer.current);
    },
    [],
  );
  const go = (delta) => {
    // Повторное нажатие во время перехода не копит его: иначе лист уезжал бы
    // дальше, чем на один месяц, и человек терял текущий месяц.
    if (leaving || entering) return;
    playUiSound("month", { enabled: sounds !== false });
    setLeaving(delta);
    clearTimeout(outTimer.current);
    outTimer.current = setTimeout(() => {
      const next = shift(month, delta);
      setShown(next);
      onMonth(next);
      setLeaving(0);
      // Новый лист приходит с той стороны, куда ушёл старый.
      setEntering(delta);
      clearTimeout(inTimer.current);
      inTimer.current = setTimeout(() => setEntering(0), motionMs(ENTER_MS));
    }, motionMs(SLIDE_MS));
  };
  // Классы движения. Уезд и выезд — разные стороны: при ‹ лист уходит вправо,
  // а новый приходит слева; при › наоборот.
  const daysClass =
    "days" +
    (leaving < 0 ? " is-leaving-right" : "") +
    (leaving > 0 ? " is-leaving-left" : "") +
    (entering < 0 ? " is-entering-left" : "") +
    (entering > 0 ? " is-entering-right" : "");
  return (
    <section
      className="month-card"
      aria-label="Календарь"
      data-mode={selecting ? "select" : "browse"}
    >
      <header>
        <button
          className="icon-button"
          aria-label="Предыдущий месяц"
          aria-disabled={!!(leaving || entering)}
          onClick={() => go(-1)}
        >
          ‹
        </button>
        <h2 key={shown} className="month-title">
          {monthLabel(shown)}
        </h2>
        <button
          className="icon-button"
          aria-label="Следующий месяц"
          aria-disabled={!!(leaving || entering)}
          onClick={() => go(1)}
        >
          ›
        </button>
      </header>
      <div className="weekdays">
        {["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"].map((d) => (
          <span key={d}>{d}</span>
        ))}
      </div>
      {/* Обёртка нужна для уезда: уезжает весь лист целиком, вместе с сеткой,
          а не только подпись месяца. Переполнение скрыто, чтобы лист не
          растягивал карточку вбок во время движения. */}
      <div className="days-clip">
        <div className={daysClass}>
          <MonthGrid
            month={shown}
            today={today}
            dates={dates}
            onDate={onDate}
            selecting={selecting}
            occurrences={occurrences}
            color={color}
            draftId={draftId}
          />
        </div>
      </div>
      <span className="sr-only" id="calendar-gestures">
        {selecting
          ? "Создание напоминания: нажатия выбирают даты до сохранения или очистки черновика."
          : "Просмотр: нажатие открывает события выбранного дня."}
      </span>
    </section>
  );
}
