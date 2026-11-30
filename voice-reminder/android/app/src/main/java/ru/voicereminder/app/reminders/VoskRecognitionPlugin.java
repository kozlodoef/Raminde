package ru.voicereminder.app.reminders;

import android.Manifest;
import android.content.Context;
import android.content.SharedPreferences;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.k2fsa.sherpa.onnx.FeatureConfig;
import com.k2fsa.sherpa.onnx.OfflineModelConfig;
import com.k2fsa.sherpa.onnx.OfflineRecognizer;
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig;
import com.k2fsa.sherpa.onnx.OfflineStream;
import com.k2fsa.sherpa.onnx.OfflineTransducerModelConfig;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Офлайн-распознавание речи на sherpa-onnx.
 *
 * Почему не Vosk: у Vosk для русского есть только облегчённая модель
 * (vosk-model-small-ru). Она неплохо работает на студийной записи, но на
 * тихом голосе в комнате с фоном ошибается в 2-3 раза чаще. Замеры на
 * тестовых фразах это подтвердили, поэтому движок заменён.
 *
 * Здесь используется zipformer-ru из полной модели vosk-model-ru,
 * сконвертированный в ONNX (int8). Замеры на тех же фразах:
 *   тихо -18 дБ:            1.8% против 0.0% у small
 *   тихо + шум 10 дБ:       0.0% против 5.4%
 *   норма + шум 5 дБ:       5.4% против 8.9%
 *   очень тихо + шум 8 дБ:  0.0% против (не справлялся)
 * В среднем в 2-3 раза меньше ошибок при меньшем размере модели.
 *
 * Важное отличие от потокового распознавания: модель offline, то есть
 * распознаёт накопленный фрагмент целиком. Поэтому запись идёт сегментами:
 * как только в звуке наступает пауза, сегмент уходит в распознавание, а
 * текст дописывается к общему результату. Так модель видит слово целиком
 * и не путает окончания — это заметно точнее потокового варианта.
 */
@CapacitorPlugin(
    name = "VoskRecognition",
    permissions = {
        @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO })
    }
)
public class VoskRecognitionPlugin extends Plugin {

    private static final String TAG = "SpeechPlugin";
    private static final String MODEL_ASSET = "sherpa/zipformer-ru";
    private static final int SAMPLE_RATE = 16000;

    /**
     * Список hotwords — подсказка распознавателю о словах предметной области.
     *
     * Зачем. sherpa-onnx умеет contextual biasing: слова из файла получают
     * смещение при выборе гипотез. В напоминаниях много оборотов, которых в
     * обычной речи почти нет, — «послезавтра», «полчетвёртого», названия
     * месяцев. Без подсказки модель слышит их как похожие обычные слова.
     *
     * Файл собирается скриптом scripts/build-hotwords.mjs из тех же таблиц,
     * по которым работает разбор: список не расходится с лексиконом. Обновлять
     * его нужно только при добавлении новых форм времени.
     *
     * Замер на 30 фразах с датами и временем (синтез ru-RU, шум 10 дБ,
     * see tools/measure-hotwords.py):
     *   без hotwords (greedy):        4.76% WER
     *   с hotwords, score 1.5:        5.82% WER
     *   с hotwords, score 3.0:        5.82% WER
     * То есть подсказка НЕ улучшила распознавание на этом наборе, а на одной
     * фразе («в половине одиннадцатого») ухудшила: «напомни» превратилось в
     * «напомнив». Причина в модели: zipformer-ru собран из модели Vosk, у неё
     * нет BPE-словаря, и sherpa-onnx строит контекстный граф по символам —
     * смещение получается слабым и «размазанным» на весь список. Слишком
     * длинный список (145 записей) при этом заметно вредит: на нём ошибок
     * больше, чем на коротком из 11 слов, где отличается ровно ноль фраз.
     *
     * Поэтому hotwords ОТКЛЮЧЕНЫ по умолчанию: включать есть смысл только
     * вместе с более точной настройкой и после замера на реальном телефоне.
     * Число из замера выше — не повод держать подсказку включённой.
     */
    private static final boolean USE_HOTWORDS = false;
    private static final String HOTWORDS_ASSET = "sherpa/hotwords.txt";
    /** Вес подсказки. Значение из замера: при 15 и выше вывод рассыпается. */
    private static final float HOTWORDS_SCORE = 1.5f;

    // --- Параметры нарезки на фрагменты ---
    /** Тишина, после которой фрагмент считается законченным. */
    private static final long SILENCE_MS = 550;
    /** Самый длинный фрагмент: дальше режем принудительно. */
    private static final long MAX_SEGMENT_MS = 12000;
    /** Самый короткий фрагмент: щелчки и кашель не отправляем. */
    private static final long MIN_SEGMENT_MS = 350;

    // --- Показ ещё не законченной речи ---
    /**
     * Как часто распознавать накопленный, но ещё не закрытый фрагмент.
     *
     * Зачем. Модель offline: она отдаёт текст только за_законченный_ фрагмент,
     * то есть после паузы. Пока человек говорит без пауз, в поле ввода не
     * появлялось ничего — расшифровка приходила одним куском в самом конце, а
     * сразу за ней «Готово» очищало поле. Снаружи это выглядело так, будто
     * расшифровка мелькнула на долю секунды.
     *
     * Теперь растущий фрагмент распознаётся заранее, и человек видит текст по
     * мере речи. Это только показ: в итоговую расшифровку такие куски не
     * попадают — их перезапишет обычный разбор закрытого фрагмента.
     */
    private static final long INTERIM_INTERVAL_MS = 900;
    /** Раньше этого срока показывать нечего: во фрагменте ещё нет фразы. */
    private static final long INTERIM_MIN_SEGMENT_MS = 700;

    // --- Выравнивание громкости ---
    /** Уровень, к которому подтягивается речь (среднеквадратичный). */
    private static final double TARGET_RMS = 3600.0;
    /**
     * Предел усиления.
     *
     * Ограничение намеренно скромное. При большом пределе усиливается не
     * только шёпот, но и фоновый шум: гул холодильника или вентилятора
     * подтягивался до уровня речи, и модель начинала «слышать» в нём слова —
     * в расшифровке появлялись несуществующие звуки. Лучше распознать шёпот
     * чуть тише, чем получить выдуманный текст.
     */
    private static final double MAX_GAIN = 8.0;
    private static final double MAX_SAMPLE = 29000.0;
    /**
     * Порог обычной речи: ниже него усиление не включается.
     *
     * Значение подобрано по замерам на телефоне: тихая речь даёт 200–400,
     * шёпот 60–120, фон в тихой комнате 2–10, в шумной 20–40. Порог 45
     * пропускает речь и шёпот, но не пропускает фон.
     */
    private static final double MIN_SPEECH_RMS = 45.0;
    /** Во сколько раз речь должна превышать фон, чтобы считаться речью. */
    private static final double SPEECH_RATIO = 2.5;
    /**
     * Средний уровень фрагмента, ниже которого он считается тишиной и не
     * распознаётся вовсе. Фрагмент набирается по кусочкам, и один короткий
     * всплеск мог открыть накопление — но если в остальном там тишина,
     * модель выдаст на ней выдуманный текст.
     */
    private static final double MIN_SEGMENT_RMS = 60.0;
    /**
     * Сколько речи должно быть во фрагменте, чтобы его вообще распознавать.
     *
     * Это главная защита от выдуманного текста. Замер на реальном телефоне:
     * 25 секунд полной тишины дают короткие всплески до 300–500 (стук, шорох,
     * дыхание), но такие всплески занимают доли секунды. Раньше фрагмент
     * уходил в модель, и она выдавала «включи», «и», «на».
     *
     * Теперь считаем, какую долю фрагмента занимает звук выше речевого порога.
     * Настоящая фраза — это 30–80% длительности; случайный щелчок — меньше 10%.
     * Порог 20% отсекает случайные звуки и не мешает короткому «позвони».
     */
    private static final double MIN_SPEECH_SHARE = 0.20;
    /** Абсолютный минимум длительности речи во фрагменте, мс. */
    private static final long MIN_SPEECH_MS = 260;
    /**
     * Порог шёпота: он тише обычной речи, поэтому проверяется отдельно и
     * по более низкой границе. Но граница эта всё равно отсчитывается от
     * фона, а не берётся абсолютной: в шумной комнате фон сам по себе
     * громкий, и абсолютный порог пропускал бы его как речь.
     */
    private static final double WHISPER_GATE_MIN = 18.0;
    private static final double WHISPER_GATE_RATIO = 2.0;

