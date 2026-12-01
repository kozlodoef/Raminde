// check-scope.mjs — проверяет каждый файл src на обращения к именам, которые
// нигде не объявлены.
//
// Зачем: сборка (esbuild) не проверяет ссылки на несуществующие переменные и
// молча оставляет их в коде. Приложение собирается зелёным, а на телефоне
// раздел падает с «Что-то пошло не так». Именно так пропал импорт
// FREE_REMINDERS_PER_DAY в App.jsx.
//
// Работает через @babel/parser: строит полное дерево и сверяет каждое
// использованное имя с объявлениями в этом же файле, импортами, параметрами
// и известными глобальными именами.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

let parser;
function loadParser(root) {
  const candidates = [
    "@babel/parser",
    path.join(root, "node_modules", "@babel", "parser"),
  ];
  for (const c of candidates) {
    try {
      const mod = require(c);
      if (mod && mod.parse) return mod;
    } catch {
      /* пробуем следующий */
    }
  }
  return null;
}

const root = process.argv[2] || "src";
parser = loadParser(process.cwd());
if (!parser) {
  // Разборщик приходит транзитивно (через @vitejs/plugin-react). Если его нет,
  // это не повод валить сборку: проверка необязательная, а собирать нужно.
  // Пишем предупреждение и пропускаем — вместо ложного «всё хорошо».
  console.warn(
    "ВНИМАНИЕ: не найден @babel/parser — проверка имён пропущена (сборка продолжается).",
  );
  process.exit(0);
}

const GLOBALS = new Set([
  "console", "window", "document", "globalThis", "navigator", "localStorage",
  "sessionStorage", "fetch", "setTimeout", "clearTimeout", "setInterval",
  "clearInterval", "Promise", "Math", "Date", "JSON", "Object", "Array",
  "String", "Number", "Boolean", "RegExp", "Error", "TypeError", "Map", "Set",
  "WeakMap", "WeakSet", "Symbol", "Intl", "URL", "URLSearchParams", "Blob",
  "File", "FileReader", "FormData", "AbortController", "Audio", "Image",
  "SpeechSynthesisUtterance", "speechSynthesis", "performance", "requestAnimationFrame",
  "cancelAnimationFrame", "structuredClone", "queueMicrotask", "alert",
  "confirm", "parseInt", "parseFloat", "isNaN", "isFinite", "encodeURIComponent",
  "decodeURIComponent", "Uint8Array", "ArrayBuffer", "TextEncoder", "TextDecoder",
  "Float64Array", "Float32Array", "Int16Array", "Int32Array", "Uint16Array",
  "Uint32Array", "DataView", "encodeURI", "decodeURI", "escape", "unescape",
  "customElements", "HTMLElement", "CustomEvent", "Event", "Node", "React",
  "location", "history", "screen", "matchMedia", "getComputedStyle",
  "ResizeObserver", "IntersectionObserver", "MutationObserver", "AudioContext",
  "webkitAudioContext", "Notification", "ServiceWorker", "crypto", "atob",
  "btoa", "undefined", "NaN", "Infinity", "arguments", "require", "module",
  "exports", "process", "Buffer", "global", "importScripts", "self", "top",
  "parent", "frames", "opener", "devicePixelRatio", "innerWidth", "innerHeight",
  "scrollTo", "scrollBy", "open", "close", "postMessage", "addEventListener",
  "removeEventListener", "dispatchEvent", "setImmediate", "clearImmediate",
  "requestIdleCallback", "cancelIdleCallback", "MessageChannel", "Worker",
  "SharedWorker", "WebSocket", "XMLHttpRequest", "indexedDB", "caches",
  "ClipboardItem", "CSS", "DOMParser", "XMLSerializer", "Element", "NodeList",
  "HTMLCollection", "DOMRect", "Range", "Selection", "TreeWalker", "Storage",
  "EventTarget", "MediaQueryList", "screen", "visualViewport",
]);

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(jsx?|mjs)$/.test(e.name)) out.push(p);
  }
  return out;
}

const files = walk(root);
const problems = [];

