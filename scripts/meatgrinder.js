/**
 * ToA: Мясорубка — автоматизация домашних правил.
 *
 * 1. Спасброски от смерти Сл 15 (официальный режим «Мясорубка», ToA с. 6).
 * 2. Проклятье смерти: −1 макс. хит в игровую полночь у акторов с флагом deathCursed.
 * 3. Таблица увечий «Цена крови» (создаётся автоматически при первом запуске).
 * 4. Шок организма: урон ≥ половины максимума хитов от одного источника.
 *
 * ВНИМАНИЕ: имена хуков dnd5e проверить на живой системе после установки —
 * API системы меняется между мажорными версиями (писалось под dnd5e 4.x/5.x).
 */

const MODULE = "toa-meatgrinder";
const DEATH_SAVE_DC = 15;
const SECONDS_PER_DAY = 86400;

/* ------------------------------------------------------------------ */
/* 1. Спасброски от смерти: Сл 15                                      */
/* ------------------------------------------------------------------ */

// dnd5e 4.1+: preRollDeathSaveV2(config, dialog, message), config мутабелен
// (сделано мутабельным в dnd5e PR #5519).
Hooks.on("dnd5e.preRollDeathSaveV2", (config) => {
  config.target = DEATH_SAVE_DC;
});

// Fallback для старых веток системы (dnd5e 3.x сигнатура).
Hooks.on("dnd5e.preRollDeathSave", (actor, rollData) => {
  if (rollData && typeof rollData === "object") rollData.targetValue = DEATH_SAVE_DC;
});

/* ------------------------------------------------------------------ */
/* 2. Проклятье смерти: дрейн максимума хитов                          */
/*    Пометить актора: actor.setFlag("toa-meatgrinder", "deathCursed", true) */
/* ------------------------------------------------------------------ */

Hooks.on("updateWorldTime", async (worldTime, dt) => {
  if (!game.user.isGM) return;
  const before = Math.floor((worldTime - dt) / SECONDS_PER_DAY);
  const after = Math.floor(worldTime / SECONDS_PER_DAY);
  const daysPassed = after - before;
  if (daysPassed <= 0) return;

  for (const actor of game.actors) {
    if (!actor.getFlag(MODULE, "deathCursed")) continue;
    const hp = actor.system?.attributes?.hp;
    if (!hp) continue;
    const newMax = Math.max(0, hp.max - daysPassed);
    await actor.update({
      "system.attributes.hp.max": newMax,
      "system.attributes.hp.value": Math.min(hp.value, newMax),
    });
    if (newMax === 0) {
      ChatMessage.create({
        content: `<b>${actor.name}</b> увял: проклятье смерти забрало последние силы. <i>Навсегда.</i>`,
        whisper: ChatMessage.getWhisperRecipients("GM"),
      });
    }
  }
});

/* ------------------------------------------------------------------ */
/* 3. Таблица увечий «Цена крови»                                      */
/* ------------------------------------------------------------------ */

const INJURY_TABLE_NAME = "Цена крови (увечья)";

const INJURY_ROWS = [
  { range: [1, 1],  text: "<b>Смертельный шок.</b> Спасбросок Телосложения Сл 15. Провал — смерть. Успех — Внутренняя травма (9-10)." },
  { range: [2, 2],  text: "<b>Потеря глаза.</b> Помеха на Внимательность (зрение) и дальнобойные атаки. Лечится только регенерацией." },
  { range: [3, 3],  text: "<b>Потеря руки или ладони.</b> Нельзя держать два предмета / двуручное оружие. Лечится только регенерацией." },
  { range: [4, 4],  text: "<b>Потеря ноги или ступни.</b> Скорость вдвое, нужна клюка. После Рывка — падение ничком. Лечится только регенерацией." },
  { range: [5, 6],  text: "<b>Кровоточащая рана.</b> 1к4 урона в начале каждого хода. Остановить: действие + Медицина Сл 12 или магическое лечение. Вне боя — 1 истощение/час." },
  { range: [7, 8],  text: "<b>Хромота.</b> Скорость −5 футов. После Рывка — спасбросок Ловкости Сл 10 или ничком. Снимается магическим лечением." },
  { range: [9, 10], text: "<b>Внутренняя травма.</b> Каждое действие в бою — Телосложение Сл 15, провал: действие потеряно, реакций нет. Магия или 10 дней покоя." },
  { range: [11, 12], text: "<b>Сломанные рёбра.</b> Как внутренняя травма, но Сл 10." },
  { range: [13, 14], text: "<b>Гноящаяся рана.</b> −1 макс. хит каждые 24 ч. Магия, или Медицина Сл 15 раз в сутки (в джунглях — с помехой), 10 успехов." },
  { range: [15, 16], text: "<b>Ужасный шрам.</b> Помеха на Убеждение, преимущество на Запугивание. Убирается лечащей магией 6+ круга." },
  { range: [17, 18], text: "<b>Контузия.</b> 1 уровень истощения + помеха на проверки характеристик до конца следующего продолжительного отдыха." },
  { range: [19, 20], text: "<b>Незначительный шрам.</b> Механики нет. Зато есть история для таверны." },
];