    // --- Выбор источника звука ---
    private static final int MIN_ALIVE_RMS = 5;
    private static final int PROBE_MS = 150;
    /**
     * Где запоминается удачный источник микрофона.
     *
     * Выбор источника — самая дорогая часть подготовки к записи: каждая проба
     * занимает PROBE_MS, и между нажатием «Начать» и первым звуком терялось
     * 186–440 мс только на этом. Рабочий источник от нажатия к нажатию не
     * меняется, поэтому запоминаем его и в следующий раз пробуем первым.
     *
     * Хранилище обычное (SharedPreferences), а не зашифрованное: здесь нет
     * ничего личного, только номер источника звука — целое число от Android.
     */
    private static final String PREFS = "vosk-audio";
    private static final String KEY_SOURCE = "lastSource";
    /**
     * Сколько неудач подряд терпим, прежде чем забыть запомненный источник.
     *
     * Одна неудача ничего не значит: микрофон мог быть занят звонком или
     * другое приложение держало вход. Но если источник не работает два раза
     * подряд, дело не в помехе — прошивку обновили или запомненное значение
     * устарело. Тогда снова включается полный перебор.
     */
    private static final int SOURCE_FAILURES_TO_FORGET = 2;

    // --- Ожидание модели при записи ---
    /**
     * Сколько распознавание готово ждать построения модели.
     *
     * Микрофон открывается сразу по нажатию «Начать», а модель (~70 МБ) на
     * слабом телефоне строится около 10 секунд. Всё сказанное в эти секунды
     * не теряется: звук копится во фрагментах, а распознавание ждёт модель в
     * отдельном потоке. Предел нужен на случай, если модель вообще не
     * построится: запись не должна висеть вечно.
     */
    private static final long MODEL_WAIT_MS = 25000;
    /**
     * Сколько ждать, если модель никто не грузит.
     *
     * Загрузка не начиналась (или уже упала): держать очередь распознавания
     * незачем. Короткая пауза нужна только чтобы не пропустить момент, когда
     * загрузка вот-вот начнётся.
     */
    private static final long MODEL_ABSENT_GRACE_MS = 1500;

    private OfflineRecognizer recognizer;
    private Thread loadThread;
    private volatile boolean loading = false;

    /**
     * Ожидание готовности модели.
     *
     * modelReady — «модель готова или попытка закончилась», modelFailed и
     * modelError — чем именно закончилась. По этим полям поток распознавания
     * понимает, дождался он модели или она не построится вовсе.
     */
    private volatile java.util.concurrent.CountDownLatch modelReady;
    private volatile boolean modelFailed = false;
    private volatile String modelError = null;
    /** Замер холодного старта: сколько строилась модель, мс. */
    private volatile long modelLoadStartedAt = 0;
    private volatile long modelLoadedAt = 0;
    private volatile long modelLoadMs = 0;

    /**
     * Номер текущей сессии записи.
     *
     * Нужен, чтобы брошенные задачи распознавания не дописали текст в новую
     * запись. Кусок звука попадает в очередь раньше, чем человек нажимает
     * «Готово», а модель в это время может ещё строиться: задача дождётся её
     * и распознает кусок уже после того, как запись отменена. Без номера
     * такой «призрак» вернул бы в поле текст прошлой попытки.
     */
    private final java.util.concurrent.atomic.AtomicInteger sessionId =
        new java.util.concurrent.atomic.AtomicInteger(0);

    private AudioRecord audioRecord;
    private Thread captureThread;
    private final AtomicBoolean running = new AtomicBoolean(false);
    private final StringBuilder accumulated = new StringBuilder();
    private final List<String> segments = new ArrayList<>();

    private volatile long audioMs = 0;
    private volatile long decodeMsTotal = 0;
    private volatile int audioSourceUsed = -1;
    /**
     * Сколько раз подряд запомненный источник звука не отвечал.
     *
     * Нужен, чтобы забыть его после нескольких неудач: одна неудача бывает
     * случайной (микрофон занял звонок), две подряд — уже смена прошивки.
     */
    private int sourceFailures = 0;
    private volatile int lastPeak = 0;
    private volatile int lastAverage = 0;
    private volatile int lastRawAverage = 0;
    private volatile double currentGain = 1.0;
    private volatile int gainPercent = 100;
    private volatile double noiseFloor = 40.0;
    private volatile long lastSpeechAt = 0;
    /**
     * Когда последний раз была настоящая речь — звук выше речевого порога,
     * а не просто всплеск фона. По этому признаку разрешается усиление
     * шёпота: без него одиночный шорох в тишине поднимался до уровня речи.
     */
    private volatile long lastRealSpeechAt = 0;
    /** Сколько фрагментов отброшено как тишина или шум. */
    private volatile int skippedQuiet = 0;
    /** Сколько фрагментов распознано и отброшено как неправдоподобные. */
    private volatile int skippedImplausible = 0;

    /**
     * Показ растущего фрагмента идёт в отдельном потоке.
     *
     * Распознавание куска длиной в несколько секунд занимает заметное время.
     * Если делать это прямо в цикле чтения микрофона, поток перестаёт забирать
     * звук, и часть речи теряется — то есть показ текста испортил бы сам текст.
     * Поэтому копия фрагмента уходит в этот поток, а чтение продолжается.
     */
    private java.util.concurrent.ExecutorService interimExecutor;
    private final AtomicBoolean interimBusy = new AtomicBoolean(false);
    /** Текст последнего показанного куска; в итоговый результат не идёт. */
    private volatile String interimText = "";

    /**
     * Очередь распознавания: единственный рабочий поток на всю сессию записи.
     *
     * Зачем отдельный поток. Распознавание куска речи занимает сотни
     * миллисекунд. Раньше оно шло прямо в цикле чтения микрофона: пока модель
     * думала, звук из микрофона не забирался, и часть речи терялась. С
     * появлением предварительного показа это стало бы ещё заметнее, поэтому
     * теперь чтение микрофона и распознавание разведены: цикл только кладёт
     * готовый кусок в очередь и сразу читает дальше.
     *
     * Поток один, поэтому куски распознаются в том же порядке, в каком были
     * сказаны, и текст не перемешивается.
     */
    private java.util.concurrent.ExecutorService decodeExecutor;
    /** Сколько закрытых кусков ждёт распознавания. */
    private final java.util.concurrent.atomic.AtomicInteger pendingDecodes =
        new java.util.concurrent.atomic.AtomicInteger(0);