for (const file of files) {
  const code = fs.readFileSync(file, "utf8");
  let ast;
  try {
    ast = parser.parse(code, {
      sourceType: "module",
      plugins: ["jsx"],
      errorRecovery: false,
    });
  } catch (e) {
    problems.push(`${file}: не разбирается — ${e.message}`);
    continue;
  }

  const declared = new Set(GLOBALS);

  function declareName(node) {
    if (!node) return;
    if (node.type === "Identifier") declared.add(node.name);
  }

  // Импорты.
  for (const node of ast.program.body) {
    if (node.type === "ImportDeclaration") {
      for (const s of node.specifiers) declareName(s.local);
    }
  }

  // Обходим дерево: собираем объявления, затем проверяем использования.
  const uses = [];
  function visit(node, parent) {
    if (!node || typeof node.type !== "string") return;

    switch (node.type) {
      case "VariableDeclarator":
        // Именно так объявляются useState: const [a, setA] = useState().
        // Через collectPattern, иначе массив-шаблон не разбирается и все
        // хуки выглядят «необъявленными».
        collectPattern(node.id);
        break;
      case "FunctionDeclaration":
      case "FunctionExpression":
      case "ArrowFunctionExpression":
        if (node.id) declared.add(node.id.name);
        for (const p of node.params) collectPattern(p);
        break;
      case "ClassDeclaration":
        if (node.id) declared.add(node.id.name);
        break;
      case "ClassMethod":
      case "ClassPrivateMethod":
      case "ObjectMethod":
        // Параметры методов класса (constructor(props), render() и т.п.)
        // объявляются как параметры функции, но узел другой.
        for (const p of node.params) collectPattern(p);
        break;
      case "ImportDefaultSpecifier":
      case "ImportNamespaceSpecifier":
      case "ImportSpecifier":
        declareName(node.local);
        break;
      case "CatchClause":
        if (node.param) collectPattern(node.param);
        break;
      case "Identifier":
        // Имя считается использованием, если это не ключ свойства и не
        // объявление (объявления обрабатываются выше).
        if (
          parent &&
          (((parent.type === "MemberExpression" ||
            parent.type === "OptionalMemberExpression") &&
            parent.property === node &&
            !parent.computed) ||
            ((parent.type === "Property" ||
              parent.type === "ObjectProperty" ||
              parent.type === "ClassProperty" ||
              parent.type === "ClassMethod" ||
              parent.type === "ObjectMethod" ||
              parent.type === "ClassPrivateProperty") &&
              parent.key === node &&
              !parent.computed) ||
            (parent.type === "JSXAttribute" && parent.name === node) ||
            // import { A as B } / export { A as B } from "..." — здесь A это
            // внешнее имя, а не обращение к переменной этого файла.
            parent.type === "ImportSpecifier" ||
            parent.type === "ExportSpecifier" ||
            // import.meta.env — «import» и «meta» здесь не переменные.
            parent.type === "MetaProperty")
        ) {
          break;
        }
        uses.push({ name: node.name, node });
        break;
    }

    for (const key of Object.keys(node)) {
      if (key === "loc" || key === "start" || key === "end") continue;
      const value = node[key];
      if (Array.isArray(value)) {
        for (const child of value) {
          if (child && typeof child.type === "string") visit(child, node);
        }
      } else if (value && typeof value.type === "string") {
        visit(value, node);
      }
    }
  }

  function collectPattern(p) {
    if (!p) return;
    if (p.type === "Identifier") declared.add(p.name);
    else if (p.type === "ObjectPattern") {
      for (const prop of p.properties) {
        if (prop.type === "RestElement") collectPattern(prop.argument);
        else if (prop.value) collectPattern(prop.value);
      }
    } else if (p.type === "ArrayPattern") {
      for (const el of p.elements) collectPattern(el);
    } else if (p.type === "AssignmentPattern") {
      collectPattern(p.left);
    } else if (p.type === "RestElement") {
      collectPattern(p.argument);
    }
  }

  visit(ast.program, null);

  const reported = new Set();
  for (const u of uses) {
    if (declared.has(u.name)) continue;
    if (reported.has(u.name)) continue;
    reported.add(u.name);
    const line = u.node.loc ? u.node.loc.start.line : "?";
    problems.push(`${file}:${line}: ${u.name}`);
  }
}

if (problems.length === 0) {
  console.log(`OK: необъявленных имён не найдено (${files.length} файлов)`);
} else {
  console.log("НЕОБЪЯВЛЕННЫЕ ИМЕНА:");
  for (const p of problems) console.log("  " + p);
  process.exitCode = 1;
}
