import {
  DEFAULT_CONFIGURATION,
  ITEM_PILES_ID,
  MODULE_ID,
  SETTINGS
} from "./constants.mjs";
import { ShopBuilderApplication, SourceConfigurationApplication, openSourceConfiguration } from "./app.mjs";
import { buildCatalog, clearCatalogCache } from "./catalog.mjs";

let builderApplication = null;

async function openBuilder() {
  if (!game.user.isGM) return ui.notifications.warn("Only the GM can build shops.");
  if (game.system.id !== "dnd5e") return ui.notifications.error("EasyShops currently supports D&D 5e only.");
  if (!game.modules.get(ITEM_PILES_ID)?.active || !game.modules.get("itempilesdnd5e")?.active) {
    return ui.notifications.error("Activate Item Piles and Item Piles: D&D 5e before using EasyShops.");
  }
  const selected = [...(canvas?.tokens?.controlled ?? [])];
  if (!selected.length) return ui.notifications.warn("Select one NPC token on the canvas.");
  if (selected.length > 1) ui.notifications.info("Multiple tokens selected; EasyShops will use the first one.");
  const token = selected[0];
  if (!token.actor) return ui.notifications.error("The selected token has no actor.");

  ui.notifications.info("EasyShops is indexing installed item and spell compendiums...");
  const catalog = await buildCatalog();
  if (!catalog.entries.length && !catalog.spells.length) {
    return ui.notifications.error("No compatible items or spells were found in installed compendiums.");
  }

  if (builderApplication?.rendered) await builderApplication.close();
  builderApplication = new ShopBuilderApplication(token, catalog);
  builderApplication.render(true);
  return builderApplication;
}

async function configureSources() {
  const catalog = await buildCatalog();
  return openSourceConfiguration(catalog);
}

async function restockSelectedMerchant() {
  const selected = [...(canvas?.tokens?.controlled ?? [])];
  if (!selected.length) return ui.notifications.warn("Select one EasyShops merchant token.");
  const token = selected[0];
  const shop = token.actor?.getFlag(MODULE_ID, "shop") ?? token.document?.getFlag(MODULE_ID, "shop");
  if (!shop) return ui.notifications.warn("The selected token has no EasyShops shop profile. Open the builder first.");
  return openBuilder();
}

async function ensureWorldMacro() {
  if (!game.user.isGM) return;
  const existing = game.macros.find(macro => macro.getFlag(MODULE_ID, "managedMacro") === "open");
  const data = {
    name: "EasyShops",
    type: "script",
    scope: "global",
    img: "icons/environment/settlement/city-night.webp",
    command: "await game.easyShops.open();",
    flags: { [MODULE_ID]: { managedMacro: "open" } }
  };
  if (existing) {
    if (existing.name !== data.name || existing.img !== data.img || existing.command !== data.command) await existing.update(data);
  } else await Macro.create(data);
}

function registerWithHub(api) {
  if (!game.easyModules?.register) return;
  game.easyModules.register({
    id: MODULE_ID,
    moduleId: MODULE_ID,
    moduleIds: [MODULE_ID],
    globalApis: ["easyShops"],
    title: "EasyShops",
    description: "Build configurable, level-appropriate merchants from installed compendiums.",
    actionLabel: "Build Shop",
    configLabel: "Sources",
    iconClass: "fas fa-store",
    status: "available",
    order: 70,
    onClick: api.open,
    onConfigure: api.openConfiguration,
    onReset: api.restoreDefaults
  });
}

async function restoreDefaults() {
  await game.settings.set(MODULE_ID, SETTINGS.SOURCE_PACKS, { version: 0, selected: [] });
  await game.settings.set(MODULE_ID, SETTINGS.LAST_CONFIGURATION, foundry.utils.deepClone(DEFAULT_CONFIGURATION));
  clearCatalogCache();
  ui.notifications.info("EasyShops defaults restored.");
}

Hooks.once("init", () => {
  game.settings.register(MODULE_ID, SETTINGS.SOURCE_PACKS, {
    name: "EasyShops Source Compendiums",
    scope: "world",
    config: false,
    type: Object,
    default: { version: 0, selected: [] }
  });
  game.settings.register(MODULE_ID, SETTINGS.LAST_CONFIGURATION, {
    name: "EasyShops Last Configuration",
    scope: "world",
    config: false,
    type: Object,
    default: foundry.utils.deepClone(DEFAULT_CONFIGURATION)
  });
  game.settings.registerMenu(MODULE_ID, "configurationMenu", {
    name: "EasyShops Configuration",
    label: "Configure EasyShops",
    hint: "Choose the default Item and Spell compendium sources used by new merchant builders.",
    icon: "fas fa-store",
    type: SourceConfigurationApplication,
    restricted: true
  });
});

Hooks.once("ready", async () => {
  const moduleVersion = game.modules.get(MODULE_ID)?.version ?? "unknown";
  const api = Object.freeze({
    open: openBuilder,
    start: openBuilder,
    launch: openBuilder,
    openConfiguration: configureSources,
    openConfig: configureSources,
    configure: configureSources,
    restock: restockSelectedMerchant,
    rebuildCatalog: () => buildCatalog({ force: true }),
    restoreDefaults,
    resetSettings: restoreDefaults,
    version: moduleVersion
  });

  game.easyShops = api;
  const module = game.modules.get(MODULE_ID);
  if (module) module.api = api;
  registerWithHub(api);

  try {
    await ensureWorldMacro();
  } catch (error) {
    console.error(`${MODULE_ID} | Could not create managed macro`, error);
    ui.notifications.warn("EasyShops loaded, but its world macro could not be created automatically.");
  }

  Hooks.callAll("easyShopsReady", api);
  console.log(`${MODULE_ID} | Ready v${api.version}`);
});
