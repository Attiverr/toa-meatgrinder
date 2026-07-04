/**
 * Интеграционные тесты «Мясорубки» для Quench (https://github.com/Ethaks/FVTT-Quench).
 * Гоняются ВНУТРИ живого Foundry против реальной системы dnd5e — проверяют
 * не код в вакууме, а фактическое поведение хуков на установленной версии.
 *
 * Запуск: включить модуль Quench в мире → кнопка-колба на панели → батч
 * «ToA: Мясорубка» → Run. Тесты создают временных акторов и сами прибирают.
 */

const MODULE = "toa-meatgrinder";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

Hooks.on("quenchReady", (quench) => {
  quench.registerBatch(
    `${MODULE}.core`,
    (context) => {
      const { describe, it, assert, before, after } = context;

      /** Временные документы под уборку. */
      const cleanup = { actors: [], messages: [] };

      const makeActor = async (data = {}) => {
        const actor = await Actor.create({
          name: `[тест] ${foundry.utils.randomID(6)}`,
          type: "character",
          ...data,
        });
        cleanup.actors.push(actor);
        return actor;
      };

      after(async () => {
        for (const a of cleanup.actors) await a.delete().catch(() => {});
        for (const m of cleanup.messages) await m.delete().catch(() => {});
      });

      /* ---------------- Сл 15 на спасбросках от смерти ---------------- */
      describe("Спасбросок от смерти", () => {
        it("Сл поднята до 15 хуком preRollDeathSaveV2", async () => {
          const actor = await makeActor();
          await actor.update({
            "system.attributes.hp.max": 10,
            "system.attributes.hp.value": 0,
          });

          let seenTarget = null;
          Hooks.once("dnd5e.preRollDeathSaveV2", (config) => {
            // наш модуль зарегистрирован раньше — его мутация уже применена
            seenTarget = config.target;
          });

          try {
            await actor.rollDeathSave({}, { configure: false }, { create: false });
          } catch (e) {
            // страховка на случай смены сигнатуры между ветками dnd5e
            await actor.rollDeathSave({ fastForward: true, chatMessage: false });
          }

          assert.equal(seenTarget, 15, `config.target должен быть 15, получено: ${seenTarget}`);
        });
      });

      /* ---------------- Таблицы увечий и шока ---------------- */
      describe("Таблица «Цена крови»", () => {
        it("существует и покрывает 1–20 без дыр", () => {
          const table = game.tables.getName("Цена крови (увечья)");
          assert.ok(table, "таблица не создана");
          assert.equal(table.formula, "1d20");
          for (let n = 1; n <= 20; n++) {
            const hits = table.getResultsForRoll(n);
            assert.equal(hits.length, 1, `значение ${n} должно давать ровно 1 результат, дало ${hits.length}`);
          }
        });

        it("самое страшное увечье — на единице", () => {
          const table = game.tables.getName("Цена крови (увечья)");
          const [worst] = table.getResultsForRoll(1);
          assert.include(worst.description ?? worst.text, "Смертельный шок");
        });
      });

      describe("Таблица «Шок организма»", () => {
        it("существует и покрывает 1–10 без дыр", () => {
          const table = game.tables.getName("Шок организма");
          assert.ok(table, "таблица не создана");
          assert.equal(table.formula, "1d10");
          for (let n = 1; n <= 10; n++) {
            assert.equal(table.getResultsForRoll(n).length, 1, `дыра на значении ${n}`);
          }
        });
      });

      /* ---------------- Проклятье смерти ---------------- */
      describe("Проклятье смерти (дрейн максимума хитов)", () => {
        it("флагнутый актор теряет 1 макс. хит при смене игровых суток", async () => {
          const actor = await makeActor();
          await actor.update({
            "system.attributes.hp.max": 10,
            "system.attributes.hp.value": 8,
          });
          await actor.setFlag(MODULE, "deathCursed", true);

          const dayBefore = Math.floor(game.time.worldTime / 86400);
          await game.time.advance(86400);
          await sleep(600); // хук асинхронный — даём догнать
          const dayAfter = Math.floor(game.time.worldTime / 86400);
          assert.equal(dayAfter, dayBefore + 1, "мировое время не сдвинулось на сутки");

          assert.equal(actor.system.attributes.hp.max, 9, "макс. хиты не уменьшились");
          assert.isAtMost(actor.system.attributes.hp.value, 9, "текущие хиты выше нового максимума");

          await game.time.advance(-86400); // вернуть время мира на место
        });

        it("актор БЕЗ флага не тронут", async () => {
          const actor = await makeActor();
          await actor.update({
            "system.attributes.hp.max": 10,
            "system.attributes.hp.value": 10,
          });

          await game.time.advance(86400);
          await sleep(600);
          assert.equal(actor.system.attributes.hp.max, 10, "нефлагнутый актор пострадал!");
          await game.time.advance(-86400);
        });
      });

      /* ---------------- Массивный урон ---------------- */
      describe("Шок организма: детектор массивного урона", () => {
        it("урон ≥ половины максимума рождает шёпот Мастеру", async () => {
          const actor = await makeActor();
          await actor.update({
            "system.attributes.hp.max": 10,
            "system.attributes.hp.value": 10,
          });

          const msgCountBefore = game.messages.size;
          await actor.applyDamage(6); // 6 ≥ 10/2
          await sleep(600);

          const newMessages = game.messages.contents.slice(msgCountBefore - game.messages.size || -5);
          const whisper = newMessages.find((m) => m.content?.includes("массивный урон"));
          assert.ok(whisper, "шёпот о массивном уроне не появился");
          if (whisper) cleanup.messages.push(whisper);
        });

        it("малый урон шёпота не создаёт", async () => {
          const actor = await makeActor();
          await actor.update({
            "system.attributes.hp.max": 10,
            "system.attributes.hp.value": 10,
          });

          const before = game.messages.size;
          await actor.applyDamage(2); // 2 < 5
          await sleep(400);
          const fresh = game.messages.contents.slice(-3).filter((m) => !cleanup.messages.includes(m));
          const whisper = fresh.find(
            (m) => m.content?.includes("массивный урон") && m.content?.includes(actor.name)
          );
          assert.notOk(whisper, "ложное срабатывание на малом уроне");
        });
      });

      /* ---------------- API ---------------- */
      describe("API модуля", () => {
        it("game.modules.get(...).api экспортирует rollInjury и toggleDeathCurse", () => {
          const api = game.modules.get(MODULE).api;
          assert.isFunction(api?.rollInjury);
          assert.isFunction(api?.toggleDeathCurse);
        });
      });
    },
    { displayName: "ToA: Мясорубка — ядро" }
  );
});
