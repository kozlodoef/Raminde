import { eventCardStyle } from "./lib/event-colors.js";
import {
  entryIsPast,
  entryTime,
  instantOf,
  needsDaySplit,
  occurrenceId,
  resolveNewTime,
  retimeOccurrence,
  timeBoundsFor,
  wallDateFor,
} from "./domain/time-edit.js";
import { END_OF_DAY, parseTimeMinutes } from "./lib/flip-time.js";
import {
  editorPhrase,
  parseEditor,
  toggleEditorDate,
  sessionGate,
  reviveDraft,
} from "./domain/home-editor.js";
import { toDigits } from "./domain/phrase-digits.js";
import React, { useEffect, useRef, useState, useMemo } from "react";
import { isNative } from "./lib/native.js";
import { warmUpRecognition } from "./lib/speech.js";
import { startContinuousDictation } from "./lib/continuous-dictation.js";
import { finishDictation } from "./lib/finish-dictation.js";
import { shownAfterSave } from "./lib/saved-text.js";
import { primeAudio, playRecordingCue, playDictationDoneCue } from "./lib/alerts.js";
import { ALERT_CUES, DEFAULT_CUE, previewCue } from "./lib/alert-cues.js";
import { FONT_STEPS, MIN_FONT } from "./lib/fit-text.js";
import Calendar from "./PlannerCalendar.jsx";
import { assertDailyCapacity } from "./domain/day-capacity.js";
import {
  getState,
  liveEvents,
  restoreSchedule,
  setSettings,
  putReminder,
  deleteReminder,
  acknowledge,
  snooze,
  skipOccurrence,
  dismissOccurrence,
  fireWeb,
  permissions,
  requestPermissions,
  requestFullscreen,
  requestBattery,
  requestAutostart,
  speakName,
} from "./domain/repository.js";
import {
  defaultSchedule,
  localDate,
  shortTime,
  zonedTime,
} from "./domain/calendar.js";
import {
  colorFor,
  buildGroup,
  occurrencesInMonth,
  dropDateWords,
} from "./domain/groups.js";
import {
  accessActive,
  dailyLimit,
  dateSpeechEnabled,
  isPro,
  termUnlimited,
  FREE_REMINDERS_PER_DAY,
} from "./domain/access.js";
import {
  billingConfigured,
  billingStatus,
  reserveQuota,
  commitQuota,
  releaseQuota,
  checkout,
  recoveryKey,
  restoreKey,
} from "./domain/billing.js";
import { Modal, Toggle, AlarmBox, Icon } from "./ReminderControls.jsx";
import NavIcon from "./components/NavIcon.jsx";
import WelcomeModal from "./components/WelcomeModal.jsx";
import DateConflictBubble from "./components/DateConflictBubble.jsx";
import ScopeModal from "./components/ScopeModal.jsx";
import TextModal from "./components/TextModal.jsx";
import FlipTimePicker from "./components/FlipTimePicker.jsx";
import AccessModal from "./components/AccessModal.jsx";
import AgendaSlot from "./components/AgendaSlot.jsx";
import PrivacyModal from "./components/PrivacyModal.jsx";
import ConfirmTimeModal from "./components/ConfirmTimeModal.jsx";
import {
  occurrenceScope,
  scopeWording,
  ruleDates,
} from "./domain/schedule-dates.js";
import { playUiSound } from "./lib/ui-sounds.js";
import { motionMs, applyMotionSetting } from "./lib/motion.js";
import {
  loadModelMs,
  sanitizeLoadMs,
  formatLoadSeconds,
  PROGRESS_DELAY_MS,
  PROGRESS_MAX_MS,
} from "./lib/model-status.js";
import {
  parseNumericInput,
  numericFieldValue,
  dropDraft,
} from "./lib/numeric-field.js";
import {
  eventCount,
  blank,
  cachedDrafts,
  dateLabel,
  dateNote,
  pastNotice as pastNoticeDraft,
  applyHourChoice,
  wantsTimeConfirm as wantsTimeConfirmDraft,
  shiftMonth,
  uid,
} from "./domain/draft-model.js";
import "./planner.css";
import "./agenda.css";
/**
 * Сколько распознанный текст остаётся в поле после успешного «Готово».
 *
 * Требование владельца (29.11.2026): текст «появляется только на доли секунды,
 * но сохраняется в событиях». Замер на телефоне MI MAX 3 показал 254–570 мс:
 * столько текст был виден до очистки поля. Две секунды — время, за которое
 * фразу «напомни 30.11 в 11:00 полить цветы» можно прочитать целиком, включая
 * дату и время. Дольше держать нельзя: поле занято, а человек уже тянется
 * набирать следующее напоминание.
 */
const SHOWN_AFTER_SAVE_MS = 2000;
/**
 * Сколько длится уезд удаляемой карточки. Должно совпадать с длительностью
 * анимации .agenda-card.is-leaving в agenda.css (420 мс): список обновляется
 * ровно тогда, когда движение закончилось. Если меньше — карточка исчезает
 * на полпути, если больше — на её месте на мгновение остаётся пустое место.
 *
 * Если в системе включено «меньше движения», анимация не играет вовсе, и
 * motionMs() вернёт 0: ждать нечего, карточка убирается сразу.
 */
