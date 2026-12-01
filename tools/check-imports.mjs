// check-imports.mjs — сверяет каждый именованный импорт с тем, что модуль
// действительно экспортирует.
//
// Зачем. check-scope.mjs ловит обращения к именам, которых в файле нет вообще.
// Но есть вторая половина той же поломки: имя импортировано, файл собирается
// без единой жалобы, а модуль такого экспорта не имеет. Тогда в переменной
// оказывается undefined, и падение случается уже на телефоне — при вызове или
// при отрисовке. Сборщик (esbuild/rollup) такое либо не замечает, либо
// ограничивается предупреждением в хвосте лога.
//
// Здесь обе стороны читаются через @babel/parser, импорт сверяется с экспортом,
// и все расхождения печатаются одним списком.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

let parser = null;
for (const c of ["@babel/parser", path.join(process.cwd(), "node_modules", "@babel", "parser")]) {
  try {
    const mod = require(c);
    if (mod && mod.parse) {
      parser = mod;
      break;
    }
  } catch {
    /* следующий кандидат */
  }
}
if (!parser) {
  // См. check-scope.mjs: проверка необязательная, сборку не останавливаем.
  console.warn(
    "ВНИМАНИЕ: не найден @babel/parser — проверка импортов пропущена (сборка продолжается).",
  );
  process.exit(0);
}

const root = process.argv[2] || "src";

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(jsx?|mjs)$/.test(e.name)) out.push(p);
  }
  return out;
}

function parseFile(file) {
  const code = fs.readFileSync(file, "utf8");
  try {
    return parser.parse(code, { sourceType: "module", plugins: ["jsx"] });
  } catch (e) {
    return { parseError: e.message };
  }
}

// Разрешает "./x.js" в реальный путь на диске.
function resolveFile(fromFile, spec) {
  const base = path.resolve(path.dirname(fromFile), spec);
  const candidates = [
    base,
    base + ".js",
    base + ".jsx",
    base + ".mjs",
    path.join(base, "index.js"),
    path.join(base, "index.jsx"),
  ];
  for (const c of candidates) {
    try {
      if (fs.statSync(c).isFile()) return c;
    } catch {
      /* нет такого — пробуем следующий */
    }
  }
  return null;
}

const files = walk(root);
const cache = new Map();

// Возвращает {names:Set, hasStar:boolean, hasDefault:boolean}
function exportsOf(file) {
  if (cache.has(file)) return cache.get(file);
  const result = { names: new Set(), hasStar: false, hasDefault: false, missing: false };
  cache.set(file, result);

  const ast = parseFile(file);
  if (ast.parseError) {
    result.missing = true;
    return result;
  }

  for (const node of ast.program.body) {
    if (node.type === "ExportDefaultDeclaration") {
      result.hasDefault = true;
    } else if (node.type === "ExportAllDeclaration") {
      result.hasStar = true;
    } else if (node.type === "ExportNamedDeclaration") {
      if (node.declaration) {
        const d = node.declaration;
        if (d.type === "VariableDeclaration") {
          for (const decl of d.declarations) collectPatternNames(decl.id, result.names);
        } else if (d.id) {
          result.names.add(d.id.name);
        }
      }
      for (const s of node.specifiers || []) {
        const exported = s.exported;
        const name = exported.type === "Identifier" ? exported.name : exported.value;
        if (name === "default") result.hasDefault = true;
        else result.names.add(name);
      }
    }
  }
  return result;
}

function collectPatternNames(p, out) {
  if (!p) return;
  if (p.type === "Identifier") out.add(p.name);
  else if (p.type === "ObjectPattern") {
    for (const prop of p.properties) {
      if (prop.type === "RestElement") collectPatternNames(prop.argument, out);
      else collectPatternNames(prop.value, out);
    }
  } else if (p.type === "ArrayPattern") {
    for (const el of p.elements) collectPatternNames(el, out);
  } else if (p.type === "AssignmentPattern") collectPatternNames(p.left, out);
  else if (p.type === "RestElement") collectPatternNames(p.argument, out);
}

const problems = [];

for (const file of files) {
  const ast = parseFile(file);
  if (ast.parseError) continue;

  for (const node of ast.program.body) {
    if (node.type !== "ImportDeclaration") continue;
    const spec = node.source.value;
    if (!spec.startsWith(".")) continue; // пакеты из node_modules не проверяем

    const target = resolveFile(file, spec);
    if (!target || !/\.(jsx?|mjs)$/.test(target)) continue;

    const exp = exportsOf(target);

    for (const s of node.specifiers) {
      const line = s.loc ? s.loc.start.line : "?";
      if (s.type === "ImportDefaultSpecifier") {
        if (!exp.hasDefault) {
          problems.push(`${file}:${line}: нет экспорта по умолчанию в ${path.relative(root, target)}`);
        }
      } else if (s.type === "ImportSpecifier") {
        const imported = s.imported.type === "Identifier" ? s.imported.name : s.imported.value;
        if (imported === "default") {
          if (!exp.hasDefault) {
            problems.push(`${file}:${line}: нет экспорта default в ${path.relative(root, target)}`);
          }
        } else if (!exp.names.has(imported) && !exp.hasStar) {
          problems.push(
            `${file}:${line}: ${imported} не экспортируется из ${path.relative(root, target)}`,
          );
        }
      }
      // ImportNamespaceSpecifier подходит всегда
    }
  }

  // Реэкспорты вида export { default as Icon } from "./Icon.jsx"
  for (const node of ast.program.body) {
    if (node.type !== "ExportNamedDeclaration" || !node.source) continue;
    const target = resolveFile(file, node.source.value);
    if (!target) continue;
    const exp = exportsOf(target);
    for (const s of node.specifiers || []) {
      const local = s.local.type === "Identifier" ? s.local.name : s.local.value;
      const line = s.loc ? s.loc.start.line : "?";
      if (local === "default") {
        if (!exp.hasDefault) {
          problems.push(`${file}:${line}: реэкспорт default, но его нет в ${path.relative(root, target)}`);
        }
      } else if (!exp.names.has(local) && !exp.hasStar) {
        problems.push(
          `${file}:${line}: реэкспорт ${local}, но его нет в ${path.relative(root, target)}`,
        );
      }
    }
  }
}

if (problems.length === 0) {
  console.log(`OK: все импорты сходятся с экспортами (${files.length} файлов)`);
} else {
  console.log("РАСХОЖДЕНИЯ ИМПОРТ/ЭКСПОРТ:");
  for (const p of problems) console.log("  " + p);
  process.exitCode = 1;
}
