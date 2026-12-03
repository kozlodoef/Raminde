// domain/relative-time.js — обороты отсчёта: «через два с половиной часа».
//
// Зачем отдельный модуль. Оборот «через <сколько> <чего>» понимался только для
// целых чисел и для «полтора»: шаблон знал «через два часа» и «через полтора
// часа», но не знал ни «через два с половиной часа», ни «через час с
// половиной», ни «через 60 минут» (двузначный предел), ни «через сто минут»
// (это число в словаре отсутствовало). Отсчёт не находился — и слово «часа»
// внутри него разбиралось как время суток: «через два с половиной часа»
// ставило напоминание на завтра 13:00, а слова «через два с половиной»
// оставались в тексте напоминания.
//
// Поэтому разбор отсчёта живёт в одном месте, а пользуются им три пути:
// разбор фразы (lib/timeParser.js), текст для поля ввода
// (domain/phrase-digits.js) и разбор при сохранении (domain/groups.js, он не
// должен принимать «часа» из отсчёта за время суток).

// Единицы отсчёта. Группа обязательно НЕзахватывающая: иначе она сдвигает
// нумерацию групп во всех шаблонах ниже, и разбор читает не те значения.
const UNIT_SRC =
  "(?:секунд[а-яё]*|сек[а-яё]*|" +
  "минут[а-яё]*|мин[а-яё]*|" +
  "час[а-яё]*|ч|" +
  "дн[а-яё]*|ден[а-яё]*|суток|сут[а-яё]*|" +
  "недел[а-яё]*|" +
  "месяц[а-яё]*|" +
  "год[а-яё]*|лет)";

// Границы слова: в JavaScript \b не считает кириллицу буквами.
const LB = "(?<![\\p{L}\\d])";
const RB = "(?![\\p{L}\\d])";

/**
 * Числительные для отсчёта: от нуля до девятисот девяноста девяти.
 *
 * Словарь времени (time-lexicon.js) кончается на пятидесяти — для часов и
 * минут этого хватало, для отсчёта нет: «через шестьдесят минут», «через сто
 * двадцать минут» встречаются чаще, чем кажется.
 */
const COUNT_ONES = {
  ноль: 0, один: 1, одна: 1, одно: 1, одну: 1, два: 2, две: 2, три: 3,
  четыре: 4, пять: 5, шесть: 6, семь: 7, восемь: 8, девять: 9, десять: 10,
  одиннадцать: 11, двенадцать: 12, тринадцать: 13, четырнадцать: 14,
  пятнадцать: 15, шестнадцать: 16, семнадцать: 17, восемнадцать: 18,
  девятнадцать: 19,
};
const COUNT_TENS = {
  двадцать: 20, тридцать: 30, сорок: 40, пятьдесят: 50, шестьдесят: 60,
  семьдесят: 70, восемьдесят: 80, девяносто: 90,
};
const COUNT_HUNDREDS = {
  сто: 100, двести: 200, триста: 300, четыреста: 400, пятьсот: 500,
  шестьсот: 600, семьсот: 700, восемьсот: 800, девятьсот: 900,
};

const sortByLengthDesc = (words) =>
  Object.keys(words).sort((a, b) => b.length - a.length);

const WORDS_SRC =
  sortByLengthDesc(COUNT_HUNDREDS).join("|") + "|" +
  sortByLengthDesc(COUNT_TENS).join("|") + "|" +
  sortByLengthDesc(COUNT_ONES).join("|");

/**
 * Число словами целиком: «сорок пять», «сто двадцать», «двадцать».
 *
 * Отдельные слова тут не годятся: список альтернатив берёт «сорок» раньше,
 * чем «сорок пять», и хвост «пять» остаётся неразобранным. Поэтому составное
 * число собирается явно: сотни, десятки, единицы — по убыванию разряда.
 */
const WORD_NUM_SRC =
  "(?:(?:" + sortByLengthDesc(COUNT_HUNDREDS).join("|") + ")" +
  "(?:[\\s-]+(?:" + sortByLengthDesc(COUNT_TENS).join("|") + "))?" +
  "(?:[\\s-]+(?:" + sortByLengthDesc(COUNT_ONES).join("|") + "))?" +
  "|(?:" + sortByLengthDesc(COUNT_TENS).join("|") + ")" +
  "(?:[\\s-]+(?:" + sortByLengthDesc(COUNT_ONES).join("|") + "))?" +
  "|(?:" + sortByLengthDesc(COUNT_ONES).join("|") + "))";

