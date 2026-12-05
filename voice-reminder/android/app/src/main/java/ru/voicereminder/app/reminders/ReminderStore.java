package ru.voicereminder.app.reminders;
import android.content.*;
import android.database.*;
import android.database.sqlite.*;
import org.json.*;
import java.time.*;
import java.util.*;
public final class ReminderStore extends SQLiteOpenHelper {
 private final Context context;
 public ReminderStore(Context c){super(c,"raminde.db",null,1);context=c.getApplicationContext();}
 public void onCreate(SQLiteDatabase db){db.execSQL("CREATE TABLE rules (num INTEGER PRIMARY KEY AUTOINCREMENT,rid TEXT UNIQUE NOT NULL,payload TEXT NOT NULL)");db.execSQL("CREATE TABLE events (num INTEGER PRIMARY KEY AUTOINCREMENT,eid TEXT UNIQUE NOT NULL,payload TEXT NOT NULL)");db.execSQL("CREATE TABLE meta (key TEXT PRIMARY KEY,value TEXT NOT NULL)");}
 public void onUpgrade(SQLiteDatabase db,int old,int now){}
 public synchronized JSONObject meta(String key){try(Cursor c=getReadableDatabase().rawQuery("SELECT value FROM meta WHERE key=?",new String[]{key})){if(c.moveToFirst())return new JSONObject(c.getString(0));}catch(Exception ignored){}return new JSONObject();}
 public synchronized void meta(String key,JSONObject value){ContentValues c=new ContentValues();c.put("key",key);c.put("value",value.toString());getWritableDatabase().insertWithOnConflict("meta",null,c,SQLiteDatabase.CONFLICT_REPLACE);}
 public synchronized JSONObject get(String table,String key,String id){try(Cursor c=getReadableDatabase().rawQuery("SELECT num,payload FROM "+table+" WHERE "+key+"=?",new String[]{id})){if(c.moveToFirst()){JSONObject j=new JSONObject(c.getString(1));j.put("nativeId",c.getInt(0));return j;}}catch(Exception ignored){}return null;}
 public JSONObject rule(String id){return get("rules","rid",id);}public JSONObject event(String id){return get("events","eid",id);}
 public synchronized JSONArray all(String table){JSONArray result=new JSONArray();try(Cursor c=getReadableDatabase().rawQuery("SELECT num,payload FROM "+table+" ORDER BY num",null)){while(c.moveToNext()){try{JSONObject j=new JSONObject(c.getString(1));j.put("nativeId",c.getInt(0));result.put(j);}catch(Exception ignored){}}}return result;}
 public synchronized int put(String table,String key,String id,JSONObject value)throws JSONException {ContentValues c=new ContentValues();c.put(key,id);c.put("payload",value.toString());int updated=getWritableDatabase().update(table,c,key+"=?",new String[]{id});if(updated==0)getWritableDatabase().insertOrThrow(table,null,c);return get(table,key,id).getInt("nativeId");}
 public synchronized JSONObject quota(){JSONObject q=meta("quota");try{String tz=q.optString("timezone",ZoneId.systemDefault().getId()),month=YearMonth.now(ZoneId.of(tz)).toString();if(!q.optString("month").equals(month)){q.put("month",month);q.put("used",0);}q.put("timezone",tz);meta("quota",q);}catch(Exception ignored){}return q;}
 /**
  * Срок демонстрационной версии: трое суток с первого запуска.
  *
  * Срок — ограничение раздачи для знакомых, а не свойство приложения.
  * Поэтому он действует только в демо-сборке: её выдаёт BuildConfig.DEMO_BUILD
  * (см. `-PdemoApp` в `android/app/build.gradle`). Владелец 05.12.2026:
  * «убрать срок из обычной сборки» — обе версии собираются одним кодом, и до
  * этой правки срок молча доставался и обычной.
  *
  * Раньше здесь стоял календарный месяц (`plusMonths(1)`). Владелец
  * 04.12.2026 попросил сократить срок и вместо полного отключения оставить
  * приложению жизнь, но без срабатываний. Срок считается в часах, ровно как
  * в JavaScript (`DEMO_MS` в `src/domain/access.js`) — иначе интерфейс и
  * движок разошлись бы на границе месяца и в разных часовых поясах.
  */
 public static final long DEMO_MS=3L*86400000L;
 /**
  * Номер демо-схемы. Должен совпадать с DEMO_VERSION в
  * `src/domain/access.js`, иначе интерфейс и движок разойдутся в том,
  * когда приложение должно замолчать.
  */
 public static final int DEMO_VERSION=1;
 /** Конец срока по началу: чистый расчёт, его проверяет JVM-тест. */
 public static long demoEndsAt(long start){return start+DEMO_MS;}
 /**
  * Идёт ли демонстрационный срок.
  *
  * В обычной сборке срока нет вовсе: `demoActiveFor` возвращает «звенит»,
  * не глядя на даты. Решение вынесено в чистую функцию с явным признаком
  * сборки — иначе проверить его JVM-тестом нельзя: BuildConfig в тесте один,
  * а нужны оба варианта.
  *
  * Запись о начале ещё не создана (start<=0) — считаем, что срок идёт: иначе
  * на самой первой секунде после установки напоминание молчало бы.
  * Срок считается строго по часам и только вперёд: перевод даты на телефоне
  * назад срок не возвращает, потому что начало уже записано в базе.
  */
 public static boolean demoActiveAt(long start,long now){return start<=0||demoEndsAt(start)>now;}
 /**
  * Признак демонстрационной сборки. Проставляется ключом `-PdemoApp` при сборке
  * (см. `buildConfigField "DEMO_BUILD"` в `android/app/build.gradle`).
  */
 public static final boolean DEMO_BUILD=ru.voicereminder.app.BuildConfig.DEMO_BUILD;
 /**
  * Молчит ли напоминание из-за срока.
  *
  * Единственное место, где срок превращается в решение. Обычная сборка сюда
  * признак сборки передаёт `false` — тогда срок не учитывается совсем, и
  * напоминания звонят всегда.
  */
 public static boolean demoActiveFor(boolean demoBuild,long start,long now){return !demoBuild||demoActiveAt(start,now);}
 public synchronized JSONObject access(){JSONObject a=meta("access");try{
  // Обычная сборка: срока нет. Признак noExpiry уходит в интерфейс — по нему
  // он и рисует «срок не ограничен» вместо остатка суток. Устаревшая дата
  // окончания из прежней базы стирается, чтобы её не прочитал никто другой.
  if(!DEMO_BUILD){a.put("noExpiry",true);a.remove("trialEndsAt");a.remove("demoVersion");meta("access",a);return a;}
  a.remove("noExpiry");
  // Схема сменилась — срок начинается заново и ровно один раз: номер
  // записывается в базу, и повторный запуск его уже не меняет.
  if(a.optInt("demoVersion",0)!=DEMO_VERSION){a.put("trialStartedAt",System.currentTimeMillis());a.put("demoVersion",DEMO_VERSION);}
  long start=a.optLong("trialStartedAt",0);if(start<=0){start=System.currentTimeMillis();a.put("trialStartedAt",start);}
  a.put("trialEndsAt",demoEndsAt(start));meta("access",a);
 }catch(Exception e){diagnostic("Ошибка пробного периода: "+e.getMessage());}return a;}
 /** Молчит ли напоминание из-за срока сейчас. Единственное место, где это решается. */
 public synchronized boolean demoActive(){return demoActiveFor(DEMO_BUILD,access().optLong("trialStartedAt",0),System.currentTimeMillis());}
 public synchronized JSONObject state(){JSONObject result=new JSONObject();try{result.put("reminders",all("rules"));result.put("events",all("events"));result.put("fired",fired());result.put("settings",meta("settings"));result.put("quota",quota());result.put("access",access());result.put("errors",meta("diagnostic"));JSONObject recovery=meta("restoreStatus");JSONObject boot=meta("bootSignal");int currentBoot=bootCount();recovery.put("bootConfirmed",currentBoot>=0&&boot.optInt("bootCount",-2)==currentBoot).put("bootReceivedAt",boot.optLong("receivedAt",0)).put("currentBootCount",currentBoot).put("appVersion",ru.voicereminder.app.BuildConfig.VERSION_NAME);recovery.put("bootRestore",meta("bootRestoreStatus"));result.put("recovery",recovery);}catch(Exception ignored){}return result;}
 /**
  * Дни, в которые напоминание уже прозвучало: { "2026-11-26": ["id@время", …] }.
  *
  * Хранится отдельно от events намеренно. events удаляются вместе с правилом,
  * а прозвучавшее напоминание — это уже израсходованное место в дне. Если бы
  * отметка исчезала вместе с правилом, предел в три напоминания обходился бы
  * в два нажатия: поставить, дождаться, удалить.
  */
 public synchronized JSONObject fired(){return meta("fired");}
 /** Отмечает, что напоминание с этим id прозвучало в день его запуска. */
 public synchronized void markFired(String id,long scheduledAt){
  try{
   String day=LocalDate.ofInstant(Instant.ofEpochMilli(scheduledAt),ZoneId.systemDefault()).toString();
   JSONObject fired=meta("fired");
   JSONArray list=fired.optJSONArray(day);
   if(list==null)list=new JSONArray();
   boolean known=false;
   for(int i=0;i<list.length();i++)if(id.equals(list.optString(i)))known=true;
   if(!known)list.put(id);
   fired.put(day,list);
   // Храним только последние две недели: предел считается по текущему дню,
   // а бесконечно копить историю срабатываний незачем.
   String edge=LocalDate.now().minusDays(14).toString();
   Iterator<String> keys=fired.keys();
   List<String> stale=new ArrayList<>();
   while(keys.hasNext()){String key=keys.next();if(key.compareTo(edge)<0)stale.add(key);}
   for(String key:stale)fired.remove(key);
   meta("fired",fired);
  }catch(Exception ignored){}
 }
 public synchronized void removeRule(String id){getWritableDatabase().delete("rules","rid=?",new String[]{id});JSONArray events=all("events");for(int i=0;i<events.length();i++){JSONObject e=events.optJSONObject(i);if(e.optString("reminderId").equals(id))getWritableDatabase().delete("events","eid=?",new String[]{e.optString("id")});}}
 /**
  * Убирает старые записи о срабатываниях.
  *
  * Подтверждённое срабатывание раньше оставалось в базе навсегда: удалялось
  * оно только вместе с правилом. Приложение с годами накапливало тысячи
  * записей, а state() отдавал их целиком в JS каждые полторы секунды.
  * Здесь остаются только недавние (их видно в календаре) и все живые —
  * звонящие, ждущие реакции и отложенные: их трогать нельзя.
  */
 public synchronized int pruneEvents(int keepDays){
  long edge=System.currentTimeMillis()-Math.max(1,keepDays)*86400000L;
  int removed=0;
  JSONArray events=all("events");
  for(int i=0;i<events.length();i++){
   JSONObject e=events.optJSONObject(i);if(e==null)continue;
   String state=e.optString("state");
   // Живые срабатывания не трогаем никогда: это текущий звонок или
   // отложенное напоминание, которое ещё должно прозвучать.
   if(!state.equals("acknowledged"))continue;
   long at=e.optLong("scheduledAt",0);
   if(at<=0||at>=edge)continue;
   try{getWritableDatabase().delete("events","eid=?",new String[]{e.optString("id")});removed++;}
   catch(Exception ignored){}
  }
  return removed;
 }
 private int bootCount(){try{return android.provider.Settings.Global.getInt(context.getContentResolver(),android.provider.Settings.Global.BOOT_COUNT);}catch(Exception ex){return -1;}}
 public synchronized void writeRestoreStatus(JSONObject status)throws JSONException{meta("restoreStatus",status);if(Intent.ACTION_BOOT_COMPLETED.equals(status.optString("source")))meta("bootRestoreStatus",status);}
 public synchronized void recordRestoreSignal(String action)throws JSONException{if(Intent.ACTION_BOOT_COMPLETED.equals(action))meta("bootSignal",new JSONObject().put("bootCount",bootCount()).put("receivedAt",System.currentTimeMillis()));}
 public synchronized void diagnostic(String message){JSONObject j=new JSONObject();try{j.put("message",message);j.put("at",System.currentTimeMillis());meta("diagnostic",j);}catch(Exception ignored){}}
}
