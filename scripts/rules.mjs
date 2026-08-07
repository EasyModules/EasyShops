/**
 * Catalog and shop-policy rules live here so system-data changes can be handled
 * without spreading name-based exceptions across the generator and UI.
 */

export const EXCLUDED_ITEM_NAMES = new Set([
  "handy haversack",
  "hewards handy haversack",
  // The legacy 2014 Net variants no longer map cleanly to the 2024 Net item,
  // which is equipment rather than an attack weapon.
  "net +1",
  "net +2",
  "net +3",
  // Creature-harvested poisons are useful encounter rewards, but they are not
  // treated as ordinary merchant stock by EasyShops.
  "crawler mucus",
  "carrion crawler mucus",
  "purple worm poison",
  "serpent venom",
  "spiders sting",
  "lolths sting",
  "wyvern poison"
]);

/** Parent/choice documents that require an unresolved GM selection. Concrete
 * variants from other selected sources remain eligible. */
export const ABSTRACT_CHOICE_ITEM_NAMES = new Set([
  "ammunition of slaying",
  "potion of resistance"
]);

export const STANDARD_TAVERN_DRINKS = Object.freeze([
  {
    id: "ale",
    name: "Ale",
    aliases: Object.freeze(["ale"]),
    priceGp: 0.04,
    img: "icons/containers/kitchenware/stein-empty.webp",
    description: "A mug of ordinary ale."
  },
  {
    id: "beer",
    name: "Beer",
    aliases: Object.freeze(["beer", "lager", "stout"]),
    priceGp: 0.04,
    img: "icons/containers/kitchenware/jug-bottle-clay-brown-gold-blue.webp",
    description: "A mug of ordinary beer."
  },
  {
    id: "wine",
    name: "Wine",
    aliases: Object.freeze(["wine"]),
    priceGp: 0.2,
    img: "icons/containers/kitchenware/goblet-jeweled-gold-white.webp",
    description: "A pitcher of common table wine."
  }
]);

export const MAGIC_AMMUNITION_BATCH_PRICE = Object.freeze({
  1: 200,
  2: 2000,
  3: 20000
});

export const OFFICIAL_AMMUNITION_BATCHES = Object.freeze({
  arrow: Object.freeze({ quantity: 20, priceGp: 1 }),
  crossbowBolt: Object.freeze({ quantity: 20, priceGp: 1 }),
  firearmBullet: Object.freeze({ quantity: 10, priceGp: 3 }),
  slingBullet: Object.freeze({ quantity: 20, priceGp: 0.04 }),
  blowgunNeedle: Object.freeze({ quantity: 50, priceGp: 1 })
});

const UTILITY_TOOL_PATTERN = /\b(abacus|bag of sand|ball bearings?|bell|block and tackle|caltrops?|chain(?: \(?(?:10 )?feet\)?)?|climbers? kit|crowbar|fishing tackle|grappling hook|hammer|healers? kit|hourglass|hunting trap|iron spike|ladder|lock|magnifying glass|manacles?|merchants? scale|mess kit|miners? pick|mirror|net|oil flask|pitons?|pole|portable ram|ram,? portable|rope|sealing wax|shovel|signal whistle|small knife|sledgehammer|spikes?,? iron|string(?:,? 10 ft)?|spyglass|tinderbox|whetstone)\b/;
const BLACK_MARKET_UTILITY_PATTERN = /\b(ball bearings?|caltrops?|chain|climbers? kit|crowbar|disguise kit|forgery kit|grappling hook|lock|manacles?|oil flask|portable ram|ram,? portable|rope|sealing wax|signal whistle|small knife|spyglass|thieves? tools?)\b/;
const HUNTER_UTILITY_PATTERN = /\b(climbers? kit|fishing tackle|grappling hook|hunting trap|knife|magnifying glass|net|pitons?|rope|signal whistle|spyglass|tinderbox|whetstone)\b/;
const SMITHING_UTILITY_PATTERN = /\b(anvil|chain|crowbar|hammer|horseshoe|iron spike|miners? pick|nails?|pitons?|shovel|sledgehammer|smith|spikes?,? iron|tongs|whetstone)\b/;
const BEVERAGE_PATTERN = /\b(water|ale|beer|lager|stout|wine|mead|cider|tea|coffee|milk|juice|rum|brandy|whisk(?:e)?y|liquor|spirits|beverage|drink)\b/;
const BEVERAGE_EXCLUSION_PATTERN = /\b(salt water|holy water|potion|poison|venom|waterskin)\b/;

