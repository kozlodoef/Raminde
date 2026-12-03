// components/AgendaSlot.jsx — обёртка карточки события для плавного удаления.
//
// Зачем отдельный компонент. Раньше удаляемая карточка уезжала вправо, но её
// место в списке оставалось занятым до самого конца анимации: в момент, когда
// список наконец обновлялся, все карточки ниже перескакивали вверх одним
// прыжком. Владелец описал это так: «удаляемые напоминания удаляются с
// рывком, нижние напоминания надо сделать, чтобы тоже плавно поднимались
// вверх на место удаленных» (03.12.2026).
//
// Здесь слот вокруг карточки: у обычного слота высота по содержимому, а у
// уезжающего она плавно уменьшается до нуля. Карточки ниже при этом
// поднимаются вместе с движением, а не после него.
//
// Высота карточки заранее неизвестна: текст переносится на разное число строк,
// внутри может быть открыта правка времени. Поэтому высота не задаётся в CSS,
// а измеряется в момент начала удаления и только потом схлопывается.

import { useLayoutEffect, useRef } from "react";
import { prefersReducedMotion } from "../lib/motion.js";

export default function AgendaSlot({ leaving, children }) {
  const ref = useRef(null);
  // Схлопывание запускается один раз: повторный рендер не должен заново
  // фиксировать высоту, иначе движение начнётся с середины.
  const collapsed = useRef(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!leaving) {
      // Карточка снова в списке (вернулись на экран, удаление отменили):
      // возвращаем слот к естественной высоте.
      el.style.transition = "";
      el.style.height = "";
      el.style.paddingTop = "";
      collapsed.current = false;
      return;
    }
    if (collapsed.current) return;
    if (prefersReducedMotion()) {
      // Движение отключено в системе: список обновится сразу, сжимать нечего.
      el.style.height = "0px";
      el.style.paddingTop = "0px";
      collapsed.current = true;
      return;
    }
    // Измеряем ДО перерисовки, пока слот ещё обычный.
    //
    // Отступ берём из вычисленного стиля, а не из константы. У первой карточки
    // его нет вовсе: задай мы 10 px жёстко, список перед схлопыванием дёрнулся
    // бы вниз на эти 10 px.
    const padTop = parseFloat(getComputedStyle(el).paddingTop) || 0;
    // box-sizing: border-box (задан глобально в styles.css) — значит отступ
    // входит в высоту. Поэтому фиксируем её целиком и отдельно задаём отступ:
    // вычти мы его здесь, слот мгновенно просел бы на 10 px.
    const height = el.getBoundingClientRect().height;
    // Фиксируем измеренную высоту без перехода: «height: auto → 0» браузер
    // анимировать не умеет и просто перескочил бы.
    el.style.transition = "none";
    el.style.height = `${height}px`;
    el.style.paddingTop = `${padTop}px`;
    // Принудительная перерисовка: заставляет браузер запомнить стартовое
    // значение, иначе оба изменения склеятся в одно.
    void el.offsetHeight;
    el.style.transition = "";
    el.style.height = "0px";
    el.style.paddingTop = "0px";
    collapsed.current = true;
  }, [leaving]);

  return (
    <div
      ref={ref}
      className={"agenda-slot" + (leaving ? " is-leaving" : "")}
      aria-hidden={leaving ? "true" : undefined}
    >
      {children}
    </div>
  );
}
