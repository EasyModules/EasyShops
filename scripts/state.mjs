import {
  DEFAULT_CONFIGURATION,
  MAGIC_MODES,
  MODULE_ID,
  OFFICIAL_SRD_PACKS,
  SETTINGS,
  SHOP_PROFILES,
  SOURCE_DEFAULT_VERSION,
  STOCK_CATEGORIES
} from "./constants.mjs";
import { clamp, getProperty, unique } from "./utils.mjs";
import { recommendedPackIds } from "./sources.mjs";

const PROFILE_MIGRATIONS = Object.freeze({ apothecary: "herbalist" });

export function selectedProfiles(state) {
  const raw = Array.isArray(state.profiles) ? state.profiles : (state.profile ? [state.profile] : []);
  return unique(raw.map(id => PROFILE_MIGRATIONS[id] ?? id))
    .map(id => SHOP_PROFILES[id])
    .filter(Boolean);
}

export function defaultCategoriesForProfiles(profileIds) {
  const ids = unique((Array.isArray(profileIds) ? profileIds : [])
    .map(id => PROFILE_MIGRATIONS[id] ?? id)
    .filter(id => SHOP_PROFILES[id]));
  if (!ids.length) return Object.keys(STOCK_CATEGORIES);
  return unique(ids.flatMap(id => SHOP_PROFILES[id].defaultCategories)).filter(id => STOCK_CATEGORIES[id]);
}

export function profileSummary(state) {
  const profiles = selectedProfiles(state);
  return profiles.length ? profiles.map(profile => profile.label).join(" + ") : "Custom Stock";
}

export function migrateConfiguration(source = {}) {
  const cloned = foundry.utils.deepClone(source);
  const rawProfiles = Array.isArray(cloned.profiles) ? cloned.profiles : (cloned.profile ? [cloned.profile] : []);
  cloned.profiles = unique(rawProfiles.map(id => PROFILE_MIGRATIONS[id] ?? id)).filter(id => SHOP_PROFILES[id]);
  cloned.categoriesCustomized ??= false;
  cloned.enabledCategories = !cloned.categoriesCustomized
    ? defaultCategoriesForProfiles(cloned.profiles)
    : Array.isArray(cloned.enabledCategories) && cloned.enabledCategories.length
      ? unique(cloned.enabledCategories).filter(id => STOCK_CATEGORIES[id])
      : defaultCategoriesForProfiles(cloned.profiles);
  cloned.magicMode = MAGIC_MODES[cloned.magicMode] ? cloned.magicMode : (cloned.allowMagic === false ? "none" : "mixed");
  cloned.randomSpellScrolls ??= true;
  cloned.partyLevel = clamp(cloned.partyLevel ?? DEFAULT_CONFIGURATION.partyLevel, 1, 20);
  cloned.stockCount = clamp(cloned.stockCount ?? DEFAULT_CONFIGURATION.stockCount, 6, 60);
  cloned.market = cloned.market && ["village", "town", "city", "capital"].includes(cloned.market) ? cloned.market : DEFAULT_CONFIGURATION.market;
  cloned.customerPrice = clamp(cloned.customerPrice ?? 1, 0, 5);
  cloned.buybackPrice = clamp(cloned.buybackPrice ?? 0.5, 0, 5);
  cloned.tokenShopName ??= true;
  delete cloned.allowMagic;
  return cloned;
}

export function readSavedConfiguration() {
  const saved = game.settings.get(MODULE_ID, SETTINGS.LAST_CONFIGURATION) ?? {};
  const merged = foundry.utils.mergeObject(foundry.utils.deepClone(DEFAULT_CONFIGURATION), saved, { inplace: false });
  return migrateConfiguration(merged);
}

export function detectedPartyCharacters() {
  const activeCharacters = [...game.users]
    .filter(user => !user.isGM && user.active && user.character?.type === "character")
    .map(user => user.character);
  if (activeCharacters.length) return [...new Map(activeCharacters.map(actor => [actor.id, actor])).values()];
  return [...game.actors].filter(actor => actor.type === "character"
    && [...game.users].some(user => !user.isGM && actor.testUserPermission(user, "OWNER")));
}

export function detectPartyLevel() {
  const levels = detectedPartyCharacters()
    .map(actor => Number(getProperty(actor, "system.details.level", 0)))
    .filter(level => Number.isFinite(level) && level > 0);
  const average = levels.length ? Math.round(levels.reduce((sum, level) => sum + level, 0) / levels.length) : 5;
  return { level: clamp(average, 1, 20), count: levels.length };
}

export function officialSrdPacks(catalog) {
  const available = new Set(catalog.packs.map(pack => pack.id));
  return OFFICIAL_SRD_PACKS.filter(id => available.has(id));
}

export function defaultSelectedPacks(catalog) {
  const stored = game.settings.get(MODULE_ID, SETTINGS.SOURCE_PACKS) ?? {};
  const saved = Array.isArray(stored) ? stored : stored.selected;
  const available = new Set(catalog.packs.map(pack => pack.id));
  const validSaved = Array.isArray(saved) ? saved.filter(id => available.has(id)) : [];
  // Preserve explicit GM selections from earlier EasyShops versions. The
  // default version only controls future automatic defaults, not migrations
  // that would unexpectedly overwrite a world configuration.
  if (validSaved.length) return validSaved;
  const recommended = recommendedPackIds(catalog);
  if (recommended.length) return recommended;
  const official = officialSrdPacks(catalog);
  return official.length ? official : catalog.packs.filter(pack => pack.packageType === "system").map(pack => pack.id);
}

export async function saveSourcePacks(packIds) {
  await game.settings.set(MODULE_ID, SETTINGS.SOURCE_PACKS, { version: SOURCE_DEFAULT_VERSION, selected: unique(packIds) });
}