/** Число цифрами: «2», «60», «120», «1,5», «2.5». */
const DIGITS_SRC = "\\d{1,4}(?:[.,]\\d{1,2})?";

/** Сколько: цифры, слово числительного или часть («полтора»). */
const AMOUNT_SRC = "полтора|полторы|" + DIGITS_SRC + "|" + WORD_NUM_SRC;

/** Дробная добавка: «с половиной» = +0,5, «с четвертью» = +0,25. */
const FRACTION = "(?:\\s+с\\s+(половиной|четвертью))?";

/**
 * Разделитель внутри составного отсчёта: «2 ч 30 мин», «час и десять минут»,
 * «час, десять минут». Союз «и» люди ставят почти всегда, когда называют
 * часы и минуты после «через»: без него «через час и десять минут» считалось
 * одним часом, а «десять минут» оставалось в тексте напоминания.
 */
const SEP = "(?:\\s+и\\s+|\\s*,\\s*|\\s+)";
/** Вставное слово перед числом: «через час и ещё десять минут». */
const FILLER = "(?:(?:ещё|еще)(?:\\s+и\\s+|\\s+))?";

/** Слово, похожее на глагол действия («позвонить», «поесть», «лечь»). */
const VERB_AFTER = /(?:[а-яёы]ть|сти)$/;
// Тот же признак для шаблона: минуты без слова «минут» принимаются, только
// когда дальше начинается глагол действия («через час и десять позвонить»).
const VERB_SRC = "[а-яё]+(?:ть|сти)";

/** Значение числа, сказанного словами. null — если это не число. */
function wordsValue(text) {
  const parts = String(text)
    .toLowerCase()
    .replaceAll("ё", "е")
    .split(/[\s-]+/)
    .filter(Boolean);
  let total = 0;
  let seen = false;
  for (const p of parts) {
    if (COUNT_HUNDREDS[p] !== undefined) {
      total += COUNT_HUNDREDS[p];
    } else if (COUNT_TENS[p] !== undefined) {
      total += COUNT_TENS[p];
    } else if (COUNT_ONES[p] !== undefined) {
      total += COUNT_ONES[p];
    } else {
      return null;
    }
    seen = true;
  }
  return seen ? total : null;
}

/** Сколько в обороте: число цифрами или словами. null — не разобрали. */
export function amountValue(text) {
  const v = String(text).trim();
  if (/^\d/u.test(v)) {
    const n = Number(v.replace(",", "."));
    return Number.isFinite(n) ? n : null;
  }
  if (/^полтор/u.test(v.toLowerCase().replaceAll("ё", "е"))) return 1.5;
  return wordsValue(v);
}

/** Код единицы: секунда, минута, час, день, неделя, месяц, год. */
function unitCode(word) {
  const w = String(word).toLowerCase().replaceAll("ё", "е");
  if (/^сек/u.test(w)) return "s";
  if (/^мин/u.test(w)) return "min";
  if (/^час/u.test(w) || w === "ч") return "h";
  if (/^(дн|ден|сут)/u.test(w)) return "d";
  if (/^недел/u.test(w)) return "w";
  if (/^месяц/u.test(w)) return "mo";
  if (/^(год|лет)/u.test(w)) return "y";
  return null;
}

/** Сколько миллисекунд в единице (месяц и год считаются календарно ниже). */
const MS = { s: 1000, min: 60000, h: 3600000, d: 86400000, w: 604800000 };

/** Русская подпись единицы для поля ввода. */
function unitLabel(code) {
  return code === "h" ? "ч" : code === "min" ? "мин" : code === "s" ? "с" : code === "d" ? "дн" : code === "w" ? "нед" : code === "mo" ? "мес" : "г";
}

/**
 * Ищет оборот отсчёта во фразе.
 *
 * Понимает:
 *  • «через два часа», «через 60 минут», «через сто минут»;
 *  • «через полтора часа», «через полторы недели», «через полчаса»;
 *  • «через два с половиной часа», «через час с половиной»;
 *  • «через 1,5 часа», «через 2,5 часа»;
 *  • «через 2 ч 30 мин» — так же, как запись показывает само приложение.
 *
 * @param {string} phrase — фраза в любом регистре
 * @returns {{index:number, length:number, match:string,
 *            amount:number, unit:string, minutes:number,
 *            label:string, compound?:{amount:number, unit:string}}|null}
 *   index/length — где во фразе стоит оборот; minutes — сколько всего минут
 *   (для дней и недель — с дробной частью); label — как записать цифрами.
 */
