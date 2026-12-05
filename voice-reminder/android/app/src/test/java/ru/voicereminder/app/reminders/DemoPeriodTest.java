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
 /**
  * Обычная сборка: срока нет вовсе.
  *
  * Владелец 05.12.2026: «убрать срок из обычной сборки». До этой правки срок
  * лежал в общем коде и молча доставался обеим сборкам. Проверяем обе стороны:
  * без признака сборки напоминание молчит и после срока, с признаком — звенит
  * даже через тридцать суток.
  */
 @Test public void demoBuildKeepsSilencingAfterThePeriod(){
  long start=1_000_000L;
  assertFalse(ReminderStore.demoActiveFor(true,start,start+30L*DAY));
 }
 @Test public void regularBuildIsNeverSilencedByThePeriod(){
  long start=1_000_000L;
  assertTrue(ReminderStore.demoActiveFor(false,start,start+3L*DAY));
  assertTrue(ReminderStore.demoActiveFor(false,start,start+300L*DAY));
  // Даже когда записи о начале нет вовсе: в обычной сборке срока нет.
  assertTrue(ReminderStore.demoActiveFor(false,0,1_000_000L));
 }
}