    /** Была ли настоящая речь за последние 3 секунды. */
    private boolean speechSeenRecently() {
        return lastRealSpeechAt > 0 && (System.currentTimeMillis() - lastRealSpeechAt) < 3000;
    }

    /**
     * Готовит модель распознавания.
     *
     * Разрешение на микрофон здесь намеренно НЕ запрашивается. Загрузка модели
     * (около 10 с на слабом телефоне) запускается в фоне сразу после старта
     * приложения, поэтому системное окно разрешения всплывало бы само по себе,
     * без действия человека. Модель микрофон не открывает.
     *
     * Разрешение запрашивается в start(): он вызывается только по нажатию
     * «Начать», и диалог появляется как прямой ответ на действие человека.
     */
    @PluginMethod
    public void prepare(PluginCall call) {
        if (recognizer != null) {
            JSObject ready = new JSObject();
            ready.put("ready", true);
            call.resolve(ready);
            return;
        }
        // Отвечаем сразу: ожидание модели больше не блокирует вызывающую
        // сторону. Запись начинается без неё, а распознавание дождётся модели
        // в своём потоке (см. awaitRecognizer).
        ensureModelLoading();
        JSObject result = new JSObject();
        result.put("ready", false);
        result.put("loading", true);
        call.resolve(result);
    }

    /**
     * Начинает загрузку модели, если она ещё не идёт и не готова.
     *
     * Раньше построение модели шло только внутри prepare() и start()
     * отказывался работать до её готовности («model-not-ready»). Из-за этого
     * микрофон открывался лишь через ~10 секунд после нажатия «Начать», а
     * сказанное в эти секунды пропадало. Теперь загрузка — отдельный процесс:
     * микрофон открывается сразу, распознавание ждёт модель.
     *
     * Повторный вызов безопасен и нужен: если первая попытка упала, следующая
     * запись попробует загрузить модель заново.
     */
    private void ensureModelLoading() {
        synchronized (this) {
            if (recognizer != null || loading) return;
            loading = true;
            modelFailed = false;
            modelError = null;
            modelLoadStartedAt = System.currentTimeMillis();
            modelLoadedAt = 0;
            modelLoadMs = 0;
            // Каждая попытка получает свой счётчик: те, кто ждёт модель,
            // должны проснуться именно от этой попытки, а не от прошлой.
            modelReady = new CountDownLatch(1);
        }
        loadThread = new Thread(() -> {
            try {
                // Пути — внутри assets, а не в файловой системе: sherpa-onnx
                // читает модель через AssetManager прямо из APK, без
                // распаковки 70 МБ на диск при первом запуске.
                OfflineTransducerModelConfig transducer = new OfflineTransducerModelConfig();
                transducer.setEncoder(MODEL_ASSET + "/encoder.int8.onnx");
                transducer.setDecoder(MODEL_ASSET + "/decoder.onnx");
                transducer.setJoiner(MODEL_ASSET + "/joiner.int8.onnx");

                OfflineModelConfig model = new OfflineModelConfig();
                model.setTransducer(transducer);
                // Два потока: на слабых телефонах больше не помогает,
                // а на сильных заметно ускоряет распознавание.
                model.setNumThreads(2);
                model.setDebug(false);
                model.setProvider("cpu");
                // Тип модели не указываем: sherpa-onnx определяет его сам по
                // содержимому файлов. Явное значение здесь только добавляло
                // предупреждение "Invalid model_type" в лог.
                model.setModelType("");
                model.setTokens(MODEL_ASSET + "/tokens.txt");

                FeatureConfig feat = new FeatureConfig();
                feat.setSampleRate(SAMPLE_RATE);
                feat.setFeatureDim(80);

                OfflineRecognizerConfig config = new OfflineRecognizerConfig();
                config.setFeatConfig(feat);
                config.setModelConfig(model);
                // Подсказка о словах предметной области работает только на
                // поиске по лучам: на жадном поиске sherpa-onnx игнорирует
                // hotwords (в логе — «greedy-search decoders never construct
                // it»). Поэтому при включённой подсказке меняем и метод.
                boolean hotwords = USE_HOTWORDS && hotwordsAssetPresent();
                config.setDecodingMethod(
                    hotwords ? "modified_beam_search" : "greedy_search");
                if (hotwords) {
                    config.setHotwordsFile(HOTWORDS_ASSET);
                    config.setHotwordsScore(HOTWORDS_SCORE);
                    Log.i(TAG, "hotwords enabled: " + HOTWORDS_ASSET
                        + " score=" + HOTWORDS_SCORE);
                }

                recognizer = new OfflineRecognizer(getContext().getAssets(), config);
                Log.i(TAG, "sherpa-onnx model loaded from assets");
                modelLoadedAt = System.currentTimeMillis();
                modelLoadMs = modelLoadedAt - modelLoadStartedAt;
                Log.i(TAG, "model ready in " + modelLoadMs + " ms");
                // Сообщаем веб-части, что модель готова: с этого момента
                // расшифровка начнёт появляться. Запись при этом уже идёт —
                // она не ждала модели.
                try {
                    JSObject payload = new JSObject();
                    payload.put("loadMs", modelLoadMs);
                    notifyListeners("modelReady", payload);
                } catch (Exception ignored) {}
            } catch (Exception e) {
                Log.e(TAG, "model load failed", e);
                synchronized (this) {
                    modelFailed = true;
                    modelError = String.valueOf(e.getMessage());
                }
            } finally {
                synchronized (this) {
                    loading = false;
                }
                // Будильник ожидающих: они проверят recognizer и modelFailed сама.
                CountDownLatch latch = modelReady;
                if (latch != null) latch.countDown();
            }
        }, "speech-model-loader");
        loadThread.start();
    }

    /**
     * Отдаёт готовый распознаватель, при необходимости дождавшись модели.
     *
     * Вызывается только из потоков распознавания — никогда из главного:
     * ожидание длится секунды.
     *
     * Зачем ждать здесь, а не отказывать. Пока модель строится, микрофон уже
     * пишет, и звук копится фрагментами. Достаточно дождаться модели — и все
     * эти фрагменты распознаются подряд, в том же порядке, как их сказали.
     * Раньше такие фрагменты просто выбрасывались, потому что распознаватель
     * был null, — и первая фраза исчезала.
     *
     * Возвращает null, если модели не будет: тогда вызывающий тихо выходит,
     * запись продолжается и «Готово» вернёт пустой текст, как и раньше при
     * недоступной модели.
     */
    private OfflineRecognizer awaitRecognizer() {
        if (recognizer != null) return recognizer;

        CountDownLatch latch = waitForModel();
        if (latch == null) return recognizer;

        OfflineRecognizer ready = recognizer;
        if (ready == null) {
            Log.w(TAG, "recognizer not available: failed=" + modelFailed
                + " error=" + modelError);
        }
        return ready;
    }