const CARD_LEAVE_MS = 420;
export default function App() {
  const [state, setState] = useState(null),
    [tab, setTab] = useState("home"),
    [month, setMonth] = useState(localDate().slice(0, 7)),
    [draft, setDraft] = useState(() =>
      reviveDraft(cachedDrafts().draft) || blank(),
    ),
    [creating, setCreating] = useState(false),
    [voice, setVoice] = useState("idle"),
    [live, setLive] = useState(""),
    // Поле ввода правил сам человек (или диктовка). Пока это false, в поле
    // показывается фраза из черновика — так открывается правка сохранённого
    // напоминания. Как только человек начал набирать, источник истины — live:
    // иначе после стирания всех слов поле на миг возвращало прежнюю фразу.
    [typed, setTyped] = useState(false),
    // message — только про сбой: он всплывает пузырём поверх экрана.
    [message, setMessage] = useState(""),
    // note — спокойное пояснение под полем ввода. Пузыря не заслуживает:
    // ничего не сломалось, человеку просто нужно знать, на какую дату записали.
    [note, setNote] = useState(""),
    [busy, setBusy] = useState(false),
    [modal, setModal] = useState(null),
    [perms, setPerms] = useState(null),
    [bill, setBill] = useState(null),
    [name, setName] = useState(""),
    [email, setEmail] = useState(""),
    [key, setKey] = useState(""),
    [editorFont, setEditorFont] = useState(0),
    [dayFilter, setDayFilter] = useState(null),
    // Выбор «только это событие / все» при удалении и смене времени.
    [scope, setScope] = useState(null),
    [clearingDay, setClearingDay] = useState(false),
    // Какая карточка сейчас правит время и что в ней введено.
    [editingTime, setEditingTime] = useState(null),
    [timeEdits, setTimeEdits] = useState({}),
    // Правка времени сразу на всех датах: { rule, event }. Нужна, чтобы
    // «Изменить время везде» меняло время на месте, а не уводило на главную.
    [editingTimeAll, setEditingTimeAll] = useState(null),
    // Правка текста пером: { rule, event } и признак сохранения. Отдельное
    // окно, чтобы человек не стёр заодно дату и время.
    [textEdit, setTextEdit] = useState(null),
    [textSaving, setTextSaving] = useState(false),
    // Поле ввода в фокусе: подсказка на это время скрывается.
    [editorFocused, setEditorFocused] = useState(false),
    // Переспрос о двусмысленном разборе: «в час» — 13:00 или 01:00,
    // «полчетвёртого» — 15:30 или 03:30. Хранит, какое чтение человек выбрал;
    // null — окно закрыто. Показывается только там, где разбор удался, но
    // значение неоднозначно: это не ошибка, а вопрос.
    [hourChoice, setHourChoice] = useState(null),
    // Карточки, которые сейчас уезжают вправо после удаления.
    [removing, setRemoving] = useState([]),
    // Черновики числовых полей настроек: то, что человек набрал прямо сейчас.
    //
    // Нужны, чтобы поле можно было очистить. Пока значение уходит в
    // настройки сразу, пустое поле даёт 0, проверка «больше нуля» не
    // проходит — и React возвращает в поле прежнее число. Стереть «5»
    // было невозможно.
    [numDrafts, setNumDrafts] = useState({});
  // Загрузка модели распознавания: идёт ли она прямо сейчас и сколько заняла.
  //
  // Полоска под полем отвечает на «идёт», строка в настройках — на «сколько»
  // (владелец тестирует разные телефоны и сравнивает их между собой).
  //
  // Точный процент показать нельзя: движок не сообщает, сколько уже прочитано
  // из ~70 МБ. Поэтому полоска бегущая, без цифры.
  const [modelLoading, setModelLoading] = useState(false);
  const [modelMs, setModelMs] = useState(null);
  const [showModelBar, setShowModelBar] = useState(false);
  // Текст, который остаётся видимым в поле после успешного сохранения.
  //
  // Требование владельца (29.11.2026): «текст напоминания в поле ввода
  // появляется только на доли секунды, но сохраняется в событиях». Так и было:
  // сохранение и очистка поля происходили одним действием, и на экране текст
  // жил 250–570 мс — прочитать его человек не успевал. Теперь распознанный
  // текст держится SHOWN_AFTER_SAVE_MS, и только потом поле очищается.
  //
  // Пузырь при этом не показывается: об успехе говорит само поле, а любые
  // уведомления владелец разрешил только для ошибок и ограничений.
  const [savedText, setSavedText] = useState("");
  // «Живые» значения поля ввода: что человек видит прямо сейчас.
  //
  // Обработчик «Готово» живёт дольше одного рендера и видит состояния такими,
  // какими они были в момент нажатия. На холодном старте это пустое поле:
  // текст приходит уже во время сохранения, когда модель построится. Читать
  // показанное из замыкания — значит взять пустоту и затереть свежий текст
  // (жалоба владельца 30.11.2026: «текст появляется на долю секунды и
  // исчезает»). Поэтому дублируем в ref и обновляем в тех же местах.
  const liveRef = useRef(""),
    typedRef = useRef(false);
  const recording = useRef(),
    draftRef = useRef(draft),
    editorRef = useRef(null),
    mounted = useRef(true),
    starting = useRef(false),
    recognitionTask = useRef(null),
    saving = useRef(false),
    gate = useRef(sessionGate()),
    parsedTranscript = useRef(""),
    // Таймер показа сохранённого текста. Сбрасываем при новом действии.
    savedTimer = useRef(null),
    // Доступно ли распознавание дат из речи. Держим в ref: обработчики
    // голосовой сессии живут дольше одного рендера и должны видеть текущее
    // значение, а не то, что было при их создании.
    // Даты из речи доступны всем: ограничение платной версии снято.
    // Оставляем в ref, чтобы обработчики голосовой сессии видели текущее
    // значение и не зависели от момента создания.
    datesFromSpeech = useRef(true),
    // Долгое нажатие на карточку события. Храним точку нажатия и таймер:
    // короткое касание не должно открывать правку времени, иначе обычная
    // попытка «просто посмотреть» будет всё время что-то открывать.
    cardPress = useRef({ x: 0, y: 0, cancelled: false, timer: null });
  draftRef.current = draft;
  // Запись в состояние с одновременным обновлением «живой» копии.
  //
  // Все места, которые меняют показ поля, ходят через эти две функции. Иначе
  // копия и состояние разъедутся, и «Готово» снова возьмёт устаревшее значение.
  const showLive = (text) => {
    liveRef.current = text;
    setLive(text);
  };
  const showTyped = (on) => {
    typedRef.current = on;
    setTyped(on);
  };

  useEffect(() => {
    // Старые черновики из прошлых версий: один раз сохраняем их копию,
    // чтобы обновление не потеряло несохранённое. Дальше не трогаем.
    const legacy = cachedDrafts();
    if (
      legacy.queue?.length &&
      !localStorage.getItem("raminde.drafts.legacy-backup")
    )
      localStorage.setItem(
        "raminde.drafts.legacy-backup",
        JSON.stringify(legacy),
      );
  }, []);
  useEffect(() => {
    // Прогрев движка распознавания сразу после запуска.
    //
    // Модель (~70 МБ) строится около 10 секунд на слабом телефоне. Раньше это
    // время целиком падало на первое нажатие «Начать»: микрофон открывался
    // только после модели, кнопка уже показывала «Готово», и сказанное в эти
    // секунды пропадало — приходилось нажимать второй раз.
    //
    // Теперь запись начинается сразу, а модель догоняет её в фоне. Прогрев
    // по-прежнему стартует при запуске, чтобы к первому нажатию она уже была
    // готова. Микрофон прогрев не открывает и разрешение не спрашивает.
    //
    // Строки «Слушаю. Расшифровка появится через несколько секунд» нет:
    // владелец убрал её 29.11.2026. Но пока модель не готова, человеку нужен
    // признак, что приложение работает, — иначе запись выглядит зависшей.
    // Этот признак — тонкая полоска под полем (только полоска, без секунд:
    // цифра живёт в настройках, раздел «Проверка телефона»).
    //
    // Гасит полоску только событие «модель готова». Раньше снятие флага висело
    // на завершении прогрева, и полоска не появлялась никогда: нативный
    // prepare() отвечает сразу («принял, гружу»), флаг опускался через десятки
    // миллисекунд, а полоске нужно PROGRESS_DELAY_MS, чтобы показаться. Отказ
    // убирал признак «идёт загрузка» раньше самой загрузки.
    if (!isNative()) return;
    // Отписку держим снаружи: асинхронная функция не может вернуть уборку
    // эффекту, а подписка осталась бы висеть после размонтирования.
    let stop = null;
    let alive = true;
    (async () => {
      const { isVoskSupported, onModelReady, voskModelState } =
        await import("./lib/vosk.js");
      if (!isVoskSupported() || !alive) return;
      setModelMs(sanitizeLoadMs(loadModelMs()));
      // Подписываемся до прогрева: событие «модель готова» приходит от
      // нативной части, и если подписаться после, на быстром телефоне оно
      // успело бы пройти мимо — полоска провисела бы до страховки.
      const off = onModelReady((event) => {
        setModelMs(sanitizeLoadMs(event?.loadMs) ?? loadModelMs());
        setModelLoading(false);
      });
      if (alive) stop = off;
      else off?.();
      // Модель могла подняться ещё до этого запуска: тогда ждать события
      // нечего и полоска не нужна. Спрашиваем у прогрева, а не у модуля
      // распознавания: свой кэш prepareVosk() к этому моменту пуст, и готовая
      // модель выглядела бы как незагруженная — полоска висела бы при каждой
      // перезагрузке страницы.
      //
      // Ошибку прогрева человеку не показываем: настоящая причина сбоя
      // проявится при нажатии «Начать». Но и полоску в этом случае не
      // показываем: она честно обещала бы загрузку, которой уже не будет, и
      // висела бы до страховки целую минуту.
      const alreadyReady = await warmUpRecognition().catch(() => false);
      if (!alive) return;
      setModelLoading(!alreadyReady && voskModelState() !== "failed");
    })();
    return () => {
      alive = false;
      stop?.();
    };
  }, []);
  useEffect(() => {
    // Полоска загрузки появляется не сразу, а через PROGRESS_DELAY_MS.
    //
    // На быстром телефоне модель поднимается быстрее, чем человек успевает
    // заметить, и мигающая полоска раздражала бы сильнее, чем её отсутствие.
    if (!modelLoading) {
      setShowModelBar(false);
      return;
    }
    const shown = setTimeout(() => setShowModelBar(true), PROGRESS_DELAY_MS);
    // Страховка от вечной полоски: если о готовности так и не сообщили
    // (загрузка упала), через PROGRESS_MAX_MS признак «идёт» снимается сам.
    const guard = setTimeout(() => setModelLoading(false), PROGRESS_MAX_MS);
    return () => {
      clearTimeout(shown);
      clearTimeout(guard);
    };
  }, [modelLoading]);
  useEffect(() => {
    if (!message) return;
    // Сообщение об ошибке живёт 3 секунды, а не 8.
    //
    // Требование владельца (29.11.2026): пузырь не должен висеть над полем
    // ввода. Восемь секунд — это дольше, чем человек читает одну строку;
    // пузырь успевал закрыть собой подсказку «Понял: ...» и часть поля,
    // а новое сообщение заменяло старое в тот момент, когда на него ещё
    // смотрели. Три секунды — время прочитать короткую фразу; крестик
    // по-прежнему закрывает пузырь сразу, если он мешает.
    const timer = setTimeout(() => setMessage(""), 3000);
    return () => clearTimeout(timer);
  }, [message]);
  useEffect(() => {
    if (!note) return;
    const timer = setTimeout(() => setNote(""), 6000);
    return () => clearTimeout(timer);
  }, [note]);
  useEffect(() => {
    localStorage.setItem("raminde.drafts.v3", JSON.stringify({ draft }));
  }, [draft]);
  const refresh = async () => {
    if (saving.current) return;
    try {
      const s = await (isNative() ? getState() : fireWeb());
      if (mounted.current && !saving.current) setState(s);
    } catch (e) {
      if (mounted.current) setMessage(e.message);
    }
  };
  // Частая проверка «не звенит ли прямо сейчас».
  //
  // В нативной версии она берёт только список срабатываний: полное состояние
  // несёт все правила и настройки, а они меняются лишь действиями самого
  // человека. В веб-версии проверка остаётся полной — там она же двигает
  // расписание, без неё напоминания не срабатывают вовсе.
  const tick = async () => {
    if (saving.current) return;
    if (!isNative()) return refresh();
    try {
      const events = await liveEvents();
      setState((prev) =>
        prev && !saving.current ? { ...prev, events } : prev,
      );
    } catch {
      // Проверка идёт каждые полторы секунды: сообщать о каждой неудаче
      // нельзя, иначе экран засыпало бы ошибками при сворачивании.
    }
  };
  useEffect(() => {
    mounted.current = true;
    primeAudio();
    refresh();
    permissions()
      .then(setPerms)
      .catch(() => {});
    // Восстановление расписания — один раз при запуске, вне опроса.
    // Раньше оно происходило внутри каждой проверки состояния, то есть
    // каждые полторы секунды: на бюджетных телефонах это заметно.
    restoreSchedule();
    const id = setInterval(() => {
      if (!document.hidden) tick();
    }, 1500);
    // Полное состояние — реже: раз в двадцать секунд достаточно, чтобы
    // заметить правку, сделанную в другом окне или при отложенном сигнале.
    const full = setInterval(() => {
      if (!document.hidden) refresh();
    }, 20000);
    const visible = () => {
      if (document.hidden) {
        cancelRecording();
        setCreating(false);
      } else {
        // Возврат в приложение — как раз тот случай, когда расписание надо
        // пересчитать: телефон мог пробыть в глубоком сне.
        restoreSchedule();
        refresh();
        permissions()
          .then(setPerms)
          .catch(() => {});
      }
    };
    document.addEventListener("visibilitychange", visible);
    return () => {
      mounted.current = false;
      clearInterval(id);
      clearInterval(full);
      cancelRecording();
      document.removeEventListener("visibilitychange", visible);
    };
  }, []);
  useEffect(() => {
    if (!state) return;
    const theme = state.settings.theme;
    document.documentElement.dataset.theme = theme;
    // Статус-бар Android.
    //
    // theme-color в index.html привязан к системной теме, а настройка
    // приложения может с ней не совпадать: при «тёмной в приложении,
    // светлой в системе» полоса статуса оставалась светлой и спорила с
    // фоном экрана. Цвет берём из вычисленного фона — тогда он всегда
    // совпадает с тем, что человек видит.
    const bg = getComputedStyle(document.documentElement)
      .getPropertyValue("--bg")
      .trim();
    const dark =
      theme === "dark" ||
      (theme === "system" &&
        window.matchMedia?.("(prefers-color-scheme: dark)").matches);
    document
      .querySelectorAll('meta[name="theme-color"]')
      .forEach((m) => m.remove());
    const meta = document.createElement("meta");
    meta.name = "theme-color";
    meta.content = bg || (dark ? "#0d1923" : "#f5f0e6");
    document.head.appendChild(meta);
    // Флаг для CSS: в тёмной теме нужны светлые системные значки.
    document.documentElement.dataset.scheme = dark ? "dark" : "light";
  }, [state?.settings.theme, !!state]);
  useEffect(() => {
    // Один рычаг для всех анимаций: настройка приложения публикуется
    // атрибутом на корне документа, его читают и CSS, и lib/motion.js.
    applyMotionSetting(state?.settings.motion);
  }, [state?.settings.motion]);
  useEffect(() => {
    if (state && !state.settings.onboarded) setModal("welcome");
  }, [!!state]);
  useEffect(() => {
    if (billingConfigured && state)
      billingStatus()
        .then(setBill)
        .catch((e) => setMessage(e.message));
  }, [!!state]);
  useEffect(() => {
    datesFromSpeech.current = dateSpeechEnabled(bill);
  }, [bill]);
  // Короткий звук на каждое нажатие кнопки.
  //
  // Вешаем один обработчик на документ, а не на каждую кнопку: кнопок много,
  // они появляются и исчезают, и забыть про одну — вопрос времени. Осмысленные
  // действия (удаление, подтверждение) звучат сами, и щелчок нажатия не должен
  // накладываться на них — это гасится внутри playUiSound.
  useEffect(() => {
    if (state?.settings?.uiSounds === false) return;
    const onDown = (e) => {
      const button = e.target?.closest?.("button, [role='button']");
      if (!button || button.disabled) return;
      playUiSound("press");
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [state?.settings?.uiSounds]);
  // Системная кнопка «Назад» на Android.
  //
  // Нативная сторона спрашивает эту функцию, потому что только веб-часть
  // знает, открыто ли модальное окно, на какой вкладке человек и идёт ли
  // запись. Возвращаем true, если назад есть куда идти, — тогда приложение
  // не закрывается. Раньше кнопка закрывала его всегда, даже из «Событий».
  //
  // Порядок важен: сначала закрывается окно, потом диктовка, потом
  // вкладка — от самого вложенного к самому внешнему.
  const back = () => {
    if (modal) {
      // Подтверждение удаления возвращает в карточку, а не на экран:
      // иначе человек терял контекст и не понимал, что удалил.
      setModal(modal === "delete" ? null : modal);
      return true;
    }
    if (voice !== "idle" || busy) {
      cancelRecording();
      setCreating(false);
      setBusy(false);
      return true;
    }
    if (tab !== "home") {
      setTab("home");
      setDayFilter(null);
      setMessage("");
      return true;
    }
    if (dayFilter) {
      setDayFilter(null);
      return true;
    }
    return false;
  };
  const backRef = useRef(back);
  backRef.current = back;
  useEffect(() => {
    // Обработчик держит ссылку на актуальную функцию через ref: иначе
    // пришлось бы переустанавливать его на каждое изменение состояния.
    window.__remindeBack = () => {
      try {
        return backRef.current();
      } catch {
        return false;
      }
    };
    return () => {
      delete window.__remindeBack;
    };
  }, []);
  // Разбор дат включён всегда, поэтому ref не должен зависеть от ответа
  // платёжного сервера: dateSpeechEnabled() возвращает true.
  const alarm = state?.events.find((e) =>
    ["ringing", "waiting"].includes(e.state),
  );
  function cancelRecording() {
    gate.current.next();
    const old = recording.current;
    recording.current = null;
    starting.current = false;
    recognitionTask.current = null;
    old?.abort();
    if (mounted.current) setVoice("idle");
  }
  function listen() {
    if (
      starting.current ||
      recording.current ||
      document.hidden ||
      saving.current
    )
      return;
    // Показанный результат прошлого сохранения убираем сразу: человек начал
    // новую диктовку, и старый текст не должен стоять в поле.
    clearSavedText();
    setCreating(true);
    // Отклик на «Начать». Отдельный звук, а не общий щелчок нажатия: человек
    // нажал главную кнопку и ждёт, что микрофон открывается. На Android
    // нативная часть подаёт свой сигнал перед SpeechRecognizer, поэтому здесь
    // звучим только в браузере — иначе на телефоне было бы два звука подряд.
    if (!isNative())
      playUiSound("start", { enabled: settings.uiSounds !== false });
    const token = gate.current.next();
    const task = runListen(token);
    recognitionTask.current = task;
    return task;
  }
  async function runListen(token) {
    const valid = () => mounted.current && gate.current.valid(token);
    starting.current = true;
    setVoice("starting");
    // Диктовка сама ведёт поле: пока она идёт, показываем её расшифровку
    // (цифрами — так дату и время легче проверить глазами), а не фразу из
    // черновика.
    showTyped(true);
    showLive("");
    setMessage("");
    try {
      if (!isNative()) await playRecordingCue();
      if (!valid()) return false;
      parsedTranscript.current = "";
      const applyTranscript = (text) => {
        if (!valid() || !text || parsedTranscript.current === text) return;
        parsedTranscript.current = text;
        const parsed = parseEditor(text, draftRef.current, new Date(), {
          dates: datesFromSpeech.current,
        });
        draftRef.current = parsed;
        setDraft(parsed);
        // Показываем расшифровку цифрами: дату и время человек проверяет
        // глазами, и «25.12 в 19:30» проверяется быстрее, чем словами.
        // Когда даты из речи не разбираются, слова даты просто убираем:
        // показывать «25.11» нельзя — напоминание встанет на сегодня,
        // и человек видел бы одно, а получил другое.
        showLive(
          datesFromSpeech.current
            ? toDigits(text, parsed)
            : dropDateWords(toDigits(text, parsed)),
        );
      };
      const session = startContinuousDictation({
        restartOnEnd: !isNative(),
        onStart: () => valid() && setVoice("listening"),
        onWaiting: () => valid() && setVoice("listening"),
        // Промежуточная расшифровка тоже цифрами: иначе во время речи
        // мелькали слова, а в конце текст менялся на цифры — выглядело как
        // «подмена». Разбор ещё не готов, поэтому передаём пустой объект.
        // Дни недели и «завтра» из речи убираем так же, как в готовом тексте:
        // иначе посреди диктовки мелькала дата, которой в напоминании не будет.
        onInterim: (text) =>
          valid() &&
          showLive(
            datesFromSpeech.current
              ? toDigits(text, draftRef.current || {})
              : dropDateWords(toDigits(text, draftRef.current || {})),
          ),
        onFinal: applyTranscript,
      });
      recording.current = session;
      const text = await session.promise;
      if (!valid()) return false;
      if (text) {
        applyTranscript(text);
        return true;
      }
      // Речь не дала текста. Если в черновике уже что-то есть (человек правил
      // сохранённое напоминание), возвращаем показ из черновика: пустое поле
      // выглядело бы так, будто текст пропал.
      if (draftRef.current?.phrase || draftRef.current?.text) showTyped(false);
      return false;
    } catch (e) {
      if (valid())
        setMessage(
          e.message.includes("not-allowed")
            ? "Разрешите доступ к микрофону в настройках телефона. Или напечатайте напоминание."
            : "Не удалось распознать речь. Нажмите «Начать» ещё раз или напечатайте текст.",
        );
      return false;
    } finally {
      if (valid()) {
        recording.current = null;
        starting.current = false;
        setVoice("idle");
        if (!saving.current) setCreating(false);
      }
    }
  }
  // Never auto-start, including upgrades with the old autoListen preference enabled.
  useEffect(() => {
    if (alarm) {
      cancelRecording();
      setCreating(false);
    }
  }, [!!alarm]);
  // Разбор фразы стоит 1,5–4 мс, а на телефоне — в несколько раз дороже.
  // Поэтому текст показывается сразу, а разбор выполняется с небольшой паузой.
  const parseTimer = useRef(null);

  // Подбор размера шрифта под длину фразы.
  //
  // Поле ввода показывает фразу целиком, и длинная фраза при крупном шрифте
  // уезжала за границу — её приходилось прокручивать. Теперь шрифт
  // подбирается так, чтобы текст был виден весь: короткая фраза крупно,
  // длинная мельче. Пересчитываем при смене текста и размера экрана
  // (поворот телефона, появление клавиатуры).
  useEffect(() => {
    const el = editorRef.current;
    if (!el) return undefined;
    const fit = () => {
      // Проверяем по реальной вёрстке, а не по оценке: подбираем самый
      // крупный размер, при котором scrollHeight не превышает clientHeight.
      // Так результат совпадает с тем, что видит пользователь, при любом
      // шрифте и любом размере экрана.
      const previous = el.style.fontSize;
      for (const size of FONT_STEPS) {
        el.style.fontSize = size + "px";
        if (el.scrollHeight <= el.clientHeight) {
          setEditorFont(size);
          return;
        }
      }
      // Даже минимальный размер не влезает — оставляем его.
      el.style.fontSize = MIN_FONT + "px";
      setEditorFont(MIN_FONT);
      void previous;
    };
    fit();
    const observer =
      typeof ResizeObserver === "function" ? new ResizeObserver(fit) : null;
    observer?.observe(el);
    window.addEventListener("orientationchange", fit);
    return () => {
      observer?.disconnect();
      window.removeEventListener("orientationchange", fit);
    };
  }, [live, draft.phrase, draft.text]);

  // Запоминаем высоту поля ввода до открытия клавиатуры.
  //
  // Симптом, который это лечит: при рукописном вводе поле уменьшалось
  // (490 px → 97 px), потому что всё сжатие экрана забирало оно — оно было
  // единственным «резиновым» элементом колонки. Теперь высота поля
  // закрепляется на той, что была в нормальном состоянии, а лишнее
  // прокручивается снаружи (.planner-content).
  //
  // Переменная --editor-lock читается правилом в focus-home.css:
  // `:root[data-keyboard="open"] .focus-editor { height: var(--editor-lock) }`.
  //
  // Меру снимаем, пока клавиатура закрыта: в этот момент высота поля —
  // настоящая. Когда клавиатура откроется, высота уже уменьшится, и мерить
  // её было бы поздно.
  //
  // Первая попытка делала замер только при появлении экрана (useEffect с
  // пустыми зависимостями) — и не работала: в тот момент поля на странице
  // ещё нет, а признак клавиатуры снимается позже. Здесь замер идёт в момент,
  // когда элемент уже найден, а за появлением поля следит ResizeObserver.
  const lockEditorHeight = () => {
    const root = document.documentElement;
    // Пока клавиатура открыта, высота поля уже уменьшена — мерить её нельзя,
    // иначе закрепим сжатое состояние как «прежнее».
    if (root.dataset.keyboard) return;
    const box = editorRef.current?.closest(".focus-editor");
    if (!box) return;
    const natural = Math.round(box.getBoundingClientRect().height);
    // Проверяем только разумность значения: ноль и отрицательное — это
    // скрытое поле, а не высота. Верхнего и нижнего порога нет намеренно:
    // на маленьком экране поле и бывает небольшим (около 100 px), и именно
    // эту высоту нужно удержать, когда откроется клавиатура.
    if (natural > 40) root.style.setProperty("--editor-lock", natural + "px");
  };
  useEffect(() => {
    const root = document.documentElement;
    lockEditorHeight();
    // Поле появляется позже (переход между разделами) — тогда ResizeObserver
    // на нём и сработает. Пока элемента нет, следим за появлением через
    // подписку на изменения, сняв её сразу после находки.
    let observer = null;
    let stopWait = null;
    const attach = () => {
      const box = editorRef.current?.closest(".focus-editor");
      if (!box) return false;
      if (typeof ResizeObserver === "function") {
        observer = new ResizeObserver(() => lockEditorHeight());
        observer.observe(box);
      }
      lockEditorHeight();
      return true;
    };
    if (!attach()) {
      const wait = new MutationObserver(() => {
        if (attach()) wait.disconnect();
      });
      wait.observe(document.getElementById("root") || document.body, {
        childList: true,
        subtree: true,
      });
      stopWait = () => wait.disconnect();
    }
    // Клавиатура закрылась — снова снимаем настоящую высоту поля.
    const watch = new MutationObserver(() => {
      if (!root.dataset.keyboard) lockEditorHeight();
    });
    watch.observe(root, { attributes: true, attributeFilter: ["data-keyboard"] });
    window.addEventListener("orientationchange", lockEditorHeight);
    return () => {
      observer?.disconnect();
      stopWait?.();
      watch.disconnect();
    };
  }, []);

  /**
   * Сообщение, если выбранное время уже прошло.
   *
   * Проверяем и даты, и времена сразу: человек должен увидеть это при вводе,
   * а не узнать при сохранении, когда всё уже набрано. Когда дату не называли,
   * напоминание встанет на сегодня — тогда проверяем сегодняшний день, иначе
   * «выйти в 13 часов» в 14:20 проходило молча до нажатия «Готово».
   *
   * @param {object} current — текущий черновик
   * @returns {string} текст сообщения или пустая строка
   */
  const pastNotice = (current) =>
    pastNoticeDraft(current, new Date(), {
      // Правка сохранённого правила: прошлые срабатывания в нём законны, и
      // «Готово» такие правила пропускает. Предупреждать не о чем.
      allowPast:
        !!current?.id && state?.reminders?.some((r) => r.id === current.id),
    });
  /**
   * Строка «Понял: …» под полем убрана.
   *
   * Требование владельца (29.11.2026): «Вся информация содержится в поле ввода
   * и дата и время. Никаких дополнительных уведомлений быть не должно, за
   * исключением ошибок и об ограничениях бесплатной версии». Функция
   * understoodNote осталась в domain/draft-model.js и покрыта тестами: по ней
   * теперь ничего не выводится, но фраза «Понял: …» остаётся полезной для
   * будущих проверок разбора.
   */
  function typePhrase(phrase) {
    // В поле остаётся ровно то, что человек набрал.
    //
    // Раньше здесь через 140 мс текст подменялся цифрами: «завтра» → «30.11»,
    // «в семь» → «07:00». На одну фразу поле переписывалось 26 раз — курсор
    // прыгал с конца в середину, слова исчезали прямо под руками, и
    // рукописный ввод выглядел сломанным. Хуже того, подменённый текст уходил
    // назад в разбор, и «каждый понедельник» превращался в разовое
    // «каждый 30.11». Теперь понятые дата и время видны строкой под полем
    // (understoodNote), а сам текст поля не трогается до «Готово».
    showTyped(true);
    showLive(phrase);
    setCreating(!!phrase.trim());
    setMessage("");
    setNote("");
    if (parseTimer.current) clearTimeout(parseTimer.current);
    parseTimer.current = setTimeout(() => {
      parseTimer.current = null;
      const next = parseEditor(phrase, draftRef.current, new Date(), {
        dates: datesFromSpeech.current,
      });
      draftRef.current = next;
      setDraft(next);
      // Никаких предупреждений во время набора.
      //
      // Требование владельца (29.11.2026): предупреждение появляется только
      // по нажатию «Готово» — и при голосовом вводе, и при ручном. Пока
      // человек печатает, он ещё не закончил фразу: «в девять» — это заготовка
      // «в девять вечера», а не напоминание на 09:00. Любая проверка здесь
      // ругается на незаконченное, и предупреждение мигает под руками.
      //
      // Проверка при «Готово» (save → buildGroup) осталась и ничего не
      // потеряла: она одна и та же для голоса и для рук, и говорит тем же
      // текстом. Занятое время тоже проверяется только там.
      setMessage("");
    }, 140);
  }
  const pick = (date) => {
    // Несколько дат на одно событие доступны всем: ограничение снято.
    const result = toggleEditorDate(draftRef.current, date);
    if (result.blocked) return;
    draftRef.current = result.draft;
    setDraft(result.draft);
    // Отметили день, на котором время уже прошло, — говорим сразу.
    // Занятое время другим напоминанием проверяется только при сохранении.
    setMessage(pastNotice(result.draft));
  };
  const remindersKey = JSON.stringify([
    state?.reminders || [],
    state?.events || [],
  ]);
  const entries = useMemo(() => {
    const list = occurrencesInMonth(state?.reminders || [], month);
    for (const e of state?.events || []) {
      const date = localDate(new Date(e.scheduledAt));
      if (!date.startsWith(month)) continue;
      const existing = list.find((v) => v.id === e.id);
      if (existing) {
        existing.status = e.state;
        continue;
      }
      const index = state.reminders.findIndex((r) => r.id === e.reminderId),
        rule = state.reminders[index];
      list.push({
        id: e.id,
        reminderId: e.reminderId,
        text: e.text,
        at: e.scheduledAt,
        date,
        time: shortTime(e.scheduledAt),
        color: colorFor(rule || {}, Math.max(0, index)),
        status: e.state,
      });
    }
    return list.sort((a, b) => a.at - b.at || a.text.localeCompare(b.text));
  }, [remindersKey, month]);
  const preview = useMemo(() => {
    try {
      return buildGroup(draft, Date.now(), {
        allowPast: state?.reminders.some((r) => r.id === draft.id),
      });
    } catch {
      return null;
    }
  }, [draft]);
  const marks = useMemo(
    () => [
      ...entries.filter(
        (e) => !creating || !preview || e.reminderId !== preview.id,
      ),
      ...occurrencesInMonth(preview && creating ? [preview] : [], month),
    ],
    [entries, preview, month, creating],
  );
  const setting = async (p) => {
    try {
      setState(await setSettings({ ...state.settings, ...p }));
    } catch (e) {
      setMessage(e.message);
    }
  };
  /**
   * Убирает показанный после сохранения текст раньше срока.
   *
   * Нужно, чтобы «Начать», крестик и касание поля не ждали две секунды:
   * человек уже начал новое действие, и старый текст в поле ему мешает.
   */
  function clearSavedText() {
    if (savedTimer.current) {
      clearTimeout(savedTimer.current);
      savedTimer.current = null;
    }
    setSavedText("");
  }
  function newDraft() {
    if (saving.current) return;
    cancelRecording();
    // Показанный результат предыдущего сохранения к новому черновику
    // отношения не имеет: убираем сразу, не дожидаясь таймера.
    clearSavedText();
    const fresh = blank(state?.reminders.length || 0);
    draftRef.current = fresh;
    setDraft(fresh);
    setCreating(false);
    setMessage("");
    setNote("");
    showLive("");
    // Поле снова показывает черновик: своего текста у человека в нём нет.
    showTyped(false);
  }
  /**
   * Убирает одно срабатывание, не трогая остальные даты.
   *
   * Для правила на несколько дат «удалить» напоминание целиком было бы
   * слишком грубо: человек убирает карточку одного дня. Остальные даты
   * остаются, а убранная попадает в исключения расписания.
   *
   * Сначала карточка уезжает вправо, и только потом исчезает из списка.
   * Удаление без анимации выглядит как рывок: карточка пропадает мгновенно,
   * и непонятно, что именно удалилось.
   */
  async function removeOne(entry) {
    setRemoving((v) => [...v, entry.id]);
    // Звук стартует вместе с движением, а не после него: карточка уже поехала,
    // и звук должен совпадать с началом, иначе уезд выглядит беззвучным.
    playUiSound("delete", { enabled: settings.uiSounds !== false });
    await new Promise((r) => setTimeout(r, motionMs(CARD_LEAVE_MS)));
    try {
      const rule = state.reminders.find((r) => r.id === entry.reminderId);
      // Последняя дата правила — удаляем само напоминание, а не только
      // срабатывание. Иначе от него оставалась бы пустая запись, а у
      // сработавшего напоминания ещё и запись о показе: карточка
      // возвращалась на место, и удаление выглядело несработавшим.
      // skipOccurrence сам разбирает прошедшие срабатывания: их нельзя
      // «пропустить», только снять. Сироту (правило уже удалено, запись о
      // показе осталась) снимаем напрямую — иначе карточка не уходила.
      //
      // У повтора (ежедневно, каждый четверг) последнего дня нет: удаление
      // карточки — это «убрать этот день», а всё правило убирает отдельный
      // ответ в окне выбора. Раньше повтор здесь считался правилом с одной
      // датой, и одна карточка стирала всю серию.
      const recurring = rule ? !["dates", "once"].includes(rule.schedule.kind) : false;
      const last =
        !!rule &&
        !recurring &&
        ruleDates(rule).filter((d) => d !== entry.date).length === 0;
      setState(
        last
          ? await deleteReminder(entry.reminderId)
          : await (rule
              ? skipOccurrence(entry.reminderId, entry.at)
              : dismissOccurrence(entry.reminderId, entry.at)),
      );
      setMessage("");
    } catch (e) {
      setMessage(e.message);
    } finally {
      setRemoving((v) => v.filter((id) => id !== entry.id));
    }
  }
  /**
   * Границы перекидного поля для карточки.
   *
   * Сверху всегда 24:00 — на большее время суток не бывает (требование
   * владельца 03.12.2026). Снизу: у сегодняшней карточки — ближайшая будущая
   * минута, у будущего дня — полночь: прошедшее время поставить нельзя.
   *
   * У повтора («каждый четверг») 24:00 поставить некуда — у правила нет
   * одного дня, к которому его приписать. Для повтора поле заканчивается
   * на 23:59.
   */
  function flipBounds(entry, rule) {
    const b = timeBoundsFor(entry.date, Date.now(), rule);
    const recurring =
      rule && !["dates", "once"].includes(rule.schedule?.kind || "once");
    return recurring ? { ...b, max: Math.min(b.max, END_OF_DAY - 1) } : b;
  }
  /**
   * Проверяет новое время до записи.
   *
   * Прошедшее время раньше молча переносило напоминание на следующий день.
   * Владелец этого не хочет: «ограничение на коррекцию времени только данной
   * датой... прошедшее время поставить нельзя» (03.12.2026). Теперь вместо
   * тихой подмены дня — понятное сообщение, а день остаётся прежним.
   *
   * @returns {boolean} можно ли сохранять
   */
  function timeIsAcceptable(entry, rule, time) {
    if (!time || !/^\d{1,2}:\d{2}$/.test(time)) {
      setMessage("Укажите время в формате чч:мм, например 19:30.");
      return false;
    }
    // Единственное время с часом 24 — это «24:00», полночь следующего дня.
    // Всё, что выше 23:59, кроме него, не существует.
    if (!Number.isFinite(parseTimeMinutes(time))) {
      setMessage("Такого времени не бывает: время — от 00:00 до 24:00.");
      return false;
    }
    const recurring = !["dates", "once"].includes(rule?.schedule?.kind);
    // У повтора время одно на все дни и дня у него нет: 24:00 приписать не к
    // чему, поэтому граница повтора — 23:59. Прошедшее время у повтора тоже
    // допустимо: сработает в следующий раз, в свой день.
    if (recurring) {
      if (time === "24:00") {
        setMessage("Для повтора время — от 00:00 до 23:59.");
        return false;
      }
      return true;
    }
    try {
      resolveNewTime(entry, time, rule);
      return true;
    } catch (e) {
      setMessage(e.message);
      return false;
    }
  }
  /**
   * Открывает правку времени по долгому нажатию.
   *
   * Спрашиваем, только когда выбор действительно есть:
   *  - одиночное напоминание (одна дата) — сразу поле времени;
   *  - повтор — сразу поле времени: по одному дню повтор перенести нельзя,
   *    время в нём одно на все дни; верхняя граница у повтора 23:59;
   *  - правило на несколько дат — окно «только этот день или все даты».
   *    Владелец просил именно это: «менять только сегодня или на все
   *    запланированные даты».
   */
  function openTimeEditor(entry, rule) {
    // Сработавшее напоминание не правится — ни по времени, ни по тексту.
    //
    // Требование владельца (02.12.2026): «сработавшие напоминания не должны
    // никак редактироваться... Их можно только удалить». Раньше удержание
    // открывало поле времени и у прошедшей карточки: человек ставил новое
    // время, но день оставался сегодняшним — и в 23 часа любое новое время
    // оказывалось в прошлом. Правило оставалось без будущих дат, карточка
    // пропадала из списка. Отсюда и жалоба «напоминание пропадает после
    // сохранения». Теперь такой карточке доступно только удаление.
    if (entryIsPast(entry)) {
      setMessage(
        "Это напоминание уже сработало. Его нельзя изменить — только удалить.",
      );
      return;
    }
    playUiSound("edit", { enabled: settings.uiSounds !== false });
    if (needsDaySplit(rule)) {
      setScope({
        action: "time",
        rule,
        event: entry,
        ...occurrenceScope(rule, entry.date),
        wording: scopeWording(rule, entry.date),
      });
      setModal("scope");
      return;
    }
    setEditingTime(entry.id);
    setTimeEdits((v) => ({ ...v, [entry.id]: entryTime(entry) }));
  }
  /**
   * Меняет время одного срабатывания.
   *
   * Без окна: показываем поле ввода времени рядом с карточкой. Человек
   * ставит новое время, нажимает «Готово» — и время перенесено. Остальные
   * даты правила не трогаем: смена времени одного дня не должна двигать
   * серию. Само правило переноса живёт в domain/time-edit.js и проверяется
   * тестом: там же описана причина прежнего дефекта «старое время осталось,
   * новое добавилось».
   */
  async function changeTimeOne(entry, rule) {
    // Страховка на случай, если карточка успела сработать, пока открыто поле:
    // сработавшее не меняем, только удаляем.
    if (entryIsPast(entry)) {
      setEditingTime(null);
      setMessage(
        "Это напоминание уже сработало. Его нельзя изменить — только удалить.",
      );
      return;
    }
    const time = timeEdits[entry.id];
    if (!timeIsAcceptable(entry, rule, time)) return;
    // У повтора («каждый четверг») перенести только один день нельзя: в
    // правиле хранится одно время на все дни. Раньше такая правка молча
    // превращала повтор в одну дату — человек терял серию. Теперь у повтора
    // меняется время всего правила: то же действие, что «изменить время
    // везде», и старое время заменяется новым по всему списку.
    if (!["dates", "once"].includes(rule.schedule.kind)) {
      try {
        // У повтора время одно на все дни, и дня у него нет: 24:00 приписать
        // не к чему, поэтому поле у повтора заканчивается на 23:59.
        if (time === "24:00") {
          setMessage("Для повтора время — от 00:00 до 23:59.");
          return;
        }
        const shifted = applyTimeToRule(rule, entry, time);
        setState(await putReminder(shifted));
        setTimeEdits((v) => {
          const next = { ...v };
          delete next[entry.id];
          return next;
        });
        setEditingTime(null);
        setMessage("");
        playUiSound("confirm", { enabled: settings.uiSounds !== false });
      } catch (e) {
        setMessage(e.message);
      }
      return;
    }
    try {
      // Один день: у него время заменяется, у соседних дней серии — нет.
      const shifted = retimeOccurrence(rule, entry, time);
      setState(await putReminder(shifted));
      setTimeEdits((v) => {
        const next = { ...v };
        delete next[entry.id];
        return next;
      });
      setEditingTime(null);
      // Успех виден по самой карточке — новое время уже стоит в ней.
      setMessage("");
      playUiSound("confirm", { enabled: settings.uiSounds !== false });
    } catch (e) {
      setMessage(e.message);
    }
  }
  /**
   * Меняет время во всём правиле: старое время заменяется новым, а моменты,
   * отмеченные как пропущенные, снимаются — они относились к прежнему
   * времени. Повтор остаётся повтором, список дат — списком дат.
   */
  function applyTimeToRule(rule, entry, time) {
    const times = [...new Set(rule.schedule.times || [entryTime(entry)])];
    const oldTime = entryTime(entry);
    const nextTimes = [
      ...new Set(times.map((t) => (t === oldTime ? time : t))),
    ].sort();
    return {
      ...rule,
      schedule: { ...rule.schedule, times: nextTimes, excludedInstants: [] },
    };
  }
  /**
   * Меняет время на всех датах правила.
   *
   * Раньше здесь открывался редактор главной (editRule): человека
   * перебрасывало на другой экран с полем ввода, хотя он просил только
   * поправить время. Теперь время меняется на месте, в той же карточке:
   * открывается то же перекидное поле, что и для одного дня, но применённое
   * ко всем датам сразу.
   */
  async function changeTimeAll(rule, entry) {
    if (entryIsPast(entry)) {
      setMessage(
        "Это напоминание уже сработало. Его нельзя изменить — только удалить.",
      );
      return;
    }
    setEditingTimeAll({ rule, event: entry });
    setTimeEdits((v) => ({ ...v, [entry.id]: entry.time }));
  }
  /**
   * Применяет новое время ко всем датам правила.
   *
   * Старое время заменяется новым во всём списке: если было «09:00 и 12:00»,
   * а человек поменял 09:00 на 10:00, станет «10:00 и 12:00». Так же
   * снимаются отметки о пропущенных срабатываниях на старом времени —
   * иначе перенесённое время могло оказаться исключённым.
   */
  async function applyTimeEverywhere() {
    const target = editingTimeAll;
    if (!target) return;
    const { rule, event } = target;
    if (entryIsPast(event)) {
      setEditingTimeAll(null);
      setMessage(
        "Это напоминание уже сработало. Его нельзя изменить — только удалить.",
      );
      return;
    }
    const time = timeEdits[event.id];
    if (!timeIsAcceptable(event, rule, time)) return;
    try {
      // Время показанной карточки берём из самого момента срабатывания:
      // у правила с несколькими временами строка расписания может не
      // совпасть с тем, что человек видит. Раньше сравнение шло по
      // event.time, и при несовпадении старое время оставалось в списке —
      // после переноса появлялась вторая карточка.
      const oldTime = entryTime(event);
      const times = [...new Set(rule.schedule.times || [])];
      // Каждый день проверяется отдельно: там, где новое время уже прошло,
      // правка отклоняется с сообщением, а не переносит день на соседний
      // (требование владельца 03.12.2026 — «ограничение на коррекцию времени
      // только данной датой»).
      //
      // День карточки берём, если списка дат у правила нет: так выглядит
      // разовое напоминание. Без этой подстановки список получился бы пустым
      // и правило осталось бы вовсе без дней.
      const days = rule.schedule.dates?.length
        ? rule.schedule.dates
        : [event.date];
      const recurring = !["dates", "once"].includes(rule.schedule.kind);
      if (recurring) {
        // У повтора время одно на все дни, и день не приписан: 24:00 в таком
        // правиле хранить негде. Проверяем только саму запись времени.
        if (!/^\d{1,2}:\d{2}$/.test(time) || time === "24:00") {
          setMessage("Для повтора время — от 00:00 до 23:59.");
          return;
        }
      } else {
        // Каждый день проверяется отдельно, по его же «сейчас»: прошедшее
        // время отклоняется, а не переносит день на соседний.
        //
        // Дни, которые уже целиком прошли, не проверяем: у серии они могли
        // остаться в списке с прошлых недель, и из-за них нельзя было бы
        // поправить время будущих дней. Прошедшая карточка правится не здесь
        // (entryIsPast закрывает её раньше).
        const today = localDate();
        for (const d of days) {
          if (d < today) continue;
          try {
            resolveNewTime(
              { date: d, at: instantOf(d, entryTime(event), rule) },
              time,
              rule,
            );
          } catch (e) {
            setMessage(`День ${dateLabel(d)}: ${e.message}`);
            return;
          }
        }
      }
      // 24:00 — это полночь следующего дня: в расписании такого времени нет.
      const storedTime = time === "24:00" ? "00:00" : time;
      const nextStored = [
        ...new Set(times.map((t) => (t === oldTime ? storedTime : t))),
      ].sort();
      const movedDates = days.map((d) => wallDateFor(d, time));
      // Повтор остаётся повтором: раньше здесь безусловно ставился kind
      // "dates", и «каждый четверг» после смены времени превращался в одну
      // дату. Для правила на несколько дат это по-прежнему нужно: без kind
      // "dates" список дат не удержать.
      const shifted = recurring
        ? {
            ...rule,
            schedule: {
              ...rule.schedule,
              times: nextStored,
              excludedInstants: [],
            },
          }
        : {
            ...rule,
            schedule: {
              ...rule.schedule,
              kind: "dates",
              // День меняется только при 24:00 — это полночь следующего дня.
              // Прошедшее время сюда не доходит: оно отклонено выше.
              dates: [...new Set(movedDates)].sort(),
              times: nextStored,
              // Отметки о пропуске относились к старому времени: после
              // переноса они бы указывали на момент, которого больше нет.
              excludedInstants: [],
            },
          };
      setState(await putReminder(shifted));
      setEditingTimeAll(null);
      setTimeEdits((v) => {
        const next = { ...v };
        delete next[event.id];
        return next;
      });
      setMessage("");
      playUiSound("confirm", { enabled: settings.uiSounds !== false });
    } catch (e) {
      setMessage(e.message);
    }
  }
  /**
   * Удаляет все напоминания выбранного дня.
   *
   * Считаем по дню, а не по правилу: у правила может быть несколько времён,
   * и убирать его целиком из-за одного дня нельзя — пострадали бы другие дни.
   */
  async function clearDay(date) {
    const targets = entries.filter((e) => e.date === date);
    if (!targets.length) return;
    setClearingDay(true);
    // Карточки уезжают вправо все сразу: так видно, что удаляется именно
    // весь день, а не одна строка.
    setRemoving(targets.map((e) => e.id));
    playUiSound("delete", { enabled: settings.uiSounds !== false });
    await new Promise((r) => setTimeout(r, motionMs(CARD_LEAVE_MS)));
    try {
      // Каждый шаг берёт состояние, полученное предыдущим. Если читать
      // исходное состояние, шаги перезапишут друг друга и сохранится
      // результат только последнего — часть напоминаний вернулась бы.
      let next = state;
      let failed = 0;
      for (const e of targets) {
        const rule = next.reminders.find((r) => r.id === e.reminderId);
        // Правила может не быть: запись о показе осталась после удаления.
        // Такие карточки тоже убираем, иначе «Удалить всё» оставляло их.
        if (!rule) {
          try {
            next = await dismissOccurrence(e.reminderId, e.at);
          } catch {
            failed++;
          }
          continue;
        }
        const recurring = rule
          ? !["dates", "once"].includes(rule.schedule.kind)
          : false;
        const others = recurring
          ? [date]
          : ruleDates(rule).filter((d) => d !== date);
        try {
          next =
            others.length > 0
              ? await skipOccurrence(e.reminderId, e.at)
              : await deleteReminder(e.reminderId);
        } catch {
          // Одна неудача не должна останавливать уборку всего дня: раньше
          // первая же ошибка прерывала цикл, и часть событий оставалась.
          failed++;
        }
      }
      setState(next);
      // Успех виден по пустому дню — пузыря не показываем. А вот неполная
      // уборка это сбой: часть напоминаний осталась, и об этом надо сказать.
      setMessage(
        failed
          ? `Не удалось удалить напоминаний: ${failed} из ${targets.length}`
          : "",
      );
      playUiSound("confirm", { enabled: settings.uiSounds !== false });
    } catch (e) {
      setMessage(e.message);
    } finally {
      setClearingDay(false);
      setRemoving([]);
    }
  }
  async function persist(r) {
    let token;
    try {
      if (billingConfigured) token = (await reserveQuota(r.id)).token;
      // Предел на день передаётся в репозиторий явно: без подписки — три
      // напоминания, с подпиской — техническая граница в 24.
      const s = await putReminder(r, {
        reservation: token,
        maxPerDay: dailyLimit(bill),
      });
      const stored = s?.reminders?.find((item) => item.id === r.id);
      if (
        !stored ||
        stored.enabled === false ||
        !(Number(stored.nextTriggerAt) > Date.now())
      )
        throw Error(
          "Не удалось подтвердить сохранение и постановку сигнала. Напоминание осталось в черновике.",
        );
      setState(s);
      if (token)
        try {
          await commitQuota(token);
        } catch {
          const pending = JSON.parse(
            localStorage.getItem("raminde.pendingQuota") || "[]",
          );
          localStorage.setItem(
            "raminde.pendingQuota",
            JSON.stringify([...new Set([...pending, token])]),
          );
        }
    } catch (e) {
      if (token) await releaseQuota(token).catch(() => {});
      throw e;
    }
  }
  async function save() {
    if (saving.current) return;
    document.activeElement?.blur?.();
    saving.current = true;
    setBusy(true);
    try {
      if (starting.current || recording.current) {
        const recognized = await finishDictation({
          task: recognitionTask.current,
          session: () => recording.current,
        });
        if (!isNative()) await playDictationDoneCue();
        if (!recognized && !draftRef.current.text?.trim())
          throw Error(
            "Речь не распознана. Нажмите «Начать» или напечатайте напоминание.",
          );
      }
      const current = draftRef.current;
      // Переспрос о неоднозначном разборе — до сохранения.
      //
      // Раньше роль подтверждения играло поле ввода: человек правил текст
      // руками. Этого не хватает там, где разбор формально верен, но значение
      // можно понять двояко: «в час» — 13:00 или 01:00, «полчетвёртого» —
      // 15:30 или 03:30. Молча выбранное дневное чтение сработало бы ночью,
      // если человек имел в виду ночь.
      //
      // Спрашиваем один раз: выбор запоминается в hourChoice, и повторное
      // нажатие «Готово» уже сохраняет.
      if (!hourChoice && wantsTimeConfirmDraft(current)) {
        saving.current = false;
        setBusy(false);
        setHourChoice(
          current.doubts.find((d) => d.kind === "hour")?.chosen || "",
        );
        return;
      }
      const rule = buildGroup(current, Date.now(), {
        allowPast: state?.reminders.some((r) => r.id === current.id),
      });
      // Проверяем до сохранения, чтобы сообщение появилось сразу и в том же
      // виде, что и при сохранении. Без подписки предел — три напоминания в
      // день, с подпиской — технический максимум 24 (по числу часов).
      assertDailyCapacity(state.reminders, [rule], {
        fired: state.fired,
        maxPerDay: dailyLimit(bill),
      });
      await persist(rule);
      // Что показать в поле вместо мгновенной очистки.
      //
      // Важно, ЧТО здесь читается: «живые» liveRef/typedRef, а не live/typed из
      // замыкания обработчика.
      //
      // На холодном старте модель строится около десяти секунд. Человек
      // нажимает «Готово» раньше, чем появился текст: на момент нажатия поле
      // пустое, и в замыкании лежит пустота. Распознавание догружается уже
      // внутри ожидания выше — текст приходит в liveRef, но в замыкании его
      // нет. Сохранение подставляло пустое shown, очищало поле, а пришедший
      // текст мелькал на доли секунды и затирался (жалоба владельца
      // 30.11.2026). Теперь берётся то, что человек видит уже после
      // распознавания.
      const shown = shownAfterSave({
        typed: typedRef.current,
        live: liveRef.current,
        draft: current,
      });
      const fresh = blank(
        state.reminders.length +
          (state.reminders.some((r) => r.id === rule.id) ? 0 : 1),
      );
      draftRef.current = fresh;
      setDraft(fresh);
      showLive("");
      setCreating(false);
      // При успехе пузыря не показываем: человек видит, что поле очистилось
      // и напоминание ушло в список. Всплывающее сообщение — только про сбой.
      //
      // Исключение — дата. Если её не назвали голосом и не отметили на
      // календаре, напоминание встаёт на сегодня. Молчать об этом нельзя:
      // сказанное «завтра» осталось бы у человека в голове, а сработало бы
      // сегодня. Но это и не ошибка — поэтому пояснение идёт тихой строкой
      // под полем, а не пузырём поверх экрана.
      setNote(dateNote(current));
      setMessage("");
      // Поле не очищается сразу: распознанная фраза остаётся видимой
      // SHOWN_AFTER_SAVE_MS. Раньше очистка шла в этом же действии, и текст
      // жил на экране 250–570 мс — прочитать его было невозможно (жалоба
      // владельца от 29.11.2026). Теперь поле занято ещё две секунды, зато
      // видно и текст, и дату, и время.
      if (shown) {
        if (savedTimer.current) clearTimeout(savedTimer.current);
        setSavedText(shown);
        showTyped(false);
        savedTimer.current = setTimeout(() => {
          savedTimer.current = null;
          setSavedText("");
        }, SHOWN_AFTER_SAVE_MS);
      } else {
        // Показывать нечего (пустая диктовка) — очищаем сразу, как раньше.
        showTyped(false);
      }
    } catch (e) {
      setCreating(false);
      setMessage(e.message);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  /**
   * Отделяет один день группы в самостоятельное напоминание.
   *
   * Нужно для правки текста «только в этот день»: текст в приложении хранится
   * у всей группы сразу, поэтому «поменять текст только одного дня» можно
   * только отделив этот день в своё напоминание. Новая запись повторяет текст
   * и время исходной, а в группе этот день исключается — иначе на один момент
   * пришлось бы два напоминания, а правило «одно напоминание на одно время»
   * не разрешает этого.
   *
   * Возвращает новое напоминание, чтобы его же открыть в редакторе.
   */
  async function splitDayAsOwn(rule, entry) {
    const kind = rule.schedule.kind;
    const single = {
      ...rule,
      id: uid(),
      enabled: true,
      // Фраза редактирования привязана к тексту и датам. Если её не
      // переписать, редактор покажет прежнюю фразу исходной группы — и
      // человек будет править текст, которого уже нет на карточке.
      phrase: "",
      selectedDates: [],
      dates: [entry.date],
      times: [entry.time],
      schedule: {
        kind: "dates",
        dates: [entry.date],
        times: [entry.time],
        timezone: rule.schedule.timezone,
        excludedInstants: [],
      },
    };
    // Фразу собираем явно из текста, времени и дня. Брать editorPhrase здесь
    // нельзя: она опирается на старый phrase, и в поле ввода оказалась бы
    // фраза всей группы («Завтра и 4 декабря …») у одного дня.
    single.phrase = `${dateLabel(entry.date)} в ${entry.time} ${single.text}`;
    let rest;
    if (kind === "dates") {
      rest = {
        ...rule,
        schedule: {
          ...rule.schedule,
          dates: ruleDates(rule, entry.date).filter((d) => d !== entry.date),
        },
      };
      // Группа без дней не должна висеть включённой.
      if (!rest.schedule.dates.length) rest.enabled = false;
    } else {
      // Повтор: исключаем конкретный момент, остальная серия цела.
      rest = {
        ...rule,
        schedule: {
          ...rule.schedule,
          excludedInstants: [
            ...new Set([
              ...(rule.schedule.excludedInstants || []),
              zonedTime(entry.date, entry.time, rule.schedule.timezone),
            ]),
          ],
        },
      };
    }
    // У группы тоже переписываем фразу: в ней остался день, который теперь
    // живёт отдельно. Иначе, открыв группу пером, человек увидел бы в поле
    // дату, которой в группе больше нет.
    rest.phrase = "";
    rest.dates = rest.schedule.dates || rule.dates;
    rest.times = rest.schedule.times || rule.times;
    rest.phrase =
      rest.dates?.length && rest.times?.length
        ? `${rest.dates.map(dateLabel).join(", ")} в ${rest.times.join(", ")} ${rest.text}`
        : `${rest.text}`;
    // Порядок важен, и раньше он был неверным: новое напоминание создавалось
    // первым, а день ещё оставался в группе. Проверка «одно напоминание на
    // одно время» срабатывала, отделение падало с сообщением «На это время
    // назначено другое напоминание», и человек видел ошибку вместо правки.
    // Поэтому сначала освобождаем день в группе, потом занимаем его новым.
    await putReminder(rest);
    try {
      await putReminder(single);
    } catch (e) {
      // Новое напоминание не создалось — возвращаем группу как было, иначе
      // день просто пропал бы из расписания без всякого напоминания.
      await putReminder(rule);
      setState(await getState());
      throw e;
    }
    setState(await getState());
    return single;
  }
  /**
   * Открывает окно правки ТЕКСТА (перо в карточке).
   *
   * Раньше перо уводило в общий редактор на главной, где поле — целая фраза
   * с датой и временем. Стирая из поля «лишнее», человек вместе с текстом
   * стирал и расписание: проверено на телефоне — правка текста там просто не
   * сохранялась. Здесь правится один текст, расписание не трогается.
   */
  function openTextEditor(rule, event) {
    // Сработавшее напоминание не правится и по тексту — только удаляется.
    // Требование владельца (02.12.2026), см. openTimeEditor.
    if (entryIsPast(event)) {
      setMessage(
        "Это напоминание уже сработало. Его нельзя изменить — только удалить.",
      );
      return;
    }
    setTextEdit({ rule, event });
    setModal("text");
  }
  /** Сохраняет новый текст, не меняя ни одной даты и ни одного времени. */
  async function saveTextOnly(newText) {
    const target = textEdit;
    if (!target) return;
    setTextSaving(true);
    try {
      // Гарантия «одно напоминание на одно время»: заменяем только текст,
      // расписание берём у самого правила байт в байт.
      const next = { ...target.rule, text: newText, phrase: "" };
      next.phrase = descriptionForText(next);
      setState(await putReminder(next));
      setModal(null);
      setTextEdit(null);
      setMessage("Текст напоминания изменён.");
      playUiSound("confirm", { enabled: settings.uiSounds !== false });
    } catch (e) {
      setMessage(e.message);
    } finally {
      setTextSaving(false);
    }
  }
  /**
   * Короткая подпись «когда» для карточки и редактора: «02.12 в 15:30».
   * Нужна, чтобы после правки текста фраза правила описывала его же дни,
   * а не дни, которых в нём уже нет.
   */
  function descriptionForText(r) {
    const days = r.schedule?.dates || r.dates || [];
    const times = r.schedule?.times || r.times || [];
    const kind = r.schedule?.kind;
    if (kind && !["dates", "once"].includes(kind)) {
      // У повтора дат-списка нет: подписываемся самим текстом и временем.
      return `${(times.length ? times.map((t) => `в ${t}`).join(", ") + " " : "")}${r.text}`;
    }
    if (days.length && times.length)
      return `${days.map(dateLabel).join(", ")} в ${times.join(", ")} ${r.text}`;
    return r.text;
  }
  function editRule(r) {
    if (recording.current || starting.current) {
      setMessage("Сначала завершите диктовку кнопкой «Готово».");
      return;
    }
    recording.current?.abort();
    setCreating(true);
    setDraft({
      ...r,
      phrase: editorPhrase(r),
      dates:
        r.schedule.kind === "dates"
          ? r.schedule.dates
          : r.schedule.kind === "once"
            ? [localDate(new Date(r.schedule.at))]
            : [],
      times:
        r.schedule.kind === "once"
          ? [shortTime(r.schedule.at)]
          : r.schedule.times || [],
      schedule: r.schedule.kind === "once" ? null : r.schedule,
      issues: [],
      dateConflict: null,
    });
    showLive("");
    // Открываем правку сохранённого: в поле показывается фраза из черновика,
    // пока человек не тронул его сам.
    showTyped(false);
    setTab("home");
    if (r.schedule.kind === "dates") setMonth(r.schedule.dates[0].slice(0, 7));
  }
  if (!state)
    return (
      <main className={"planner" + (tab === "home" ? " home-screen" : "")}>
        <p>Загружаю…</p>
        {message && <p className="error">{message}</p>}
      </main>
    );
  const settings = state.settings;
  // Что написать в настройках про загрузку распознавания.
  //
  // Три случая: идёт прямо сейчас, измерено в этой сессии, измерено раньше и
  // сохранено. Отдельная ветка для «ещё не измерено» — иначе в строке стоял
  // бы прочерк без объяснения, и это выглядело бы как поломка.
  const modelStatusText = modelLoading
    ? "готовится"
    : formatLoadSeconds(modelMs ?? loadModelMs()) !== "—"
      ? `готово за ${formatLoadSeconds(modelMs ?? loadModelMs())}`
      : "время загрузки ещё не измерено";
  const voiceActive = voice !== "idle";
  const composing = creating || voiceActive;
  // Микрофон уже открыт, но распознавание ещё не может работать: модель
  // строится. Кнопка при этом должна показывать «Готово» — запись идёт, и
  // человек говорит не зря: звук распознается, как только модель построится.
  const startingVoice = voice === "starting";
  const dates = draft.dates;
  // Срок раздачи для знакомых. В обычной сборке движок помечает доступ
  // признаком noExpiry, и тогда ни остаток суток, ни метка «Демоверсия» не
  // показываются: ограничения в этой версии нет (владелец, 05.12.2026).
  const unlimited = termUnlimited(state.access);
  const trial = bill?.trialEndsAt || state.access?.trialEndsAt,
    active = bill ? bill.active : accessActive(state.access);
  const daysLeft = Math.max(0, Math.ceil((trial - Date.now()) / 86400000));
  const shownEntries = dayFilter
    ? entries.filter((e) => e.date === dayFilter)
    : entries;
  return (
    <main className={"planner" + (tab === "home" ? " home-screen" : "")}>
      <div className="planner-content">
        {/* Пузырь — только про сбой: что-то не сохранилось, не удалилось,
            нет разрешения. Подтверждения успеха и пояснения живут без него. */}
        {message && (
          <div className="floating-bubble" role="alert" aria-live="assertive">
            <span>{message}</span>
            <button
              className="icon-button"
              aria-label="Скрыть сообщение"
              onClick={() => setMessage("")}
            >
              <Icon name="close" size={18} />
            </button>
          </div>
        )}
        {/* Тихое пояснение: на какую дату записали, что нужно разрешить.
            Это не сбой, поэтому строкой, а не пузырём поверх экрана. */}
        {note && (
          <p className="editor-note" role="status">
            {note}
          </p>
        )}
        {tab === "home" && (
          <div className="focus-home">
            <header className="focus-header">
              {/* Название приложения по-русски.
                  Раньше здесь стояло «remind me.» — английская надпись на
                  главном экране русского приложения. Подпись под иконкой
                  уже «Напомни», а внутри было другое имя: человек видел два
                  разных названия одного приложения.
                  Точка заменена на многоточие по просьбе владельца
                  (03.12.2026): «В названии "Напомни" добавь многоточие в
                  конце». Три точки остаются знаком фирменного стиля — они
                  часть надписи, а не знак препинания в предложении. */}
              <span className="brand-wordmark" aria-label="Напомни...">
                Напомни<span>...</span>
              </span>
              {/* Метка сборки для знакомых.
                  Владелец 04.12.2026: «пункт 5 убрать. Вместо него написать
                  "Демоверсия"». Показывается только в демо-сборке: в обычной
                  версии ограничения нет, и метка вводила бы в заблуждение
                  (владелец, 05.12.2026: «убрать срок из обычной сборки»). */}
              {!unlimited && <span className="demo-badge">Демоверсия</span>}
              <button
                className="icon-button settings-link"
                aria-label="Настройки"
                disabled={voiceActive || busy}
                onClick={() => {
                  setTab("settings");
                  setMessage("");
                }}
              >
                <NavIcon name="settings" />
              </button>
            </header>
            <section className="focus-editor" aria-label="Напоминание">
              <button
                className="icon-button clear-editor"
                aria-label="Очистить напоминание"
                disabled={busy}
                onClick={newDraft}
              >
                <Icon name="close" />
              </button>
              <label className="sr-only" htmlFor="event-text">
                Текст напоминания и время
              </label>
              <textarea
                id="event-text"
                ref={editorRef}
                value={savedText || (typed ? live : editorPhrase(draft))}
                readOnly={voiceActive || busy || !!savedText}
                spellCheck="true"
                style={editorFont ? { fontSize: editorFont + "px" } : undefined}
                // Подсказка исчезает, как только человек коснулся поля.
                //
                // Иначе она мешает: текст подсказки виден, пока поле пустое,
                // и человек начинает печатать поверх него — непонятно, стёр
                // он подсказку или она часть напоминания. Убираем при фокусе
                // и не возвращаем до конца ввода.
                // Подсказка короткая намеренно.
                //
                // Раньше здесь стояло 188 символов: «Нажмите «Начать».
                // Назовите время и событие, например: «в семь утра полить
                // цветы». Даты отметьте на календаре, затем нажмите
                // «Готово»...». В поле ввода это занимало шесть строк, а
                // видно было пять с половиной: последняя строка обрезалась
                // по нижней границе блока. На телефоне с системным размером
                // текста 1.4 обрыв был ещё заметнее. Теперь в поле только
                // пример фразы, а порядок действий и правила дат описаны в
                // подсказке под полем и в окне знакомства — там текст не
                // ограничен высотой поля.
                placeholder={
                  editorFocused
                    ? ""
                    : "Например: «в семь утра полить цветы»"
                }
                onChange={(e) => typePhrase(e.target.value)}
                // Сохранённый текст — не черновик: стоит человеку коснуться
                // поля, показанное убирается и он видит пустое поле, готовое
                // к следующему напоминанию. Не ждём две секунды.
                onFocus={() => {
                  setEditorFocused(true);
                  if (savedText) clearSavedText();
                }}
                onBlur={() => setEditorFocused(false)}
              />
              {/* Полоска загрузки модели: только признак «идёт», без цифры.
                  Секунды намеренно не показываем — владелец просил не
                  засорять главный экран; цифра живёт в настройках, в разделе
                  «Проверка телефона». Полоска не занимает места: она лежит
                  поверх нижней кромки поля и исчезает вместе с загрузкой. */}
              {showModelBar && (
                <span
                  className="model-load-bar"
                  role="progressbar"
                  aria-label="Загрузка модели распознавания речи"
                >
                  <span className="model-load-bar-fill" />
                </span>
              )}
            </section>
            {/* Строка «Понял: …» и пояснение «Слушаю…» убраны по требованию
                владельца (29.11.2026): «Вся информация содержится в поле ввода
                и дата и время. Никаких дополнительных уведомлений быть не
                должно, за исключением ошибок и об ограничениях бесплатной
                версии». Поле и так показывает дату и время цифрами
                («напомни 30.11 в 11:00 полить цветы»), а пояснение во время
                загрузки модели занимало строку и оставалось на экране, когда
                текст уже появился. */}
            {/* Нажатие во время подготовки завершает попытку, а не отменяет
                её: save() дожидается запуска записи и останавливает её, так
                что сказанное не пропадает. Отмена потеряла бы попытку — это
                и был исходный дефект. */}
            <button
              className={
                "focus-record " + (composing ? "is-recording" : "is-ready")
              }
              disabled={busy}
              aria-pressed={voiceActive}
              aria-label={
                busy
                  ? "Сохраняю"
                  : startingVoice
                    ? "Открываю микрофон"
                    : composing
                      ? "Готово"
                      : "Начать"
              }
              onClick={composing ? save : listen}
            >
              <span className="record-symbol" aria-hidden="true">
                {busy ? "..." : composing ? "✓" : "●"}
              </span>
              {/* Кольцо-«эхо» вокруг кнопки: видно, что микрофон слушает.
                  Только когда идёт запись — в покое его нет. */}
              {composing && !busy && (
                <span className="record-pulse" aria-hidden="true" />
              )}
              <span className="record-label">
                {busy
                  ? "Сохраняю..."
                  : startingVoice
                    ? "Открываю микрофон..."
                    : composing
                      ? "Готово"
                      : "Начать"}
              </span>
            </button>
            <Calendar
              month={month}
              onMonth={setMonth}
              sounds={settings.uiSounds !== false}
              selecting={composing}
              dates={composing ? dates : []}
              draftId={draft.id}
              occurrences={marks}
              color={draft.color}
              onDate={(date) => {
                if (busy) return;
                if (composing) pick(date);
                else {
                  setDayFilter(date);
                  setTab("events");
                  setMessage("");
                }
              }}
            />
          </div>
        )}
        {tab === "events" && (
          <section className="agenda">
            <header className="page-title events-title">
              <h1>События</h1>
              <div className="events-tools">
                {/* Шестерёнка здесь, чтобы в настройки можно было попасть
                    прямо из «Событий»: раньше путь был только через главную. */}
                <button
                  className="icon-button settings-link"
                  aria-label="Настройки"
                  disabled={voiceActive || busy}
                  onClick={() => {
                    setTab("settings");
                    setMessage("");
                  }}
                >
                  <NavIcon name="settings" />
                </button>
                <button
                  className="text-button back-home"
                  onClick={() => {
                    setTab("home");
                    setDayFilter(null);
                    setMessage("");
                  }}
                >
                  ← Назад
                </button>
              </div>
            </header>
            {/* День и число событий. Переключателя месяца здесь больше нет:
                в раздел приходят из календаря за конкретным днём, а листать
                месяцы удобнее на главной. */}
            <div className="day-filter">
              <strong>
                {dayFilter ? dateLabel(dayFilter) : "Все события"}
                {" · "}
                {eventCount(shownEntries.length)}
              </strong>
            </div>
            {/* Удаление всего дня — сразу под датой. Надпись и
                переключатель того же вида, что на карточках: включён —
                события на месте, выключили — день очищается. */}
            {dayFilter && shownEntries.length > 0 && (
              <div className="delete-day-row">
                <span className="delete-day-label">
                  {clearingDay ? "Удаляю…" : "Удалить всё"}
                </span>
                <label
                  className="agenda-switch"
                  style={{ "--event-color": "var(--danger)" }}
                >
                  <input
                    type="checkbox"
                    checked
                    disabled={clearingDay}
                    aria-label="Удалить все события этого дня"
                    onChange={() => clearDay(dayFilter)}
                  />
                  <span aria-hidden="true" />
                </label>
              </div>
            )}
            {!shownEntries.length && (
              <div className="empty-agenda">
                <Icon name="bell" size={32} />
                <h2>
                  {dayFilter ? "В этот день нет событий" : "Нет событий"}
                </h2>
                <p>
                  Вернитесь на главную, нажмите «Начать» и выберите день.
                </p>
              </div>
            )}
            {shownEntries.length > 0 && (
              <div className="agenda-list">
                {shownEntries.map((e) => {
                  const rule = state.reminders.find(
                    (r) => r.id === e.reminderId,
                  );
                  const past = e.at < Date.now();
                  const leaving = removing.includes(e.id);
                  return (
                    <AgendaSlot key={e.id} leaving={leaving}>
                    <article
                      className={
                        "agenda-card" +
                        (past ? " past" : "") +
                        (leaving ? " is-leaving" : "")
                      }
                      style={eventCardStyle(e.color)}
                      // Удержание — на ВСЕЙ карточке: время, текст, пустое
                      // место. Владелец: «нажатие в любой области карточки
                      // напоминания, открывало окно редактирования времени».
                      // Раньше обработчик стоял на текстовой кнопке, и палец
                      // на тексте запускал системное выделение слова — окно
                      // правки не открывалось вообще.
                      //
                      // Переключатель удаления и перо живут в своей панели:
                      // по ним удержание не начинаем, иначе удаление одним
                      // касанием превращалось бы в правку времени.
                      onPointerDown={(ev) => {
                        if (!ev.isPrimary || ev.button !== 0) return;
                        if (!rule) return;
                        // У сработавшего напоминания удержание не начинаем
                        // вовсе: правка времени ему недоступна (только
                        // удаление). Сообщение покажет перо, если человек
                        // попробует изменить текст.
                        if (entryIsPast(e)) return;
                        if (ev.target.closest?.(".agenda-actions")) return;
                        cardPress.current.cancelled = false;
                        cardPress.current.x = ev.clientX;
                        cardPress.current.y = ev.clientY;
                        clearTimeout(cardPress.current.timer);
                        cardPress.current.timer = setTimeout(() => {
                          if (cardPress.current.cancelled) return;
                          cardPress.current.cancelled = true;
                          openTimeEditor(e, rule);
                        }, 600);
                      }}
                      // Отмена по сдвигу стала мягче: палец на стекле почти
                      // всегда смещается на десяток пикселей, и удержание
                      // срывалось. 24 px — уже осознанный свайп, а не дрожь.
                      onPointerMove={(ev) => {
                        if (
                          Math.hypot(
                            ev.clientX - cardPress.current.x,
                            ev.clientY - cardPress.current.y,
                          ) > 24
                        ) {
                          cardPress.current.cancelled = true;
                          clearTimeout(cardPress.current.timer);
                        }
                      }}
                      onPointerUp={() => clearTimeout(cardPress.current.timer)}
                      onPointerCancel={() => {
                        cardPress.current.cancelled = true;
                        clearTimeout(cardPress.current.timer);
                      }}
                      // Системное меню «Копировать / Выделить всё» по долгому
                      // нажатию здесь не нужно: удержание открывает правку
                      // времени.
                      onContextMenu={(ev) => ev.preventDefault()}
                    >
                      <button
                        className="agenda-main"
                        aria-label={`${e.time} ${e.text}. Удерживайте, чтобы изменить время.`}
                        // Короткое нажатие больше ничего не открывает.
                        //
                        // Раньше здесь открывалось старое меню группы
                        // («Изменить группу / Пропустить это срабатывание /
                        // Приостановить группу / Удалить группу»). Владелец
                        // сказал: это старое меню надо убрать. Время теперь
                        // правится долгим нажатием, текст — пером рядом.
                        //
                        // Само удержание живёт на всей карточке (article ниже),
                        // а не здесь: владелец сказал «нажатие в любой области
                        // карточки напоминания». Пока обработчик стоял только
                        // на текстовой кнопке, долгое нажатие по тексту
                        // запускало системное выделение слова, и окно правки
                        // не открывалось.
                        onClick={() => {}}
                      >
                        <time>{e.time}</time>
                        <span>{e.text}</span>
                      </button>
                      <div className="agenda-actions">
                        {/* Переключатель удаляет напоминание. Всегда
                            включён: он показывает, что напоминание есть, а
                            выключение означает удаление. Прошедшее событие
                            убирается так же — это и просили. */}
                        <label className="agenda-switch">
                          <input
                            type="checkbox"
                            checked
                            aria-label={
                              past
                                ? "Удалить прошедшее напоминание"
                                : "Удалить напоминание"
                            }
                            onChange={() => {
                              // Правила может не быть: напоминание уже
                              // удалили, а запись о показе осталась. Раньше
                              // здесь стоял выход, и такая карточка висела
                              // на экране навсегда — удалить её было нечем.
                              playUiSound("delete", {
                                enabled: settings.uiSounds !== false,
                              });
                              const scope = rule ? occurrenceScope(rule, e.date) : null;
                              if (!scope || !scope.ask) {
                                removeOne(e);
                                return;
                              }
                              setScope({
                                action: "delete",
                                rule,
                                event: e,
                                ...scope,
                                wording: scopeWording(rule, e.date),
                              });
                              setModal("scope");
                            }}
                          />
                          <span aria-hidden="true" />
                        </label>
                        {/* Перо правит ТЕКСТ напоминания.
                            Раньше здесь менялось время, а по нажатию на
                            карточку открывалось старое меню группы. Владелец
                            попросил наоборот: долгое нажатие — время, перо —
                            текст. У группового напоминания спрашиваем, менять
                            текст только здесь или везде. */}
                        <button
                          className="agenda-pen"
                          aria-label="Изменить текст напоминания"
                          onClick={() => {
                            if (!rule) return;
                            // Сработавшее напоминание правится только удалением.
                            // Проверяем до окна выбора: иначе «только этот день»
                            // успело бы отделить день от серии, а правку мы бы
                            // потом отклонили.
                            if (entryIsPast(e)) {
                              setMessage(
                                "Это напоминание уже сработало. Его нельзя изменить — только удалить.",
                              );
                              return;
                            }
                            playUiSound("edit", {
                              enabled: settings.uiSounds !== false,
                            });
                            const scope = occurrenceScope(rule, e.date);
                            // Если это одиночное напоминание — спрашивать не о
                            // чем, сразу открываем окно правки текста.
                            if (!scope.ask) {
                              openTextEditor(rule, e);
                              return;
                            }
                            setScope({
                              action: "text",
                              rule,
                              event: e,
                              ...scope,
                              wording: scopeWording(rule, e.date),
                            });
                            setModal("scope");
                          }}
                        >
                          <Icon name="edit" size={18} />
                        </button>
                      </div>
                      {/* Правка времени прямо в карточке: перекидные
                          цифры. Без ухода с экрана — человек видит, к
                          какому дню относится время. */}
                      {editingTime === e.id && (
                        <FlipTimePicker
                          value={timeEdits[e.id] || e.time}
                          soundEnabled={settings.uiSounds !== false}
                          {...flipBounds(e, rule)}
                          onChange={(v) =>
                            setTimeEdits((prev) => ({ ...prev, [e.id]: v }))
                          }
                          onDone={() => changeTimeOne(e, rule)}
                          onCancel={() => setEditingTime(null)}
                        />
                      )}
                      {/* Правка времени сразу на всех датах этой группы.
                          Отдельная панель, потому что действие другое:
                          меняются все даты, а не один день. */}
                      {editingTimeAll?.event?.id === e.id && (
                        <FlipTimePicker
                          value={timeEdits[e.id] || e.time}
                          soundEnabled={settings.uiSounds !== false}
                          {...flipBounds(e, rule)}
                          onChange={(v) =>
                            setTimeEdits((prev) => ({ ...prev, [e.id]: v }))
                          }
                          onDone={applyTimeEverywhere}
                          onCancel={() => {
                            setEditingTimeAll(null);
                            setTimeEdits((prev) => {
                              const next = { ...prev };
                              delete next[e.id];
                              return next;
                            });
                          }}
                        />
                      )}
                    </article>
                    </AgendaSlot>
                  );
                })}
              </div>
            )}
          </section>
        )}
        {tab === "settings" && (
          <section className="planner-settings">
            <header className="page-title">
              <h1>Настройки</h1>
              <button
                className="text-button back-home"
                onClick={() => {
                  setTab("home");
                  setMessage("");
                }}
              >
                ← Назад
              </button>
            </header>
            <div className="settings-card">
              <label className="field">
                Как обращаться
                <input
                  value={settings.name}
                  onChange={(e) => setting({ name: e.target.value })}
                />
              </label>
              <label className="field">
                Как напоминать
                <select
                  value={settings.mode}
                  onChange={(e) => setting({ mode: e.target.value })}
                >
                  {/* Режима «только голосом» здесь больше нет: без
                      уведомления напоминание легко пропустить, а озвучка не
                      оставляет следа в шторке. Сохранённое значение voice
                      переводится в первый режим при чтении настроек — см.
                      normalizeSettings в domain/repository.js. */}
                  <option value="voiceAndNotification">
                    Голосом и уведомлением
                  </option>
                  <option value="notification">Только уведомлением</option>
                </select>
              </label>
              <Toggle
                label="Звук уведомления"
                value={settings.sound}
                onChange={(v) => setting({ sound: v })}
              />
              {settings.sound && (
                <label className="field">
                  Сигнал перед напоминанием
                  <select
                    value={settings.cue || DEFAULT_CUE}
                    onChange={(e) => {
                      setting({ cue: e.target.value });
                      previewCue(e.target.value);
                    }}
                  >
                    {ALERT_CUES.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="secondary cue-preview"
                    onClick={() => previewCue(settings.cue || DEFAULT_CUE)}
                  >
                    Прослушать
                  </button>
                </label>
              )}
              <Toggle
                label="Вибрация"
                value={settings.vibration}
                onChange={(v) => setting({ vibration: v })}
              />
              <Toggle
                label="Напоминать до реакции"
                value={settings.repeat}
                onChange={(v) => setting({ repeat: v })}
              />
              {settings.repeat && (
                <>
                  <label className="field">
                    Интервал повторов, минут
                    <input
                      type="number"
                      min="1"
                      inputMode="numeric"
                      value={numericFieldValue(
                        numDrafts.repeatMinutes,
                        settings.repeatMinutes,
                      )}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setNumDrafts((d) => ({ ...d, repeatMinutes: raw }));
                        const r = parseNumericInput(raw, { min: 1 });
                        // Пустое поле — промежуточное состояние: человек
                        // стирает старое, чтобы набрать новое. Сохранённое
                        // значение при этом не меняем.
                        if (r.value !== null)
                          setting({ repeatMinutes: r.value });
                      }}
                      // Ушли из поля с пустым или негодным содержимым —
                      // возвращаем сохранённое значение, а не оставляем
                      // пустоту и не превращаем её в ноль.
                      onBlur={() =>
                        setNumDrafts((d) => dropDraft(d, "repeatMinutes"))
                      }
                    />
                  </label>
                  <label className="field">
                    Максимум попыток, 0 — без ограничения
                    <input
                      type="number"
                      min="0"
                      inputMode="numeric"
                      value={numericFieldValue(
                        numDrafts.maxAttempts,
                        settings.maxAttempts,
                      )}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setNumDrafts((d) => ({ ...d, maxAttempts: raw }));
                        const r = parseNumericInput(raw, {
                          min: 0,
                          max: 99,
                        });
                        if (r.value !== null) setting({ maxAttempts: r.value });
                      }}
                      onBlur={() =>
                        setNumDrafts((d) => dropDraft(d, "maxAttempts"))
                      }
                    />
                  </label>
                </>
              )}
              <Toggle
                label="Скрывать текст на блокировке"
                value={settings.privateNotification}
                onChange={(v) => setting({ privateNotification: v })}
              />
              <label className="field">
                Тема
                <select
                  value={settings.theme}
                  onChange={(e) => setting({ theme: e.target.value })}
                >
                  <option value="system">Как на устройстве</option>
                  <option value="light">Светлая</option>
                  <option value="dark">Тёмная</option>
                </select>
              </label>
              {/* Анимации. По умолчанию «как на устройстве»: если в телефоне
               * включено «удалить анимацию», приложение их не играет.
               * «Всегда» нужно тем, у кого системная настройка выключена
               * давно и забыта, а движение в приложении нравится. */}
              <label className="field">
                Анимации
                <select
                  value={settings.motion || "system"}
                  onChange={(e) => setting({ motion: e.target.value })}
                >
                  <option value="system">Как на устройстве</option>
                  <option value="always">Всегда</option>
                </select>
              </label>
            </div>
            <div className="settings-card">
              <h2>Доступ</h2>
              <p>
                {unlimited
                  ? "Срок не ограничен: напоминания работают всегда"
                  : active
                    ? `Демонстрационная версия · осталось ${daysLeft} дн.`
                    : "Демонстрационный срок окончен: напоминания не срабатывают"}
              </p>
              <p className="hint">
                Голос, даты словами («завтра», «двадцать пятого декабря»),
                несколько дат на событие и напоминания на любой срок доступны
                всем. {FREE_REMINDERS_PER_DAY === null
                  ? "Предела на день сейчас нет: он мешал в обычный плотный день, и его сняли на время приёмки. Одно правило осталось — на одно и то же время нельзя поставить два напоминания."
                  : "Подписка снимает только дневной предел: с ней можно ставить до 24 напоминаний в день."}{" "}
                {unlimited
                  ? "Сохранённые напоминания звонят всегда: в этой версии срока нет."
                  : active
                    ? "Пока идёт демонстрационный срок, сохранённые напоминания звонят как обычно. После срока они остаются в календаре, но не срабатывают."
                    : "Сохранённые напоминания остаются в календаре и списке, но больше не срабатывают: демонстрационный срок окончен."}
              </p>
              <button
                className="secondary full"
                onClick={() => setModal("access")}
              >
                Подписка и восстановление
              </button>
            </div>
            <div className="settings-card">
              <h2>Данные и конфиденциальность</h2>
              <p className="hint">
                Напоминания, настройки и статистика хранятся только на этом
                телефоне. Текст напоминаний никуда не отправляется.
              </p>
              <button
                className="secondary full"
                onClick={() => setModal("privacy")}
              >
                Политика конфиденциальности
              </button>
            </div>
            <div className="settings-card">
              <h2>Проверка телефона</h2>
              {!isNative() && (
                <p className="hint">
                  Веб-версия — предпросмотр: срабатывания только пока вкладка
                  открыта.
                </p>
              )}
              <p className="hint">
                Уведомления:{" "}
                {{
                  granted: "разрешены",
                  denied: "не разрешены",
                  default: "разрешение не запрошено",
                  unsupported: "не поддерживаются",
                }[perms?.notifications] || "проверяю"}
                .{" "}
                {isNative() &&
                  `Точные будильники: ${perms?.exact ? "разрешены" : "нужно разрешение"}.`}
                {isNative() &&
                  ` Напоминание поверх блокировки: ${perms?.fullscreen ? "разрешено" : "нужно разрешение"}.`}
                {isNative() &&
                  perms?.battery === false &&
                  " Экономия батареи включена: напоминание может задержаться."}
              </p>
              <button
                className="secondary full"
                onClick={() =>
                  requestPermissions()
                    .then(setPerms)
                    .catch((e) => setMessage(e.message))
                }
              >
                Проверить разрешения
              </button>
              {isNative() && perms && !perms.fullscreen && (
                <button
                  className="text-button full"
                  onClick={() =>
                    requestFullscreen()
                      .then(() => permissions())
                      .then(setPerms)
                      .catch((e) => setMessage(e.message))
                  }
                >
                  Разрешить напоминание поверх блокировки
                </button>
              )}
              {isNative() && perms?.battery === false && (
                <button
                  className="text-button full"
                  onClick={() =>
                    requestBattery()
                      .then(() => permissions())
                      .then(setPerms)
                      .catch((e) => setMessage(e.message))
                  }
                >
                  Отключить экономию батареи
                </button>
              )}
              {isNative() && (
                <button
                  className="text-button full"
                  onClick={() =>
                    requestAutostart()
                      .then((r) =>
                        // Подсказка «разрешите автозапуск» — не сбой, а
                        // пояснение: её место в тихой строке, не в пузыре.
                        r?.opened
                          ? setNote(
                              "Разрешите автозапуск для этого приложения — иначе напоминания не восстановятся после перезагрузки телефона.",
                            )
                          : setNote(
                              r?.hint ||
                                "Разрешите автозапуск в настройках приложения.",
                            ),
                      )
                      .catch((e) => setMessage(e.message))
                  }
                >
                  Разрешить автозапуск (для работы после перезагрузки)
                </button>
              )}
              <button
                className="text-button full"
                onClick={() =>
                  speakName(
                    (settings.name ? settings.name + "! " : "") +
                      "Это проверка голоса.",
                  ).catch((e) => setMessage(e.message))
                }
              >
                Послушать голос
              </button>
              {/* Время загрузки модели. Нужно владельцу: он проверяет
                  приложение на разных телефонах и хочет сравнивать их между
                  собой. Измеряет нативная часть, здесь только показываем.
                  Точный процент загрузки показать нельзя — движок не
                  сообщает, сколько уже прочитано из ~70 МБ. */}
              {isNative() && (
                <p className="hint">Распознавание речи: {modelStatusText}.</p>
              )}
              {state.errors?.message && (
                <p className="error">{state.errors.message}</p>
              )}
              {state.recovery && (
                <>
                  <h3>После перезагрузки</h3>
                  <p className="hint">Версия: {state.recovery.appVersion}</p>
                  <p className="hint">
                    Сигнал загрузки:{" "}
                    {state.recovery.bootConfirmed
                      ? "получен"
                      : "не зарегистрирован"}
                    .
                  </p>
                  <p className="hint">
                    Последнее восстановление:{" "}
                    {state.recovery.source === "app_resume"
                      ? "при открытии приложения"
                      : state.recovery.source || "—"}
                    . Сигналов: {state.recovery.scheduled || 0}.
                  </p>
                  {state.recovery.bootConfirmed && (
                    <p className="hint">
                      При загрузке:{" "}
                      {state.recovery.bootRestore?.completedAt
                        ? "завершено"
                        : "не завершено"}
                      , сигналов {state.recovery.bootRestore?.scheduled || 0}.
                    </p>
                  )}
                  {state.recovery.error && (
                    <p className="error">{state.recovery.error}</p>
                  )}
                  <p className="hint">
                    На MIUI разрешите фоновый автозапуск и отключите ограничения
                    батареи для этого приложения.
                  </p>
                </>
              )}
            </div>
          </section>
        )}
      </div>
      {modal === "welcome" && (
        <WelcomeModal
          name={name}
          onName={setName}
          onStart={async () => {
            await setting({ name, onboarded: true });
            setModal(null);
          }}
        />
      )}
      {hourChoice !== null && draft.doubts?.length && (
        <ConfirmTimeModal
          doubts={draft.doubts}
          date={draft.dates?.[0] || draft.selectedDates?.[0] || ""}
          picked={hourChoice}
          onPick={(clock) => {
            // Выбор сразу переносится в черновик: иначе напоминание
            // сработало бы по дневному чтению, а человек выбрал ночное.
            const next = applyHourChoice(draftRef.current, clock, hourChoice);
            draftRef.current = next;
            setDraft(next);
            setHourChoice(clock);
          }}
          onConfirm={async () => {
            // Повторное нажатие «Готово»: разбор уже подтверждён, окно
            // закрыто, и сохранение идёт обычным путём.
            setHourChoice(null);
            await save();
          }}
          onEdit={() => {
            setHourChoice(null);
            setCreating(true);
            setMessage("");
          }}
          onCancel={() => setHourChoice(null)}
        />
      )}
      {draft.dateConflict && !modal && (
        <DateConflictBubble
          onPickCalendar={() => {
            const dates =
              draft.dateConflict.calendarDates ||
              draft.dateConflict.selectedDates;
            const next = {
              ...draft,
              dates,
              selectedDates: dates,
              dateConflict: null,
              schedule: {
                ...defaultSchedule(),
                kind: "dates",
                dates,
                times: draft.times,
              },
            };
            draftRef.current = next;
            setDraft(next);
            setCreating(true);
            setMessage("");
          }}
          onPickText={() => {
            const next = parseEditor(
              editorPhrase(draft),
              {
                ...draft,
                selectedDates: [],
              },
              new Date(),
              { dates: datesFromSpeech.current },
            );
            draftRef.current = next;
            setDraft(next);
            setCreating(true);
            setMessage("");
          }}
        />
      )}
      {modal === "scope" && scope && (
        <ScopeModal
          action={scope.action}
          text={scope.rule.text}
          dateLabel={dateLabel(scope.event.date)}
          wording={scope.wording}
          busy={busy}
          onBack={() => {
            setModal(null);
            setScope(null);
          }}
          onOne={async () => {
            const { action, event, rule } = scope;
            // Сработавшее напоминание только удаляется: время и текст у него
            // не меняются. Проверка до закрытия окна — чтобы окно не закрылось
            // молча без действия.
            if (action !== "delete" && entryIsPast(event)) {
              setModal(null);
              setScope(null);
              setMessage(
                "Это напоминание уже сработало. Его нельзя изменить — только удалить.",
              );
              return;
            }
            setModal(null);
            setScope(null);
            if (action === "delete") {
              await removeOne(event);
              playUiSound("confirm", { enabled: settings.uiSounds !== false });
              return;
            }
            if (action === "time") {
              // «Только этот день» у правила на несколько дат: времена в нём
              // хранятся одним списком на все дни, поэтому сначала отделяем
              // день в своё напоминание — иначе время поменялось бы везде,
              // хотя человек выбрал один день. У повтора такого выбора нет:
              // время в правиле одно, и оно меняется для всей серии.
              try {
                if (needsDaySplit(rule)) {
                  const own = await splitDayAsOwn(rule, event);
                  const id = occurrenceId(own, event.date, event.time) || own.id;
                  setEditingTime(id);
                  setTimeEdits((v) => ({ ...v, [id]: entryTime(event) }));
                } else {
                  setEditingTime(event.id);
                  setTimeEdits((v) => ({ ...v, [event.id]: entryTime(event) }));
                }
              } catch (e) {
                setMessage(e.message);
              }
            } else {
              // Текст только этого дня: день отделяется в своё напоминание,
              // и уже оно открывается в окне правки текста. Иначе поменялся
              // бы текст всей группы — а человек выбрал «только этот день».
              try {
                const own = await splitDayAsOwn(scope.rule, event);
                openTextEditor(own, event);
              } catch (e) {
                setMessage(e.message);
              }
            }
            playUiSound("confirm", { enabled: settings.uiSounds !== false });
          }}
          onAll={async () => {
            const { action, rule, event } = scope;
            // «Все даты» у сработавшего напоминания означало бы правку текста
            // или времени всей серии — это тоже запрещено. Удаление всей серии
            // остаётся доступным.
            if (action !== "delete" && entryIsPast(event)) {
              setModal(null);
              setScope(null);
              setMessage(
                "Это напоминание уже сработало. Его нельзя изменить — только удалить.",
              );
              return;
            }
            setModal(null);
            setScope(null);
            try {
              if (action === "delete") {
                playUiSound("delete", {
                  enabled: settings.uiSounds !== false,
                });
                setState(await deleteReminder(rule.id));
                // Карточки уже нет — подтверждение пузырём не нужно.
                setMessage("");
              } else if (action === "time") {
                // Время меняем на месте: человек просил поправить время, а не
                // открыть редактор на другом экране.
                playUiSound("edit", { enabled: settings.uiSounds !== false });
                changeTimeAll(rule, event);
              } else {
                // Текст всей группы: то же окно правки, расписание не
                // трогается. Раньше здесь открывался общий редактор на
                // главной, и правка текста заодно теряла дату и время.
                playUiSound("edit", { enabled: settings.uiSounds !== false });
                openTextEditor(rule, event);
              }
            } catch (e) {
              setMessage(e.message);
            }
          }}
        />
      )}
      {modal === "privacy" && <PrivacyModal onClose={() => setModal(null)} />}
      {modal === "access" && (
        <AccessModal
          billingConfigured={billingConfigured}
          bill={bill}
          unlimited={unlimited}
          email={email}
          onEmail={setEmail}
          keyValue={key}
          onKey={setKey}
          onClose={() => setModal(null)}
          onCheckout={(plan, mail) =>
            checkout(plan, mail).catch((e) => setMessage(e.message))
          }
          onCheckStatus={() =>
            billingStatus()
              .then(setBill)
              .catch((e) => setMessage(e.message))
          }
          onRecoveryKey={() => recoveryKey().then(setKey)}
          onRestore={(k) =>
            restoreKey(k)
              .then(setBill)
              .catch((e) => setMessage(e.message))
          }
        />
      )}
      {modal === "text" && textEdit && (
        <TextModal
          text={textEdit.rule.text}
          saving={textSaving}
          onSave={saveTextOnly}
          onClose={() => {
            setModal(null);
            setTextEdit(null);
          }}
        />
      )}
      {alarm && (
        <AlarmBox
          key={alarm.id}
          event={alarm}
          settings={settings}
          onAck={(source) => acknowledge(alarm.id, source).then(setState)}
          onSnooze={() => snooze(alarm.id).then(setState)}
        />
      )}
    </main>
  );
}
