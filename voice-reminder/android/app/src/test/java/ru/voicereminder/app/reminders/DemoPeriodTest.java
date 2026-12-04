package ru.voicereminder.app.reminders;
import org.junit.Test;import static org.junit.Assert.*;
/**
 * Демонстрационный срок: трое суток, после — напоминания не срабатывают.
 *
 * Решение владельца 04.12.2026: «Может проще сделать пока так чтобы
 * напоминания не срабатывали?» Проверяем именно то, от чего зависит
 * поведение на телефоне: длительность срока и границу, на которой звонок
 * замолкает. Ту же цифру проверяет JavaScript — test/groups.test.mjs, —
 * чтобы интерфейс и движок не разошлись.
 */
public class DemoPeriodTest {
 private static final long DAY=86400000L;
 @Test public void periodIsExactlyThreeDays(){assertEquals(3L*DAY,ReminderStore.DEMO_MS);}
 /**
  * Номер схемы продублирован в Java и в JavaScript. Если их развести, старая
  * установка получит новый срок в одном месте и не получит в другом — на
  * телефоне это выглядело бы как «срок то есть, то нет».
  */
 @Test public void schemeNumberMatchesWeb(){assertEquals(1,ReminderStore.DEMO_VERSION);}
 @Test public void endsAtStartPlusPeriod(){assertEquals(1000L+3L*DAY,ReminderStore.demoEndsAt(1000L));}
 @Test public void activeInsidePeriod(){long start=1_000_000L;assertTrue(ReminderStore.demoActiveAt(start,start));assertTrue(ReminderStore.demoActiveAt(start,start+3L*DAY-1));}
 @Test public void silentAtBoundaryAndAfter(){long start=1_000_000L;assertFalse(ReminderStore.demoActiveAt(start,start+3L*DAY));assertFalse(ReminderStore.demoActiveAt(start,start+30L*DAY));}
 /**
  * Первая секунда после установки: записи о начале ещё нет, и напоминание
  * должно сработать, а не промолчать из-за пустого поля в базе.
  */
 @Test public void activeWhenStartNotRecordedYet(){assertTrue(ReminderStore.demoActiveAt(0,1_000_000L));}
}