async function ensureInjuryTable() {
  if (game.tables.getName(INJURY_TABLE_NAME)) return;
  await RollTable.create({
    name: INJURY_TABLE_NAME,
    formula: "1d20",
    description: "Бросается при: критическом попадании по персонажу; падении до 0 хитов; провале спасброска от смерти на 5+. Мастер может сдвинуть результат на ±2 под тип урона.",
    results: INJURY_ROWS.map((r) => ({
      type: CONST.TABLE_RESULT_TYPES?.TEXT ?? 0,
      text: r.text,
      range: r.range,
      weight: r.range[1] - r.range[0] + 1,
    })),
  });
  ui.notifications.info(`${MODULE}: создана таблица «${INJURY_TABLE_NAME}»`);
}

/* ------------------------------------------------------------------ */
/* 4. Шок организма (массивный урон)                                   */
/* ------------------------------------------------------------------ */

const SHOCK_ROWS = [
  { range: [1, 1], text: "Хиты падают до 0." },
  { range: [2, 3], text: "Хиты падают до 0, но существо стабилизировано." },
  { range: [4, 5], text: "Ошеломлено до конца следующего хода." },
  { range: [6, 7], text: "Нет реакций; помеха на атаки и проверки до конца следующего хода." },
  { range: [8, 10], text: "Нет реакций до конца следующего хода." },
];
const SHOCK_TABLE_NAME = "Шок организма";

async function ensureShockTable() {
  if (game.tables.getName(SHOCK_TABLE_NAME)) return;
  await RollTable.create({
    name: SHOCK_TABLE_NAME,
    formula: "1d10",
    description: "Урон от одного источника ≥ половины максимума хитов: спасбросок Телосложения Сл 15, при провале — бросок по таблице (Руководство Мастера, «Массивный урон»).",
    results: SHOCK_ROWS.map((r) => ({
      type: CONST.TABLE_RESULT_TYPES?.TEXT ?? 0,
      text: r.text,
      range: r.range,
      weight: r.range[1] - r.range[0] + 1,
    })),
  });
}

// Детектор массивного урона: подсказка Мастеру в чат (сам спасбросок Мастер
// запрашивает кнопкой — авторешение здесь опасно ложными срабатываниями).
Hooks.on("dnd5e.applyDamage", (actor, amount) => {
  if (!game.user.isGM) return;
  const hpMax = actor.system?.attributes?.hp?.max;
  if (!hpMax || amount < hpMax / 2) return;
  ChatMessage.create({
    content: `⚠️ <b>${actor.name}</b> получает массивный урон (${amount} ≥ ${Math.ceil(hpMax / 2)}): спасбросок Телосложения Сл 15, при провале — бросок по «${SHOCK_TABLE_NAME}».`,
    whisper: ChatMessage.getWhisperRecipients("GM"),
  });
});

/* ------------------------------------------------------------------ */
/* API и инициализация                                                 */
/* ------------------------------------------------------------------ */

Hooks.once("ready", async () => {
  if (!game.user.isGM) return;
  await ensureInjuryTable();
  await ensureShockTable();

  // Мини-API для макросов: game.modules.get("toa-meatgrinder").api
  game.modules.get(MODULE).api = {
    /** Бросок увечья по выбранному токену (вызывать из макроса горячей клавишей). */
    rollInjury: async () => {
      const table = game.tables.getName(INJURY_TABLE_NAME);
      const target = canvas.tokens.controlled[0]?.name ?? "—";
      const { results } = await table.draw();
      console.log(`${MODULE}: увечье для ${target}`, results);
    },
    /** Пометить/снять проклятье смерти на выбранном токене. */
    toggleDeathCurse: async () => {
      const actor = canvas.tokens.controlled[0]?.actor;
      if (!actor) return ui.notifications.warn("Выбери токен");
      const cur = actor.getFlag(MODULE, "deathCursed") ?? false;
      await actor.setFlag(MODULE, "deathCursed", !cur);
      ui.notifications.info(`${actor.name}: проклятье смерти ${!cur ? "НАЛОЖЕНО" : "снято"}`);
    },
  };

  console.log(`${MODULE} | Мясорубка запущена. Сл спасброска от смерти: ${DEATH_SAVE_DC}`);
});