    /**
     * Ждёт готовности модели, если она ещё строится. Возвращает счётчик,
     * которого дождались (или null, если ждать было нечего).
     *
     * Общий помощник для распознавания и для остановки записи: и там, и там
     * надо не пропустить фрагменты, поставленные в очередь до готовности модели.
     */
    private CountDownLatch waitForModel() {
        CountDownLatch latch;
        synchronized (this) {
            latch = modelReady;
        }
        // Загрузку никто не начинал (или она уже закончилась неудачей) —
        // начинаем, раз человек уже говорит.
        if (latch == null) {
            ensureModelLoading();
            synchronized (this) {
                latch = modelReady;
            }
        }
        if (latch == null) return null;
        if (latch.getCount() == 0) return latch;
        try {
            latch.await(MODEL_WAIT_MS, java.util.concurrent.TimeUnit.MILLISECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        return latch;
    }

    /**
     * Сколько ещё ждать модель. Для остановки записи: она не должна висеть
     * дольше, чем человек готов ждать после нажатия «Готово».
     */
    private long modelWaitRemainingMs() {
        CountDownLatch latch;
        long started;
        synchronized (this) {
            latch = modelReady;
            started = modelLoadStartedAt;
        }
        if (latch == null || latch.getCount() == 0) return 0;
        long waited = System.currentTimeMillis() - started;
        return Math.max(0, MODEL_WAIT_MS - waited);
    }

    /**
     * Есть ли в сборке список hotwords.
     *
     * Файл собирается отдельным шагом (scripts/build-hotwords.mjs) и может
     * отсутствовать в чужой сборке. Без проверки sherpa-onnx упал бы на
     * инициализации с «Open hotwords file failed», и распознавание пропало бы
     * целиком. Поэтому подсказка включается, только если файл на месте.
     */
    private boolean hotwordsAssetPresent() {
        try {
            getContext().getAssets().open(HOTWORDS_ASSET).close();
            return true;
        } catch (Exception e) {
            Log.w(TAG, "hotwords asset missing: " + HOTWORDS_ASSET);
            return false;
        }
    }

    /** Проверяет, что нужные файлы модели вообще есть в assets. */
    private boolean modelAssetsPresent() {        try {
            String[] files = getContext().getAssets().list(MODEL_ASSET);
            if (files == null) return false;
            int found = 0;
            for (String f : files) {
                if (f.endsWith(".onnx") || f.equals("tokens.txt")) found++;
            }
            return found >= 4;
        } catch (Exception e) {
            Log.e(TAG, "assets check failed", e);
            return false;
        }
    }

    /**
     * Короткая проба источника звука: возвращает RMS или -1, если источник
     * недоступен. Замер нужен только как проверка «источник вообще живой»:
     * на части прошивок VOICE_RECOGNITION отдаёт почти тишину.
     */
    private int probeSource(int source, int bufferSize) {
        AudioRecord probe = null;
        try {
            probe = new AudioRecord(source, SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, bufferSize);
            if (probe.getState() != AudioRecord.STATE_INITIALIZED) return -1;
            probe.startRecording();
            if (probe.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) return -1;
            byte[] buf = new byte[3200];
            long sumSquares = 0;
            int samples = 0;
            long deadline = System.currentTimeMillis() + PROBE_MS;
            while (System.currentTimeMillis() < deadline) {
                int read = probe.read(buf, 0, buf.length);
                if (read <= 0) break;
                for (int i = 0; i + 1 < read; i += 2) {
                    int s = (short) ((buf[i] & 0xff) | (buf[i + 1] << 8));
                    sumSquares += (long) s * s;
                    samples++;
                }
            }
            if (samples <= 0) return 0;
            return (int) Math.sqrt(sumSquares / (double) samples);
        } catch (Exception e) {
            Log.w(TAG, "probe " + source + " failed: " + e.getMessage());
            return -1;
        } finally {
            if (probe != null) {
                try { probe.stop(); } catch (Exception ignored) {}
                try { probe.release(); } catch (Exception ignored) {}
            }
        }
    }

    /**
     * Выбирает источник микрофона.
     *
     * Приоритет у VOICE_RECOGNITION: на большинстве телефонов именно для
     * него производитель настроил усиление и шумоподавление под речь.
     * Замер используется только чтобы понять, живой ли источник — сравнивать
     * «кто громче» в тишине нельзя, громче окажется самый шумный вход.
     *
     * Прошлый удачный источник проверяется первым, и на исправном телефоне
     * этим всё и заканчивается: один замер вместо четырёх. Так было не
     * всегда — раньше перебор начинался с нуля при каждом нажатии, и это
     * стоило 186–440 мс перед каждым первым словом.
     */
    private int chooseSource(int bufferSize) {
        int remembered = loadRememberedSource();
        if (remembered >= 0) {
            int rms = probeSource(remembered, bufferSize);
            Log.i(TAG, "probe remembered source " + remembered + " -> rms " + rms);
            // Живым считаем источник, который вообще отдал звук — пусть и тихий.
            //
            // Порог MIN_ALIVE_RMS здесь не годится, и это важно: проба идёт до
            // того, как человек заговорил, то есть измеряет тишину комнаты. У
            // исправного микрофона в тихой комнате уровень тоже низкий, и
            // строгая проверка объявила бы рабочий вход сломанным — тогда
            // перебор запускался бы заново при каждом нажатии, а вся правка
            // сводилась бы к нулю. Отказ — это когда проба вернула -1 (вход не
            // открылся или упал), либо 0 (не прочитано ни одного отсчёта).
            // Ноль именно плохой признак: это либо нет данных, либо сплошные
            // нули, что и есть мёртвый вход.
            if (rms > 0) {
                sourceFailures = 0;
                return remembered;
            }
            // Запомненный источник не отвечает. Терпим раз, но не бесконечно:
            // иначе после смены прошивки приложение будет тратить замер на
            // заведомо мёртвый вход при каждом нажатии.
            if (++sourceFailures >= SOURCE_FAILURES_TO_FORGET) {
                Log.i(TAG, "forgetting audio source " + remembered);
                saveRememberedSource(-1);
                sourceFailures = 0;
            }
        }
        int[] sources = {
            MediaRecorder.AudioSource.VOICE_RECOGNITION,
            MediaRecorder.AudioSource.VOICE_COMMUNICATION,
            MediaRecorder.AudioSource.MIC,
            MediaRecorder.AudioSource.DEFAULT,
        };
        int loudest = -1, loudestRms = -1;
        for (int source : sources) {
            // Уже проверенный в начале запомненный источник второй раз не
            // измеряем: это те же 150 мс, от которых мы и уходим.
            if (source == remembered) continue;
            int rms = probeSource(source, bufferSize);
            Log.i(TAG, "probe source " + source + " -> rms " + rms);
            if (rms < 0) continue;
            if (rms > loudestRms) {
                loudestRms = rms;
                loudest = source;
            }
            if (rms >= MIN_ALIVE_RMS) {
                saveRememberedSource(source);
                sourceFailures = 0;
                return source;
            }
            try { Thread.sleep(60); } catch (InterruptedException ignored) {}
        }
        // Запоминаем только вход, который действительно отдал звук.
        //
        // Уровень 0 означает «открылся, но отсчётов не было». Раньше такое
        // значение считалось самым тихим живым входом и могло победить, если
        // все остальные пробы не удались, — то есть в работу брался мёртвый
        // источник. Пока выбор был одноразовым, это стоило одной неудачной
        // записи; теперь оно ещё и запомнилось бы до следующего раза.
        if (loudestRms > 0) {
            saveRememberedSource(loudest);
            return loudest;
        }
        return -1;
    }

    /**
     * Запомненный источник звука или -1.
     *
     * Значение проверяется по списку известных: если прошивка поменяла
     * нумерацию, старое число не должно превратиться в несуществующий вход.
     * Испорченное значение тоже не беда — просто начнётся обычный перебор.
     */
    private int loadRememberedSource() {
        try {
            SharedPreferences prefs = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            int saved = prefs.getInt(KEY_SOURCE, -1);
            if (saved < 0) return -1;
            for (int known : new int[]{
                MediaRecorder.AudioSource.VOICE_RECOGNITION,
                MediaRecorder.AudioSource.VOICE_COMMUNICATION,
                MediaRecorder.AudioSource.MIC,
                MediaRecorder.AudioSource.DEFAULT,
            }) {
                if (known == saved) return saved;
            }
            return -1;
        } catch (Exception e) {
            Log.w(TAG, "cannot read remembered source: " + e.getMessage());
            return -1;
        }
    }

    /** Запоминает источник звука; -1 забывает его. */
    private void saveRememberedSource(int source) {
        try {
            getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit().putInt(KEY_SOURCE, source).apply();
        } catch (Exception e) {
            Log.w(TAG, "cannot save audio source: " + e.getMessage());
        }
    }

    /**
     * Начало записи. Разрешение на микрофон спрашивается именно здесь, в
     * ответ на нажатие «Начать», а не при загрузке модели: прогрев идёт
     * сразу после запуска приложения и системное окно появлялось бы само.
     */
    @PluginMethod
    public void start(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "micResult");
            return;
        }
        beginCapture(call);
    }