export function findRelative(phrase) {
  const text = String(phrase || "");
  if (!text) return null;
  const lower = text.toLowerCase().replaceAll("ё", "е");
  const at = lower.search(new RegExp(LB + "через" + RB, "u"));
  if (at < 0) return null;
  const tailStart = at + "через".length;
  const tail = lower.slice(tailStart);

  // Хвост после оборота: пробелы и, для составной записи, вторая единица.
  const after = tailStart;

  const build = (amount, unit, fraction, length, compound) => {
    const code = unitCode(unit);
    if (!code) return null;
    const value = amount + (fraction === "половиной" ? 0.5 : fraction === "четвертью" ? 0.25 : 0);
    if (!Number.isFinite(value) || value <= 0) return null;
    const extraMinutes = compound
      ? compound.unit === "h" ? compound.amount * 60
        : compound.unit === "s" ? compound.amount / 60
          : compound.amount
      : 0;
    const minutes =
      code === "h" ? value * 60 + extraMinutes :
      code === "min" ? value + extraMinutes :
      code === "s" ? value / 60 + extraMinutes :
      code === "d" ? value * 1440 :
      code === "w" ? value * 10080 :
      code === "mo" ? value * 43200 :
      value * 525600;
    const match = text.slice(at, at + length);
    return {
      index: at,
      length,
      match,
      amount: value,
      unit: code,
      minutes,
      compound: compound || null,
      label: labelFor(value, code, compound),
    };
  };

  // 1. «полчаса» — отдельное слово.
  let m = tail.match(new RegExp("^\\s+полчаса" + RB, "u"));
  if (m) return build(0.5, "час", null, after - at + m[0].length);

  // 2. «через <сколько>[ с половиной] <единица>[ <сколько> <единица>]».
  // Группы шаблона: 1 — сколько, 2 — доля («с половиной»), 3 — единица.
  m = tail.match(
    new RegExp(
      "^\\s+(" + AMOUNT_SRC + ")" + FRACTION + "\\s+(" + UNIT_SRC + ")" + RB,
      "u",
    ),
  );
  if (m) {
    const amount = amountValue(m[1]);
    if (amount !== null) {
      const unit = m[3];
      let length = after - at + m[0].length;
      // Составная запись: «2 ч 30 мин». Так поле и показывает отсчёт,
      // поэтому фраза из поля обязана разбираться обратно.
      //
      // Второй кусок бывает и без единицы: «два часа и сорок пять минут» —
      // единица названа один раз в начале, дальше только число и слово
      // «минут». Такой хвост тоже входит в оборот.
      const afterFirst = tail.slice(m[0].length);
      const secondWithUnit = afterFirst.match(
        new RegExp(
          "^" + FILLER + "(?:" + SEP + ")(" + WORD_NUM_SRC + "|\\d{1,3})" + SEP + "(" + UNIT_SRC + ")" + RB,
          "u",
        ),
      );
      const secondBare = afterFirst.match(
        new RegExp(
          "^" + FILLER + "(?:" + SEP + ")(" + WORD_NUM_SRC + "|\\d{1,3})" +
            "(?:\\s+минут[а-яё]*)?(?:" + SEP + "(?:" + VERB_SRC + ")|\\s*$)" + RB,
          "u",
        ),
      );
      let compound = null;
      if (secondWithUnit) {
        const extra = amountValue(secondWithUnit[1]);
        const code2 = unitCode(secondWithUnit[2]);
        // Второй кусок меньше первого по «весу»: часы + минуты, дни + часы.
        const smaller =
          (unitCode(unit) === "h" && code2 === "min") ||
          (unitCode(unit) === "d" && code2 === "h") ||
          (unitCode(unit) === "min" && code2 === "s");
        if (extra !== null && smaller) {
          compound = { amount: extra, unit: code2, base: amount, baseUnit: unitCode(unit) };
          length += secondWithUnit[0].length;
        }
      } else if (secondBare && unitCode(unit) === "h") {
        // «два часа и сорок пять минут»: число без единицы после часа — это
        // минуты. Проверяется только для часа: «два дня десять» неоднозначно.
        const extra = amountValue(secondBare[1]);
        if (extra !== null && extra < 60) {
          compound = { amount: extra, unit: "min", base: amount, baseUnit: "h" };
          length += secondBare[0].length;
        }
      }
      return build(amount, unit, m[2], length, compound);
    }
  }

  // 3. «через час сорок», «через час двадцать минут» — число без единицы.
  //    Единица здесь названа один раз и стоит ПЕРЕД числом. Проверяем этот
  //    оборот РАНЬШЕ одинокой единицы: иначе «через час сорок» разберётся как
  //    «через час» (60 минут), а «сорок» останется в тексте напоминания —
  //    именно так и появлялось «Сорок посмотреть в окно».
  //    Группы: 1 — единица, 2 — сколько.
  m = tail.match(
    new RegExp(
      "^\\s+(" + UNIT_SRC + ")" + SEP + FILLER + "(" + AMOUNT_SRC + ")" + FRACTION + RB,
      "u",
    ),
  );
  if (m) {
    const extra = amountValue(m[2]);
    const code = unitCode(m[1]);
    // Часы и минуты здесь называют одной единицей: «час сорок» — 1 ч 40 мин.
    // Для дней и недель оборот не употребляется («день двадцать» — это не
    // «через двадцать дней»), поэтому принимаем только час и минуту.
    if (extra !== null && code && (code === "h" || code === "min")) {
      const fraction = m[3] === "половиной" ? 0.5 : m[3] === "четвертью" ? 0.25 : 0;
      const total = extra + fraction;
      // Минут в часе и минут в минуте-единице не может быть 60 и больше:
      // «через час шестьдесят» — не оборот, а ошибка распознавания.
      if (total < 60) {
        // «через час двадцать минут»: слово «минут» — часть оборота, без него
        // оно оставалось в тексте напоминания («Минут поесть»).
        const tailWord = tail.slice(m[0].length).match(/^\s+минут[а-яё]*/u);
        const length = after - at + m[0].length + (tailWord ? tailWord[0].length : 0);
        return {
          index: at,
          length,
          match: text.slice(at, at + length),
          amount: code === "h" ? 1 : 0,
          unit: code,
          minutes: code === "h" ? 60 + total : total,
          compound:
            code === "h" ? { amount: total, unit: "min", base: 1, baseUnit: "h" } : null,
          label: code === "h" ? `1 ч ${numLabel(total)} мин` : `${numLabel(total)} мин`,
        };
      }
    }
  }

  // 4. «через час с половиной» — число не названо, значит один.
  // Группы: 1 — единица, 2 — доля.
  m = tail.match(new RegExp("^\\s+(" + UNIT_SRC + ")" + FRACTION + RB, "u"));
  if (m) return build(1, m[1], m[2], after - at + m[0].length);

  return null;
}

