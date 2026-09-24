import { DEFAULT_CONFIGURATION, ITEM_PILES_ID, MODULE_ID, SETTINGS } from "./constants.mjs";
import { ShopBuilderApplication, SourceConfigurationApplication, openSourceConfiguration } from "./app.mjs";
import { buildCatalog, clearCatalogCache } from "./catalog.mjs";
import { openCatalogBuilder, registerCatalogChoiceHooks } from "./catalog-shop.mjs";
import { registerCatalogRuntimeSocket } from "./catalog-runtime.mjs";
import { merchantModeFor } from "./merchant.mjs";
import { initializeManagedMerchantWeightExemptions, registerStockWeightHooks } from "./stock-encumbrance.mjs";
import { registerMerchantUiHooks } from "./merchant-ui.mjs";

let builderApplication = null;

function validateEnvironment() {
  if (!game.user.isGM) { ui.notifications.warn("Only the GM can build shops."); return false; }
  if (game.system.id !== "dnd5e") { ui.notifications.error("EasyShops currently supports D&D 5e only."); return false; }
  if (!game.modules.get(ITEM_PILES_ID)?.active || !game.modules.get("itempilesdnd5e")?.active) {
    ui.notifications.error("Activate Item Piles and Item Piles: D&D 5e before using EasyShops."); return false;
  }
  const api = game.itempiles?.API;
  const required = [
    "isItemPileMerchant", "updateItemPile", "revertTokensFromItemPiles", "turnTokensIntoItemPiles",
    "addItems", "removeItems", "renderItemPileInterface", "getPricesForItem", "tradeItems"
  ];
  const missing = required.filter(name => typeof api?.[name] !== "function");
  if (missing.length) {
    console.error(`${MODULE_ID} | Item Piles API is missing required functions`, missing);
    ui.notifications.error(`EasyShops needs a compatible Item Piles API. Missing: ${missing.join(", ")}.`);
    return false;
  }
  return true;
}

function selectedMerchantToken() {
  const selected = [...(canvas?.tokens?.controlled ?? [])];
  if (!selected.length) { ui.notifications.warn("Select one NPC token on the canvas."); return null; }
  if (selected.length > 1) ui.notifications.info("Multiple tokens selected; EasyShops will use the first one.");
  const token = selected[0];
  if (!token.actor) { ui.notifications.error("The selected token has no actor."); return null; }
  return token;
}

async function catalogForBuilder() {
  ui.notifications.info("EasyShops is indexing installed item and spell compendiums...");
  const catalog = await buildCatalog();
  if (!catalog.entries.length && !catalog.spells.length) {
    ui.notifications.error("No compatible items or spells were found in installed compendiums.");
    return null;
  }
  return catalog;
}

async function openBuilder() {
  if (!validateEnvironment()) return;
  const token = selectedMerchantToken(); if (!token) return;
  const catalog = await catalogForBuilder(); if (!catalog) return;
  if (builderApplication?.rendered) await builderApplication.close();
  builderApplication = new ShopBuilderApplication(token, catalog);
  builderApplication.render(true);
  return builderApplication;
}

async function openCatalog() {
  if (!validateEnvironment()) return;
  const token = selectedMerchantToken(); if (!token) return;
  const catalog = await catalogForBuilder(); if (!catalog) return;
  return openCatalogBuilder(token, catalog);
}

async function configureSources() { return openSourceConfiguration(await buildCatalog()); }

async function restockSelectedMerchant() {
  const token = selectedMerchantToken(); if (!token) return;
  const mode = merchantModeFor(token.document ?? token);
  if (mode === "catalog") return openCatalog();
  if (mode === "curated") return openBuilder();

  const catalogShop = token.actor?.getFlag(MODULE_ID, "catalogShop") ?? token.document?.getFlag(MODULE_ID, "catalogShop");
  if (catalogShop) return openCatalog();
  const shop = token.actor?.getFlag(MODULE_ID, "shop") ?? token.document?.getFlag(MODULE_ID, "shop");
  if (shop) return openBuilder();
  return ui.notifications.warn("The selected token has no EasyShops merchant profile. Open one of the builders first.");
}