export function isExplicitlyExcludedItem(name) {
  return EXCLUDED_ITEM_NAMES.has(String(name ?? "").trim().toLowerCase().replace(/[’']/g, ""));
}

export function isAbstractChoiceItem(name) {
  return ABSTRACT_CHOICE_ITEM_NAMES.has(String(name ?? "").trim().toLowerCase().replace(/[’']/g, ""));
}

export function isUtilityToolName(normalizedName) {
  return UTILITY_TOOL_PATTERN.test(String(normalizedName ?? ""));
}

export function isBlackMarketUtilityName(normalizedName) {
  return BLACK_MARKET_UTILITY_PATTERN.test(String(normalizedName ?? ""));
}

export function isHunterUtilityName(normalizedName) {
  return HUNTER_UTILITY_PATTERN.test(String(normalizedName ?? ""));
}

export function isSmithingUtilityName(normalizedName) {
  return SMITHING_UTILITY_PATTERN.test(String(normalizedName ?? ""));
}

export function isBeverageName(normalizedName) {
  const name = String(normalizedName ?? "");
  return !BEVERAGE_EXCLUSION_PATTERN.test(name) && BEVERAGE_PATTERN.test(name);
}

export function matchesDrinkAliases(normalizedName, aliases = []) {
  const name = String(normalizedName ?? "");
  return aliases.some(alias => new RegExp(`\\b${String(alias).replace(/[.*+?^${}()|[\\]\\]/g, "\\$&")}\\b`).test(name));
}

export function magicAmmunitionBonus(normalizedName) {
  const match = String(normalizedName ?? "").match(/\+([123])$/);
  return match ? Number(match[1]) : 0;
}

export function ammunitionPackageSize(subtype, normalizedName, isMagic = false) {
  const name = String(normalizedName ?? "");
  const type = String(subtype ?? "");
  if (isMagic) return magicAmmunitionBonus(name) ? 10 : 1;
  if (type === "firearmBullet") return 10;
  if (type === "blowgunNeedle") return 50;
  return 20;
}

/** 2024 uses enchantment activities as item templates. A raw template with no
 * concrete base item should never be sold directly. */
export function isExternalEnchantmentTemplate(entry, { enchantmentKind = "" } = {}) {
  if (enchantmentKind) return false;
  const type = String(entry?.type ?? "");
  if (!["weapon", "equipment"].includes(type)) return false;
  const baseItem = String(entry?.system?.type?.baseItem ?? "");
  if (baseItem) return false;
  const activities = Object.values(entry?.system?.activities ?? {});
  return activities.some(activity => activity?.type === "enchant" && activity?.enchant?.self === false);
}

const ARCANE_FOCUS_PATTERN = /^(crystal|orb|rod|sprig of mistletoe|totem|wand|yew wand)$/;
const SACRED_FOCUS_PATTERN = /^(alms box|amulet|censer|emblem|reliquary)$/;
const ADVENTURING_GEAR_PATTERN = /\b(bedroll|blanket|book|candle|chalk|ink|lamp|lantern|map|paper|parchment|soap|tent|torch)\b/;

export function isArcaneFocusName(normalizedName) {
  return ARCANE_FOCUS_PATTERN.test(String(normalizedName ?? ""));
}

export function isSacredFocusName(normalizedName) {
  return SACRED_FOCUS_PATTERN.test(String(normalizedName ?? ""));
}

export function isAdventuringGearName(normalizedName) {
  return ADVENTURING_GEAR_PATTERN.test(String(normalizedName ?? ""));
}