/** Подпись отсчёта цифрами: «через 2 ч 30 мин». */
function labelFor(value, code, compound) {
  if (compound) {
    return `${numLabel(compound.base)} ${unitLabel(code)} ${numLabel(compound.amount)} ${unitLabel(compound.unit)}`;
  }
  // Часы с дробью показываем часами и минутами: «через 1 ч 30 мин» понятнее,
  // чем «через 1,5 ч», а «через 0,5 ч» и вовсе читается как полчаса с трудом.
  if (code === "h") {
    if (value < 1) return `${Math.round(value * 60)} мин`;
    if (!Number.isInteger(value)) {
      const whole = Math.floor(value);
      const rest = Math.round((value - whole) * 60);
      return rest ? `${whole} ч ${rest} мин` : `${whole} ч`;
    }
  }
  return `${numLabel(value)} ${unitLabel(code)}`;
}

/** Число для подписи: целое — без дробной части, иначе «2,5». */
function numLabel(n) {
  const rounded = Math.round(n * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded).replace(".", ",");
}

/**
 * Сдвиг от base на найденный оборот.
 *
 * Дни, недели и часы считаются в миллисекундах: «через полтора дня» — это
 * 36 часов, а не «два дня». Раньше дробное число округлялось, и полтора дня
 * превращались в два.
 */
export function relativeDate(rel, base = new Date()) {
  if (!rel) return null;
  const d = new Date(base);
  const { amount, unit, compound } = rel;
  if (unit === "mo" || unit === "y") {
    const months = unit === "mo" ? amount : amount * 12;
    const whole = Math.trunc(months);
    const restDays = Math.round((months - whole) * 30);
    d.setMonth(d.getMonth() + whole);
    if (restDays) d.setDate(d.getDate() + restDays);
    return d;
  }
  let ms = amount * MS[unit];
  if (compound) {
    if (compound.unit === "min") ms += compound.amount * MS.min;
    else if (compound.unit === "h") ms += compound.amount * MS.h;
    else if (compound.unit === "s") ms += compound.amount * MS.s;
  }
  return new Date(d.getTime() + Math.round(ms));
}