async function ensureManagedMacro({ flag, name, img, command }) {
  if (!game.user.isGM) return;
  const existing = game.macros.find(macro => macro.getFlag(MODULE_ID, "managedMacro") === flag);
  const data = { name, type: "script", scope: "global", img, command, flags: { [MODULE_ID]: { managedMacro: flag } } };
  if (existing) {
    if (existing.name !== name || existing.img !== img || existing.command !== command) await existing.update(data);
  } else await Macro.create(data);
}

async function ensureWorldMacros() {
  await ensureManagedMacro({ flag: "open", name: "EasyShops", img: "icons/environment/settlement/city-night.webp", command: "await game.easyShops.open();" });
  await ensureManagedMacro({ flag: "catalog", name: "EasyShops — Catalog Shop", img: "icons/containers/chest/chest-reinforced-steel-brown.webp", command: "await game.easyShops.openCatalog();" });
}

function registerWithHub(api) {
  if (!game.easyModules?.register) return;
  game.easyModules.register({ id: MODULE_ID, moduleId: MODULE_ID, moduleIds: [MODULE_ID], globalApis: ["easyShops"], title: "EasyShops", description: "Build configurable merchants or compact full-catalog shops from installed compendiums.", actionLabel: "Build Shop", configLabel: "Sources", iconClass: "fas fa-store", status: "available", order: 70, onClick: api.open, onConfigure: api.openConfiguration, onReset: api.restoreDefaults });
}

async function restoreDefaults() {
  await game.settings.set(MODULE_ID, SETTINGS.SOURCE_PACKS, { version: 0, selected: [] });
  await game.settings.set(MODULE_ID, SETTINGS.LAST_CONFIGURATION, foundry.utils.deepClone(DEFAULT_CONFIGURATION));
  clearCatalogCache();
  ui.notifications.info("EasyShops defaults restored.");
}

Hooks.once("init", () => {
  game.settings.register(MODULE_ID, SETTINGS.SOURCE_PACKS, { name: "EasyShops Source Compendiums", scope: "world", config: false, type: Object, default: { version: 0, selected: [] } });
  game.settings.register(MODULE_ID, SETTINGS.LAST_CONFIGURATION, { name: "EasyShops Last Configuration", scope: "world", config: false, type: Object, default: foundry.utils.deepClone(DEFAULT_CONFIGURATION) });
  game.settings.registerMenu(MODULE_ID, "configurationMenu", { name: "EasyShops Configuration", label: "Configure EasyShops", hint: "Choose the default Item and Spell compendium sources used by new merchant builders.", icon: "fas fa-store", type: SourceConfigurationApplication, restricted: true });
});

Hooks.once("ready", async () => {
  registerCatalogRuntimeSocket();
  registerCatalogChoiceHooks();
  registerStockWeightHooks();
  registerMerchantUiHooks();
  await initializeManagedMerchantWeightExemptions();
  const moduleVersion = game.modules.get(MODULE_ID)?.version ?? "unknown";
  const api = Object.freeze({
    open: openBuilder, start: openBuilder, launch: openBuilder,
    openCatalog, catalog: openCatalog, openCatalogShop: openCatalog,
    openConfiguration: configureSources, openConfig: configureSources, configure: configureSources,
    restock: restockSelectedMerchant, rebuildCatalog: () => buildCatalog({ force: true }),
    restoreDefaults, resetSettings: restoreDefaults, version: moduleVersion
  });
  game.easyShops = api;
  const module = game.modules.get(MODULE_ID); if (module) module.api = api;
  registerWithHub(api);
  try { await ensureWorldMacros(); }
  catch (error) { console.error(`${MODULE_ID} | Could not create managed macros`, error); ui.notifications.warn("EasyShops loaded, but one of its world macros could not be created automatically."); }
  Hooks.callAll("easyShopsReady", api);
  console.log(`${MODULE_ID} | Ready v${api.version}`);
});