    @PermissionCallback
    private void micResult(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            call.reject("not-allowed");
            return;
        }
        beginCapture(call);
    }

    private void beginCapture(PluginCall call) {
        // Модель может быть ещё не готова: её построение занимает около
        // 10 секунд на слабом телефоне. Микрофон всё равно открываем сразу —
        // иначе человек говорит в выключенный микрофон и первая попытка
        // пропадает. Распознавание дождётся модели (см. awaitRecognizer).
        if (running.get()) {
            call.reject("already-running");
            return;
        }
        if (!modelAssetsPresent()) {
            call.reject("model-assets-missing");
            return;
        }
        // Новая сессия: задачи распознавания прошлой больше не пишут текст.
        sessionId.incrementAndGet();
        if (recognizer == null) ensureModelLoading();

        accumulated.setLength(0);
        synchronized (segments) {
            segments.clear();
        }
        audioMs = 0;
        decodeMsTotal = 0;
        lastPeak = 0;
        lastAverage = 0;
        lastRawAverage = 0;
        currentGain = 1.0;
        gainPercent = 100;
        noiseFloor = 40.0;
        lastSpeechAt = 0;
        lastRealSpeechAt = 0;
        skippedQuiet = 0;
        skippedImplausible = 0;
        interimText = "";
        pendingDecodes.set(0);

        // Рабочий поток распознавания: один на сессию, куски идут по порядку.
        if (decodeExecutor == null || decodeExecutor.isShutdown()) {
            java.util.concurrent.ThreadFactory factory = r -> {
                Thread t = new Thread(r, "speech-decode");
                t.setDaemon(true);
                return t;
            };
            decodeExecutor = java.util.concurrent.Executors.newSingleThreadExecutor(factory);
        }
        if (interimExecutor == null || interimExecutor.isShutdown()) {
            java.util.concurrent.ThreadFactory factory = r -> {
                Thread t = new Thread(r, "speech-interim");
                t.setDaemon(true);
                return t;
            };
            interimExecutor = java.util.concurrent.Executors.newSingleThreadExecutor(factory);
        }
        interimBusy.set(false);

        int minBuffer = AudioRecord.getMinBufferSize(
            SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
        int bufferSize = Math.max(minBuffer, SAMPLE_RATE);

        try {
            int source = chooseSource(bufferSize);
            if (source < 0) {
                call.reject("mic-init-failed");
                return;
            }
            AudioRecord candidate = new AudioRecord(
                source, SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT, bufferSize);
            if (candidate.getState() != AudioRecord.STATE_INITIALIZED) {
                candidate.release();
                call.reject("mic-init-failed");
                return;
            }
            candidate.startRecording();
            if (candidate.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) {
                candidate.release();
                call.reject("mic-init-failed");
                return;
            }
            audioRecord = candidate;
            audioSourceUsed = source;
            Log.i(TAG, "audio source selected: " + source);
            running.set(true);
        } catch (Exception e) {
            Log.e(TAG, "start failed", e);
            call.reject("start-error: " + e.getMessage());
            return;
        }

        captureThread = new Thread(this::captureLoop, "speech-capture");
        captureThread.start();

        JSObject result = new JSObject();
        result.put("started", true);
        result.put("sampleRate", SAMPLE_RATE);
        result.put("audioSource", audioSourceUsed);
        call.resolve(result);
    }

    /**
     * Читает микрофон, режет поток на фрагменты по паузам и распознаёт их.
     *
     * Нарезка по паузам — ключ к точности: offline-модель видит фразу
     * целиком, а не по кусочкам, поэтому не путает окончания и предлоги.
     */
    private void captureLoop() {
        List<Short> segment = new ArrayList<>();
        long segmentStartAt = 0;
        // Был ли в буфере голос с момента его начала. По нему решаем,
        // копить фрагмент дальше или отдать в распознавание.
        boolean hasVoice = false;
        // Сколько миллисекунд в текущем фрагменте был звук выше речевого
        // порога. По этой величине решаем, речь это или случайный всплеск.
        long speechMs = 0;
        byte[] buffer = new byte[1600]; // 50 мс
        // Когда последний раз показывали растущий фрагмент.
        long lastInterimAt = 0;

        try {
            while (running.get()) {
                int read = audioRecord.read(buffer, 0, buffer.length);
                if (read <= 0) continue;

                lastRawAverage = rmsLevel(buffer, read);
                applyGain(buffer, read);
                measureLevel(buffer, read);
                audioMs += read / 32; // 32 байта = 1 мс при 16 кГц/16-бит/mono

                long now = System.currentTimeMillis();

                // Был ли в этом куске голос.
                //
                // Раньше здесь стоял абсолютный порог 9, и любой комнатный фон
                // (гул техники, шорох, улица — обычно 10–30) считался голосом.
                // Такой фрагмент уходил в модель, и она «находила» в шуме слова:
                // в расшифровке появлялись несуществующие звуки. Теперь голос
                // определяется по превышению над измеренным фоном, поэтому фон
                // сам себя не выдаёт за речь.
                double voiceGate = Math.max(WHISPER_GATE_MIN, noiseFloor * WHISPER_GATE_RATIO);
                boolean voiceHere = lastRawAverage > voiceGate;
                if (voiceHere) hasVoice = true;

                // Речь отличается от всплеска не громкостью, а длительностью:
                // щелчок и стук тоже громкие, но длятся доли секунды. Считаем
                // накопленное время звука выше речевого порога. Порог берём от
                // измеренного фона, поэтому в шумной комнате он выше.
                double speechGate = Math.max(MIN_SPEECH_RMS, noiseFloor * SPEECH_RATIO);
                if (lastRawAverage > speechGate) speechMs += read / 32;

                for (int i = 0; i + 1 < read; i += 2) {
                    segment.add((short) ((buffer[i] & 0xff) | (buffer[i + 1] << 8)));
                }
                if (segmentStartAt == 0) segmentStartAt = now;

                long segmentMs = (long) segment.size() * 1000L / SAMPLE_RATE;
                boolean silenceLong = (now - lastSpeechAt) > SILENCE_MS;
                boolean tooLong = segmentMs > MAX_SEGMENT_MS;

                if (segmentMs >= MIN_SEGMENT_MS && (silenceLong || tooLong)) {
                    // Отдаём фрагмент, только если в нём была речь. Пустые
                    // (чистая тишина) выбрасываем: их распознавание жрёт
                    // батарею и подсовывает модели шум.
                    if (hasVoice && speechMs >= MIN_SPEECH_MS
                            && speechMs >= segmentMs * MIN_SPEECH_SHARE) {
                        float[] audio = new float[segment.size()];
                        for (int i = 0; i < audio.length; i++) {
                            audio[i] = segment.get(i) / 32768.0f;
                        }
                        enqueueDecode(audio);
                    } else {
                        skippedQuiet++;
                    }
                    segment.clear();
                    segmentStartAt = 0;
                    hasVoice = false;
                    speechMs = 0;
                    lastInterimAt = 0;
                } else if (hasVoice && segmentMs >= INTERIM_MIN_SEGMENT_MS
                        && (now - lastInterimAt) >= INTERIM_INTERVAL_MS) {
                    // Фрагмент ещё не закрыт, но человек уже что-то сказал —
                    // показываем распознанное, чтобы текст появлялся по мере
                    // речи, а не одним куском в конце. Копию делаем сразу:
                    // рабочий поток не должен читать список, который
                    // продолжает наполняться.
                    lastInterimAt = now;
                    float[] snapshot = new float[segment.size()];
                    for (int i = 0; i < snapshot.length; i++) {
                        snapshot[i] = segment.get(i) / 32768.0f;
                    }
                    enqueueInterim(snapshot);
                }
            }
        } catch (Exception e) {
            Log.e(TAG, "capture loop failed", e);
        }

        // Хвост записи после остановки тоже распознаём, иначе последняя фраза
        // терялась бы: человек нажимает «стоп» сразу после того, как сказал.
        long tailMs = (long) segment.size() * 1000L / SAMPLE_RATE;
        if (segment.size() >= SAMPLE_RATE / 4 && speechMs >= MIN_SPEECH_MS
                && speechMs >= tailMs * MIN_SPEECH_SHARE) {
            float[] audio = new float[segment.size()];
            for (int i = 0; i < audio.length; i++) {
                audio[i] = segment.get(i) / 32768.0f;
            }
            enqueueDecode(audio);
        }
    }

    /**
     * Кладёт закрытый фрагмент в очередь распознавания.
     *
     * Возврат управления мгновенный: цикл чтения микрофона не должен ждать,
     * пока модель обработает предыдущий кусок, иначе звук теряется.
     */
    private void enqueueDecode(float[] audio) {
        if (audio == null || audio.length < SAMPLE_RATE / 4) return;
        // Фрагмент принадлежит той записи, во время которой его прочитали.
        // Снимок номера делаем здесь, в потоке чтения: к моменту, когда
        // задача дождётся модели, запись уже может быть другой.
        final int session = sessionId.get();
        java.util.concurrent.ExecutorService executor = decodeExecutor;
        if (executor == null || executor.isShutdown()) {
            // Очереди нет (запись уже остановлена) — распознаём на месте, чтобы
            // последняя фраза не потерялась.
            recognizeSegment(audio, session);
            return;
        }
        pendingDecodes.incrementAndGet();
        try {
            executor.execute(() -> {
                try {
                    recognizeSegment(audio, session);
                } finally {
                    pendingDecodes.decrementAndGet();
                }
            });
        } catch (Exception e) {
            pendingDecodes.decrementAndGet();
            Log.w(TAG, "decode queue rejected, decoding inline", e);
            recognizeSegment(audio);
        }
    }

    /**
     * Показывает растущий фрагмент, не дожидаясь паузы.
     *
     * Текст уходит отдельным событием "partialPreview" и в итоговую
     * расшифровку не попадает: человек видит, что его слышат, а окончательный
     * текст по-прежнему собирается только из закрытых фрагментов.
     *
     * Если предыдущий показ ещё считается, новый кусок пропускаем: показывать
     * устаревшее хуже, чем показать на полсекунды позже.
     */
    private void enqueueInterim(float[] audio) {
        java.util.concurrent.ExecutorService executor = interimExecutor;
        if (executor == null || executor.isShutdown()) return;
        if (!interimBusy.compareAndSet(false, true)) return;
        final float[] snapshot = audio;
        // Сколько закрытых фрагментов было на момент снимка. Если за время
        // распознавания фрагмент успел закрыться, показывать этот снимок уже
        // нельзя: он не содержит последних слов, и текст на экране откатился
        // бы назад. Такой показ пропускаем — закрытый фрагмент уже отправил
        // свой, полный текст.
        final int segmentsAtSnapshot;
        synchronized (segments) {
            segmentsAtSnapshot = segments.size();
        }
        final int session = sessionId.get();
        try {
            executor.execute(() -> {
                try {
                    if (!running.get()) return;
                    // Показ тоже ждёт модель: в первые секунды записи она ещё
                    // строится, и раньше такой кусок просто пропадал.
                    OfflineRecognizer engine = awaitRecognizer();
                    if (engine == null || session != sessionId.get()) return;
                    if (segmentRms(snapshot) < MIN_SEGMENT_RMS) return;
                    OfflineStream stream = engine.createStream();
                    try {
                        stream.acceptWaveform(snapshot, SAMPLE_RATE);
                        engine.decode(stream);
                        String text = engine.getResult(stream).getText().trim();
                        if (text.isEmpty() || !isPlausible(text)) return;
                        if (text.equals(interimText)) return;
                        String preview;
                        synchronized (segments) {
                            if (segments.size() != segmentsAtSnapshot) return;
                            preview = String.join(" ", segments);
                        }
                        interimText = text;
                        preview = preview.isEmpty() ? text : preview + " " + text;
                        JSObject payload = new JSObject();
                        payload.put("text", preview);
                        notifyListeners("partialPreview", payload);
                    } finally {
                        try { stream.release(); } catch (Exception ignored) {}
                    }
                } catch (Exception e) {
                    Log.w(TAG, "interim decode failed: " + e.getMessage());
                } finally {
                    interimBusy.set(false);
                }
            });
        } catch (Exception e) {
            interimBusy.set(false);
        }
    }

    /** Распознаёт один фрагмент и дописывает текст к общему результату. */
    private void recognizeSegment(float[] audio) {
        recognizeSegment(audio, sessionId.get());
    }

    private void recognizeSegment(float[] audio, int session) {
        if (audio.length < SAMPLE_RATE / 4) return;

        // Проверяем, что во фрагменте действительно была речь.
        //
        // Это последний рубеж: даже если шум прошёл отбор, громкость по всему
        // фрагменту должна быть речевой. Фрагмент собирается по кусочкам, и
        // порог внутри цикла мог сработать на одном коротком всплеске, а в
        // остальном там тишина. Распознавать такую тишину бессмысленно: модель
        // всё равно выдаст что-нибудь, и это «что-нибудь» попадёт в текст.
        if (segmentRms(audio) < MIN_SEGMENT_RMS) return;

        // Модель может ещё строиться: микрофон пишет с первой секунды, и это
        // нормально. Дожидаемся её здесь, в потоке распознавания, а не
        // выбрасываем сказанное.
        OfflineRecognizer engine = awaitRecognizer();
        if (engine == null) return;
        // Пока ждали модель, человек мог нажать «Готово» и начать заново.
        // Текст прошлой попытки в новую запись не пускаем.
        if (session != sessionId.get()) return;

        long t0 = System.nanoTime();
        OfflineStream stream = engine.createStream();
        try {
            stream.acceptWaveform(audio, SAMPLE_RATE);
            engine.decode(stream);
            String text = engine.getResult(stream).getText().trim();
            decodeMsTotal += (System.nanoTime() - t0) / 1_000_000;
            if (!text.isEmpty() && isPlausible(text)) {
                synchronized (segments) {
                    segments.add(text);
                }
                rebuildText();
            } else if (!text.isEmpty()) {
                skippedImplausible++;
            }
        } catch (Exception e) {
            Log.e(TAG, "segment decode failed", e);
        } finally {
            try { stream.release(); } catch (Exception ignored) {}
        }
    }

    /** Среднеквадратичный уровень фрагмента по всей длине. */
    private double segmentRms(float[] audio) {
        if (audio == null || audio.length == 0) return 0;
        double sum = 0;
        for (float v : audio) sum += (double) v * v;
        // Приводим к той же шкале, что и остальные пороги (0..32768).
        return Math.sqrt(sum / audio.length) * 32768.0;
    }
    /**
     * Похоже ли распознанное на настоящую фразу.
     *
     * Модель на шуме выдаёт короткие обрывки из одной-двух «слов» невпопад:
     * «включи», «и», «на», «о». Настоящее напоминание всегда несёт смысл и
     * содержит либо два слова, либо одно длинное («позвонить»).
     *
     * Это последняя проверка, а не основная: главное — не отдавать модели
     * тишину (см. MIN_SPEECH_SHARE). Но если шум всё же прошёл, лучше
     * потерять короткий обрывок, чем показать человеку выдуманное слово.
     */
    private boolean isPlausible(String text) {
        String[] words = text.split("\\s+");
        int real = 0;
        int letters = 0;
        for (String w : words) {
            String clean = w.replaceAll("[^\\p{L}]", "");
            if (clean.length() >= 3) real++;
            letters += clean.length();
        }
        if (real == 0) return false;
        // Одно короткое слово — почти всегда шум: настоящая команда из одного
        // слова длиннее («позвонить», «напомнить»).
        if (real == 1 && letters < 6) return false;
        return true;
    }

    /** Собирает общий текст из распознанных фрагментов. */
    private void rebuildText() {
        String full;
        synchronized (segments) {
            full = String.join(" ", segments).trim();
        }
        synchronized (accumulated) {
            accumulated.setLength(0);
            accumulated.append(full);
        }
        if (full.isEmpty()) return;
        JSObject payload = new JSObject();
        payload.put("text", full);
        notifyListeners("partial", payload);
    }

    /** Среднеквадратичный уровень куска PCM-16. */
    private int rmsLevel(byte[] buffer, int length) {
        long sumSquares = 0;
        int samples = 0;
        for (int i = 0; i + 1 < length; i += 2) {
            int s = (short) ((buffer[i] & 0xff) | (buffer[i + 1] << 8));
            sumSquares += (long) s * s;
            samples++;
        }
        return samples > 0 ? (int) Math.sqrt(sumSquares / (double) samples) : 0;
    }

    /**
     * Выравнивание громкости.
     *
     * Уровень записи у разных телефонов отличается в десятки раз, поэтому
     * тихую речь подтягиваем программно. Усиливается только речь: если
     * поднимать всё подряд, модель начнёт «слышать» слова в шуме комнаты.
     */
    private void applyGain(byte[] buffer, int length) {
        int samples = length / 2;
        if (samples <= 0) return;

        long sumSquares = 0;
        int peak = 0;
        for (int i = 0; i + 1 < length; i += 2) {
            int s = (short) ((buffer[i] & 0xff) | (buffer[i + 1] << 8));
            sumSquares += (long) s * s;
            int abs = Math.abs(s);
            if (abs > peak) peak = abs;
        }
        double rms = Math.sqrt(sumSquares / (double) samples);

        if (rms < noiseFloor) noiseFloor += (rms - noiseFloor) * 0.30;
        else noiseFloor += (rms - noiseFloor) * 0.002;
        if (noiseFloor < 1.0) noiseFloor = 1.0;

        double threshold = Math.max(MIN_SPEECH_RMS, noiseFloor * SPEECH_RATIO);
        long now = System.currentTimeMillis();
        double target = 1.0;
        if (rms > threshold) {
            lastSpeechAt = now;
            lastRealSpeechAt = now;
            target = TARGET_RMS / rms;
            if (target > MAX_GAIN) target = MAX_GAIN;
            if (target < 1.0) target = 1.0;
        } else if (now - lastSpeechAt < 700) {
            target = currentGain;
        } else if (rms > Math.max(WHISPER_GATE_MIN, noiseFloor * WHISPER_GATE_RATIO)
                && speechSeenRecently()) {
            // Шёпот: тише обычной речи, поэтому проверяется отдельной, более
            // низкой границей. Граница отсчитывается от измеренного фона, а
            // не берётся абсолютной — иначе в шумной комнате гул проходил бы
            // как шёпот и усиливался до уровня речи.
            //
            // Дополнительно требуем, чтобы незадолго до этого была настоящая
            // речь. Иначе одиночный всплеск фона в полной тишине усиливался
            // в 14 раз и модели подсовывался ровный шум: она выдавала из него
            // слова («включи», «и», «на»). Именно это и было причиной
            // выдуманного текста после записи, когда человек молчит.
            lastSpeechAt = now;
            target = TARGET_RMS / rms;
            if (target > MAX_GAIN) target = MAX_GAIN;
        }

        // Ограничение по пику: без него громкие звуки обрезаются, а
        // обрезанная речь распознаётся хуже тихой, но целой.
        if (target > 1.0 && peak > 0) {
            double peakLimit = MAX_SAMPLE / peak;
            if (target > peakLimit) target = peakLimit;
            if (target < 1.0) target = 1.0;
        }

        double smoothing = target > currentGain ? 0.40 : 0.10;
        currentGain += (target - currentGain) * smoothing;
        if (currentGain < 1.0) currentGain = 1.0;
        gainPercent = (int) Math.round(currentGain * 100);

        if (currentGain < 1.02) {
            currentGain = 1.0;
            gainPercent = 100;
            return;
        }

        for (int i = 0; i + 1 < length; i += 2) {
            int s = (short) ((buffer[i] & 0xff) | (buffer[i + 1] << 8));
            int boosted = (int) Math.round(s * currentGain);
            if (boosted > MAX_SAMPLE) boosted = (int) Math.round(MAX_SAMPLE + (boosted - MAX_SAMPLE) * 0.05);
            if (boosted < -MAX_SAMPLE) boosted = (int) Math.round(-MAX_SAMPLE + (boosted + MAX_SAMPLE) * 0.05);
            if (boosted > 32767) boosted = 32767;
            if (boosted < -32768) boosted = -32768;
            buffer[i] = (byte) (boosted & 0xff);
            buffer[i + 1] = (byte) ((boosted >> 8) & 0xff);
        }
    }

    @PluginMethod
    public void stats(PluginCall call) {
        JSObject out = new JSObject();
        out.put("audioMs", audioMs);
        out.put("decodeMs", decodeMsTotal);
        out.put("ratio", audioMs > 0 ? Math.round((decodeMsTotal / (double) audioMs) * 1000) / 1000.0 : -1);
        out.put("audioSource", audioSourceUsed);
        out.put("gain", gainPercent);
        out.put("noise", Math.round(noiseFloor));
        out.put("engine", "sherpa-onnx");
        out.put("skippedQuiet", skippedQuiet);
        out.put("skippedImplausible", skippedImplausible);
        synchronized (segments) {
            out.put("segments", segments.size());
        }
        call.resolve(out);
    }

    @PluginMethod
    public void level(PluginCall call) {
        JSObject out = new JSObject();
        out.put("peak", lastPeak);
        out.put("average", lastAverage);
        out.put("raw", lastRawAverage);
        out.put("gain", gainPercent);
        out.put("noise", Math.round(noiseFloor));
        out.put("source", audioSourceUsed);
        call.resolve(out);
    }

    /** Самопроверка выравнивания громкости без участия микрофона. */
    @PluginMethod
    public void selfTest(PluginCall call) {
        double savedGain = currentGain;
        double savedNoise = noiseFloor;
        long savedSpeech = lastSpeechAt;
        try {
            JSObject out = new JSObject();
            out.put("quietSpeech", runGainProbe(300));
            out.put("veryQuiet", runGainProbe(90));
            out.put("normalSpeech", runGainProbe(6000));
            out.put("silence", runGainProbe(3));
            call.resolve(out);
        } finally {
            currentGain = savedGain;
            noiseFloor = savedNoise;
            lastSpeechAt = savedSpeech;
        }
    }

    private JSObject runGainProbe(int amplitude) {
        currentGain = 1.0;
        noiseFloor = 20.0;
        lastSpeechAt = 0;
        int before = 0;
        int after = 0;
        for (int b = 0; b < 50; b++) {
            byte[] buf = tone(amplitude);
            before = rmsLevel(buf, buf.length);
            applyGain(buf, buf.length);
            after = rmsLevel(buf, buf.length);
        }
        JSObject o = new JSObject();
        o.put("before", before);
        o.put("after", after);
        o.put("gain", gainPercent);
        return o;
    }

    private byte[] tone(int amplitude) {
        byte[] buf = new byte[1600];
        for (int i = 0; i + 1 < buf.length; i += 2) {
            int n = i / 2;
            int s = (int) Math.round(amplitude * Math.sin(2 * Math.PI * 440 * n / SAMPLE_RATE));
            buf[i] = (byte) (s & 0xff);
            buf[i + 1] = (byte) ((s >> 8) & 0xff);
        }
        return buf;
    }

    private void measureLevel(byte[] buffer, int length) {
        int peak = 0;
        long sum = 0;
        int samples = 0;
        for (int i = 0; i + 1 < length; i += 2) {
            int sample = (short) ((buffer[i] & 0xff) | (buffer[i + 1] << 8));
            int abs = Math.abs(sample);
            if (abs > peak) peak = abs;
            sum += abs;
            samples++;
        }
        if (peak > lastPeak) lastPeak = peak;
        if (samples > 0) {
            int average = (int) (sum / samples);
            if (average > lastAverage) lastAverage = average;
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        // Останавливаем запись вне главного потока: ожидание модели и очереди
        // распознавания может занять секунды, а интерфейс в это время должен
        // оставаться живым — иначе нажатие «Готово» выглядит как зависание.
        Thread worker = new Thread(() -> {
            JSObject result = new JSObject();
            result.put("text", shutdown(true));
            result.put("modelLoadMs", modelLoadMs);
            call.resolve(result);
        }, "speech-stop");
        worker.setDaemon(true);
        worker.start();
    }

    @PluginMethod
    public void abort(PluginCall call) {
        // Отмена — это «забудь всё»: ждать модель и досчитывать очередь
        // незачем. Номер сессии меняем до остановки, чтобы уже начатые
        // задачи распознавания не дописали текст.
        sessionId.incrementAndGet();
        Thread worker = new Thread(() -> {
            shutdown(false);
            // Меняем номер ещё раз уже после остановки: пока она шла, цикл
            // чтения мог поставить в очередь последний фрагмент. Его текст
            // тоже не должен попасть в следующую запись.
            sessionId.incrementAndGet();
            synchronized (accumulated) {
                accumulated.setLength(0);
            }
            synchronized (segments) {
                segments.clear();
            }
            JSObject result = new JSObject();
            result.put("text", "");
            call.resolve(result);
        }, "speech-abort");
        worker.setDaemon(true);
        worker.start();
    }

    private String shutdown(boolean waitForText) {
        running.set(false);
        try {
            if (audioRecord != null) {
                audioRecord.stop();
                audioRecord.release();
            }
        } catch (Exception ignored) {}
        audioRecord = null;
        try {
            if (captureThread != null) captureThread.join(2500);
        } catch (InterruptedException ignored) {}
        captureThread = null;
        if (!waitForText) {
            synchronized (accumulated) {
                return accumulated.toString().trim();
            }
        }
        // Если человек сказал фразу и сразу нажал «Готово», пока модель ещё
        // строилась, эти фрагменты уже в очереди и ждут её. Дожидаемся модели
        // (не дольше остатка общего предела), иначе «Готово» вернуло бы текст
        // без сказанного — ровно та потеря, из-за которой приходилось
        // нажимать «Начать» второй раз.
        if (pendingDecodes.get() > 0) waitForModel();
        // Дожидаемся очереди распознавания: последняя фраза могла быть уже
        // прочитана из микрофона, но ещё не распознана. Без этого ожидания
        // «Готово» вернуло бы текст без последних слов.
        waitForDecodes();
        synchronized (accumulated) {
            return accumulated.toString().trim();
        }
    }

    /**
     * Ждёт, пока рабочий поток распознает всё, что успел прочитать микрофон.
     *
     * Ограничение по времени обязательно: если модель по какой-то причине
     * зависла, приложение не должно встать намертво. Остаток текста в этом
     * случае просто не попадёт в результат, но сохранение не сорвётся.
     */
    private void waitForDecodes() {
        // Предел общий с ожиданием модели: если распознавание стоит из-за
        // строящейся модели, ждать надо столько же, сколько на неё отведено,
        // а не 4 секунды. Иначе «Готово» обрывало ожидание раньше, чем модель
        // успевала построиться.
        long budget = Math.max(4000, modelWaitRemainingMs());
        long deadline = System.currentTimeMillis() + budget;
        while (pendingDecodes.get() > 0 && System.currentTimeMillis() < deadline) {
            try {
                Thread.sleep(25);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                break;
            }
        }
        if (pendingDecodes.get() > 0) {
            Log.w(TAG, "decode queue still busy: " + pendingDecodes.get());
        }
    }

    @Override
    protected void handleOnDestroy() {
        running.set(false);
        try {
            if (audioRecord != null) audioRecord.release();
        } catch (Exception ignored) {}
        audioRecord = null;
        try {
            if (recognizer != null) recognizer.release();
        } catch (Exception ignored) {}
        recognizer = null;
        super.handleOnDestroy();
    }
}
