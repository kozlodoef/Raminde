import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

/**
 * Карточка правки времени и портретная ориентация.
 *
 * Два требования владельца от 03.12.2026, проверяемые по исходникам:
 *
 * 1. «На карточке редактирования убери текстовое предупреждение» (В-40).
 *    Речь о пояснительной строке над перекидными цифрами. Она занимала две-
 *    три строки и повторяла то, что и так видно: стрелки у пределов гаснут.
 *
 * 2. «Приложение должно работать только в портретном режиме, независимо от
 *    положения телефона» (В-41). Держится одним атрибутом в манифесте.
 *
 * Рендер компонента в node без DOM не проверить, поэтому тест читает
 * исходники — так же, как это делает bubbles.test.mjs.
 */
const picker = await readFile(
  new URL("../src/components/FlipTimePicker.jsx", import.meta.url),
  "utf8",
);
const app = await readFile(
  new URL("../src/App.jsx", import.meta.url),
  "utf8",
);
const manifest = await readFile(
  new URL("../android/app/src/main/AndroidManifest.xml", import.meta.url),
  "utf8",
);

test("в карточке правки времени нет пояснительного текста", () => {
  assert.ok(
    !/flip-note/.test(picker),
    "блок пояснения вернулся в перекидные цифры",
  );
  assert.ok(
    !/\bnote\b\s*[},]/.test(picker.split("export default function")[1]),
    "компонент снова принимает пояснение",
  );
  assert.ok(
    !/note=\{|note="/.test(app),
    "App.jsx снова передаёт пояснение в карточку правки времени",
  );
});

test("перекидные цифры на месте: правка убирает текст, а не саму правку", () => {
  // Защита от того, что заодно вырезали и поле времени.
  for (const part of ["flip-step", "flip-digit", "Готово", "Отмена"])
    assert.ok(picker.includes(part), `пропало из карточки: ${part}`);
});

test("приложение заперто в портретном режиме", () => {
  // Берём объявление главного окна целиком: от <activity до закрывающей >.
  const activity = manifest.match(/<activity[\s\S]*?>/);
  assert.ok(activity, "главное окно не найдено в манифесте");
  assert.match(
    activity[0],
    /android:screenOrientation="portrait"/,
    "нет запрета на поворот экрана",
  );
});