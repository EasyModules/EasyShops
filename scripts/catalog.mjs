import {
  ALLOWED_ITEM_TYPES,
  MAGIC_FALLBACK_PRICE,
  MODULE_ID,
  OFFICIAL_SRD_PACKS,
  RARITY_LABEL,
  RARITY_RANK,
  SCROLL_META
} from "./constants.mjs";
import {
  formatGp,
  getProperties,
  getProperty,
  normalizeText,
  priceToGp,
  unique,
  weaponClass
} from "./utils.mjs";
import {
  ammunitionPackageSize,
  isAbstractChoiceItem,
  isAdventuringGearName,
  isArcaneFocusName,
  isBeverageName,
  isBlackMarketUtilityName,
  isExplicitlyExcludedItem,
  isExternalEnchantmentTemplate,
  isSacredFocusName,
  isUtilityToolName,
  magicAmmunitionBonus,
  MAGIC_AMMUNITION_BATCH_PRICE,
  OFFICIAL_AMMUNITION_BATCHES
} from "./rules.mjs";

let catalogCache = null;

const SACRED_ITEM_PATTERN = /\b(holy|sacred|blessed|prayer|saint|reliquary|incense|vestment|cleric|divine|radiant|faith|devotion|guardian|healing|restoration|resurrection|cure|protection|invocation|garlic|wooden stake|stake)\b/;
const TEMPLE_NEGATIVE_PATTERN = /\b(trapping|life stealing|soul stealing|devouring|cursed|assassin|poison|venom|toxin)\b/;
const BENEFICIAL_POTION_PATTERN = /\b(healing|heroism|vitality|speed|giant strength|strength|resistance|invulnerability|growth|water breathing|antitoxin|antidote|restoration)\b/;
const HARMFUL_PATTERN = /\b(poison|venom|toxin|assassin|malice|midnight tears|pale tincture|serpent venom|wyvern poison)\b/;
const TEMPLE_SPELL_PATTERN = /\b(aid|augury|beacon of hope|bless|ceremony|commune|cure wounds|daylight|death ward|detect evil and good|detect poison and disease|dispel evil and good|divination|divine favor|forbiddance|greater restoration|guardian of faith|guidance|heal|healing word|heroes feast|holy aura|lesser restoration|light|magic circle|mass cure wounds|mass heal|mass healing word|prayer of healing|protection from evil and good|protection from poison|raise dead|remove curse|resistance|resurrection|revivify|sacred flame|sanctuary|shield of faith|spare the dying|spirit guardians|spiritual weapon|true resurrection|warding bond)\b/;
const BLACK_MARKET_SPELL_PATTERN = /\b(alter self|charm person|darkness|detect thoughts|disguise self|dominate person|fog cloud|hold person|invisibility|knock|misty step|pass without trace|phantasmal force|silence|sleep|spider climb|suggestion|web)\b/;

function genericEnchantmentKind(entry) {
  const name = normalizeText(entry?.name).replace(/[,;:()]/g, " ").replace(/\s+/g, " ").trim();
  if (!/\+1\s+\+2\s+(?:or\s+)?\+3/.test(name)) return "";
  if (name.startsWith("weapon ")) return "weapon";
  if (name.startsWith("ammunition ")) return "ammunition";
  if (name.startsWith("shield ")) return "shield";
  if (name.startsWith("armor ")) return "armor";
  return "self";
}

function effectChanges(effectData) {
  const changes = getProperty(effectData, "system.changes") ?? getProperty(effectData, "changes") ?? [];
  return Array.isArray(changes) ? changes : [];
}

function enchantmentTierFromEffect(effect) {
  const data = effect?.toObject ? effect.toObject() : foundry.utils.deepClone(effect ?? {});
  const changes = effectChanges(data);
  const bonusChange = changes.find(change => ["system.magicalBonus", "system.armor.magicalBonus"].includes(String(change.key ?? "")));
  const nameBonus = String(data.name ?? "").match(/\+(\d+)/)?.[1];
  const bonus = Number(bonusChange?.value ?? nameBonus ?? 0);
  const rarity = String(changes.find(change => change.key === "system.rarity")?.value ?? "");
  const priceChange = changes.find(change => change.key === "system.price.value");
  const priceValue = Number(priceChange?.value ?? 0);
  if (!bonus || !rarity || !(RARITY_RANK[rarity] > 0)) return null;
  return {
    effectId: String(data._id ?? data.id ?? ""),
    name: String(data.name ?? `+${bonus}`),
    bonus,
    rarity,
    rarityRank: RARITY_RANK[rarity],
    priceValue: Number.isFinite(priceValue) ? priceValue : 0,
    priceType: String(priceChange?.type ?? "add"),
    changes: foundry.utils.deepClone(changes)
  };
}

async function hydrateEnchantmentTemplates(entries) {
  for (const entry of entries.filter(candidate => candidate.isGenericEnchantmentTemplate)) {
    try {
      const document = await fromUuid(entry.uuid);
      entry.enchantmentTiers = [...(document?.effects ?? [])]
        .map(enchantmentTierFromEffect)
        .filter(Boolean)
        .sort((a, b) => a.bonus - b.bonus);
    } catch (error) {
      console.warn(`${MODULE_ID} | Could not read enchantment tiers from ${entry.uuid}`, error);
      entry.enchantmentTiers = [];
    }
  }
}

function classifyItem(entry) {
  const type = String(entry.type ?? "");
  const subtype = String(getProperty(entry, "system.type.value", ""));
  const subSubtype = String(getProperty(entry, "system.type.subtype", ""));
  const baseItem = String(getProperty(entry, "system.type.baseItem", ""));
  const name = normalizeText(entry.name);
  const rarity = String(getProperty(entry, "system.rarity", ""));
  const isMagic = Boolean((RARITY_RANK[rarity] ?? 0) > 0 || getProperties(entry).includes("mgc"));

  if (type === "weapon") {
    if (/bow|crossbow|sling|blowgun|firearm|pistol|musket/.test(name) || subtype.endsWith("R")) return "weaponRanged";
    if (/staff/.test(name) || baseItem === "quarterstaff") return "staff";
    return "weaponMelee";
  }
  if (subtype === "shield") return "shield";
  if (["light", "medium", "heavy", "natural"].includes(subtype)) return "armor";
  if (subtype === "ammo") return "ammunition";
  if (subtype === "poison") return "poison";
  if (subtype === "scroll" || /spell scroll|scroll of/.test(name)) return "scroll";
  if (subtype === "wand") return "wand";
  if (subtype === "rod") return "rod";
  if (subtype === "staff") return "staff";
  if (subtype === "ring" || /^ring of\b/.test(name)) return "ring";

  if (subtype === "potion") {
    if (HARMFUL_PATTERN.test(name)) return "poison";
    if (/healing|antitoxin|antidote|remedy|restoration/.test(name)) return "healing";
    if (/holy water/.test(name)) return "sacred";
    return "potion";
  }

  if (type === "tool") {
    if (/smith|tinker|mason|metal/.test(`${name} ${baseItem}`)) return "smithing";
    if (/herb|alchem|poison|healer|medicine/.test(`${name} ${baseItem}`)) return "alchemy";
    if (/fishing|navigator|cartographer/.test(`${name} ${baseItem}`)) return "hunting";
    return "tool";
  }

  // Tactical devices and reusable adventuring implements belong to Tools & Utility.
  // This check is deliberately limited to mundane items so wondrous objects such as
  // Rope of Climbing and Mirror of Life Trapping remain magical merchandise.
  if (!isMagic && isUtilityToolName(name)) return "tool";
  if (!isMagic && isSacredFocusName(name)) return "sacred";
  if (!isMagic && isArcaneFocusName(name)) return "arcane";

  if (/\b(gem|jewel|jewelry|jewellery|ring|necklace|amulet|bracelet|brooch|tiara|pendant|earring|crown|circlet|periapt)\b/.test(name)) return "jewelry";
  if (/holy symbol|reliquary|incense|prayer|vestment|holy water|garlic|wooden stake/.test(name)) return "sacred";
  if (/arcane focus|druidic focus|component pouch|spellbook|crystal|orb|grimoire|tome/.test(name)) return "arcane";
  if (type === "container" || type === "backpack") return "container";
  // Wondrous and trinket-like magic must remain magical merchandise. Without this
  // guard, names such as Rope of Climbing, Mirror of Life Trapping, and Alchemy
  // Jug are mistaken for mundane adventuring, hunting, or alchemy stock.
  if (isMagic) return "general";
  if (subtype === "trade" || /trade good/.test(name)) return "trade";
  if (subtype === "food" || /\b(ration|rations|feed|food|water|ale|beer|wine|mead|cider|bread|meal|meat|fruit|grain|flour|salt|pepper|spice|tea|coffee|milk|juice|wheat|cloves|cinnamon|ginger|saffron)\b/.test(name)) return "food";
  if (/healer|healing|bandage|antitoxin|antidote|medicine/.test(name)) return "healing";
  if (HARMFUL_PATTERN.test(name)) return "poison";
  if (/herbal|alchem|mortar|cauldron/.test(name)) return "alchemy";
  if (/trap|snare|fishing|hide|fur|pelt|antler|quiver|tent|bedroll/.test(name)) return "hunting";
  if (/perfume|silk|fine clothes|art object|painting|tapestry|statuette|figurine|goblet/.test(name)) return "luxury";
  if (isAdventuringGearName(name)
    || /torch|lantern|soap|chalk|parchment|paper|ink|candle|blanket|waterskin|backpack/.test(name)) return "adventuring";
  if (type === "loot") return subtype === "trade" ? "trade" : "general";
  if (type === "consumable") return subSubtype === "ammo" ? "ammunition" : "general";
  return "general";
}

export function categoryLabel(category) {
  return ({
    weaponMelee: "Melee Weapon", weaponRanged: "Ranged Weapon", armor: "Armor", shield: "Shield",
    ammunition: "Ammunition", tool: "Tool", smithing: "Smithing", alchemy: "Alchemy",
    container: "Container", food: "Provisions", potion: "Potion", healing: "Healing",
    poison: "Poison", scroll: "Spell Scroll", arcane: "Arcane", sacred: "Sacred",
    hunting: "Survival", luxury: "Luxury", jewelry: "Jewelry & Gem", trade: "Trade Good", staff: "Staff",
    wand: "Wand", rod: "Rod", ring: "Ring", adventuring: "Adventuring Gear", general: "Other Goods"
  })[category] ?? "Other Goods";
}

function classifySpellThemes(name, school) {
  const themes = [];
  if (TEMPLE_SPELL_PATTERN.test(name)) themes.push("temple");
  if (BLACK_MARKET_SPELL_PATTERN.test(name) || ["ill", "enc", "nec"].includes(school)) themes.push("blackMarket");
  return unique(themes);
}

function classifyItemThemes(item) {
  const name = item.normalizedName;
  const themes = [];
  if (!TEMPLE_NEGATIVE_PATTERN.test(name)
    && (item.category === "sacred" || item.category === "healing" || SACRED_ITEM_PATTERN.test(name))) themes.push("temple");
  if (item.category === "potion" && BENEFICIAL_POTION_PATTERN.test(name) && !HARMFUL_PATTERN.test(name)) themes.push("temple", "beneficialPotion");
  if (item.category === "poison" || HARMFUL_PATTERN.test(name)) themes.push("harmful", "blackMarket");
  if (isBlackMarketUtilityName(name) || /\bdark clothes\b/.test(name)) themes.push("blackMarket");
  if (["dagger", "shortsword", "rapier", "hand crossbow", "blowgun", "dart", "sling"].some(term => name.includes(term))) themes.push("concealableWeapon", "blackMarket");
  if (["ring", "jewelry", "luxury"].includes(item.category)) themes.push("valuable");
  if (["healing", "potion", "poison", "alchemy"].includes(item.category) || /\b(herb|spice|mushroom|root|leaf|flower|mortar|vial|flask)\b/.test(name)) themes.push("herbal");
  if (["food", "trade", "adventuring", "container", "tool", "healing", "potion", "jewelry", "luxury", "general"].includes(item.category)) themes.push("caravan");
  if (!TEMPLE_NEGATIVE_PATTERN.test(name)
    && /\b(holy|prayer|healing|restoration|radiant|saint|devotion|guardian|faith|blessed|protection|invocation)\b/.test(name)) themes.push("templeMagic");
  return unique(themes);
}

export function isTempleRelevant(item) {
  return item.themes?.includes("temple") || item.themes?.includes("beneficialPotion") || item.themes?.includes("templeMagic");
}

export function isBlackMarketRelevant(item) {
  return item.themes?.includes("blackMarket") || item.themes?.includes("valuable") || (item.isMagic && !isTempleRelevant(item));
}

export function stockCategoryKeys(item) {
  const keys = [];
  switch (item.category) {
    case "weaponMelee":
    case "weaponRanged":
      if (item.weaponClass === "martial") keys.push("martialWeapons");
      else if (item.weaponClass === "simple") keys.push("simpleWeapons");
      else keys.push("simpleWeapons", "martialWeapons");
      break;
    case "staff":
      keys.push(item.isMagic ? "magicMisc" : (item.weaponClass === "martial" ? "martialWeapons" : "simpleWeapons"));
      break;
    case "armor":
    case "shield": keys.push("armor"); break;
    case "ammunition": keys.push("ammunition"); break;
    case "potion":
    case "healing": keys.push("potions"); break;
    case "poison": keys.push("poisons"); break;
    case "scroll": keys.push("scrolls"); break;
    case "tool":
    case "smithing":
    case "alchemy": keys.push("tools"); break;
    case "ring":
    case "jewelry": keys.push("jewelryGems"); break;
    case "luxury": keys.push(item.isMagic ? "magicMisc" : "other"); break;
    case "container":
      keys.push("containers");
      if (item.isMagic) keys.push("magicMisc");
      break;
    case "food": keys.push("provisions"); break;
    case "trade": keys.push("other"); break;
    case "sacred": keys.push("sacred"); break;
    case "hunting":
    case "adventuring": keys.push("adventuring"); break;
    case "arcane": keys.push(item.isMagic ? "magicMisc" : "tools"); break;
    case "wand":
    case "rod": keys.push("magicMisc"); break;
    case "general": keys.push(item.isMagic ? "magicMisc" : "other"); break;
    default: keys.push("other"); break;
  }
  if (isTempleRelevant(item)) keys.push("sacred");
  return unique(keys);
}

function packPriority(pack) {
  const id = String(pack.collection ?? "");
  if (id === "dnd5e.equipment24" || id === "dnd5e.spells24") return 120;
  if (id === "dnd5e.items" || id === "dnd5e.spells") return 110;
  if (id === "dnd5e.tradegoods") return 100;
  if (String(pack.metadata?.packageType ?? "") === "world") return 95;
  if (String(pack.metadata?.packageType ?? "") === "module") return 90;
  return 70;
}

function discoverItemPacks() {
  const official = new Set(OFFICIAL_SRD_PACKS);
  return [...game.packs]
    .filter(pack => pack.documentName === "Item")
    .filter(pack => {
      const packageName = pack.metadata?.packageName ?? pack.collection.split(".")[0];
      const packageType = pack.metadata?.packageType ?? "system";
      // The dnd5e system exposes class features, monster attacks, and other Item
      // packs that are not merchant catalogs. World and module Item packs remain
      // available because creators commonly use them for custom equipment.
      return packageType !== "system" || packageName !== "dnd5e" || official.has(pack.collection);
    })
    .map(pack => ({
      id: pack.collection,
      label: pack.metadata?.label ?? pack.title ?? pack.collection,
      packageName: pack.metadata?.packageName ?? pack.collection.split(".")[0],
      packageType: pack.metadata?.packageType ?? "system",
      priority: packPriority(pack),
      pack
    }))
    .sort((a, b) => b.priority - a.priority || a.label.localeCompare(b.label));
}

export function normalizeSpellEntry(entry, packInfo) {
  const id = entry._id ?? entry.id;
  const level = Number(getProperty(entry, "system.level", -1));
  if (!id || !Number.isFinite(level) || level < 0 || level > 9) return null;
  const sourceRules = String(getProperty(entry, "system.source.rules", ""));
  const normalizedName = normalizeText(entry.name);
  const school = normalizeText(getProperty(entry, "system.school", ""));
  return {
    id,
    uuid: `Compendium.${packInfo.id}.Item.${id}`,
    packId: packInfo.id,
    packLabel: packInfo.label,
    packPriority: packInfo.priority + (sourceRules === "2024" ? 4 : 0),
    name: String(entry.name ?? "Unnamed Spell"),
    normalizedName,
    img: String(entry.img ?? SCROLL_META[level]?.icon ?? "icons/svg/book.svg"),
    level,
    school,
    themes: classifySpellThemes(normalizedName, school),
    sourceRules
  };
}

export function normalizeIndexEntry(entry, packInfo) {
  if (!ALLOWED_ITEM_TYPES.has(String(entry.type ?? ""))) return null;
  if (isExplicitlyExcludedItem(entry.name)) return null;
  const id = entry._id ?? entry.id;
  if (!id) return null;

  const rarityRaw = String(getProperty(entry, "system.rarity", ""));
  const properties = getProperties(entry);
  const isMagic = Boolean((RARITY_RANK[rarityRaw] ?? 0) > 0 || properties.includes("mgc"));
  const sourcePriceGp = priceToGp(getProperty(entry, "system.price", 0));
  const sourceQuantity = Math.max(1, Number(getProperty(entry, "system.quantity", 1)) || 1);
  const enchantmentKind = genericEnchantmentKind(entry);
  const isOfficialSystemItem = packInfo.packageName === "dnd5e" && packInfo.packageType === "system";
  const isOfficialInternalTemplate = isOfficialSystemItem
    && isMagic && !rarityRaw && sourcePriceGp <= 0 && !enchantmentKind;
  const isOfficialZeroPriceMundane = isOfficialSystemItem && !isMagic && sourcePriceGp <= 0;
  const isUnsupportedTemplate = isOfficialSystemItem
    && (isAbstractChoiceItem(entry.name) || isExternalEnchantmentTemplate(entry, { enchantmentKind }));
  if (isOfficialInternalTemplate || isOfficialZeroPriceMundane || isUnsupportedTemplate) return null;

  const rarity = rarityRaw || (isMagic ? "common" : "");
  const category = classifyItem(entry);
  const normalizedName = normalizeText(entry.name);
  const ammoSubtype = String(getProperty(entry, "system.type.subtype", ""));
  const ammoBonus = category === "ammunition" ? magicAmmunitionBonus(normalizedName) : 0;
  let ammoPackageSize = category === "ammunition"
    ? ammunitionPackageSize(ammoSubtype, normalizedName, isMagic)
    : 1;
  let originalPriceGp = sourcePriceGp;
  if (category === "ammunition" && isOfficialSystemItem && ammoBonus) {
    ammoPackageSize = 10;
    originalPriceGp = MAGIC_AMMUNITION_BATCH_PRICE[ammoBonus] ?? sourcePriceGp;
  } else if (category === "ammunition" && isOfficialSystemItem && !isMagic) {
    const officialBatch = OFFICIAL_AMMUNITION_BATCHES[ammoSubtype];
    if (officialBatch) {
      ammoPackageSize = officialBatch.quantity;
      originalPriceGp = officialBatch.priceGp;
    } else if (sourceQuantity > 1 && sourcePriceGp > 0) {
      ammoPackageSize = sourceQuantity;
      originalPriceGp = sourcePriceGp;
    }
  } else if (category === "ammunition" && !isMagic && sourceQuantity > 1 && sourcePriceGp > 0) {
    ammoPackageSize = sourceQuantity;
    originalPriceGp = sourcePriceGp;
  }
  const priceGp = originalPriceGp > 0 ? originalPriceGp : (isMagic ? MAGIC_FALLBACK_PRICE[rarity] ?? 100 : 0);
  const sourceRules = String(getProperty(entry, "system.source.rules", ""));
  const normalized = {
    id,
    uuid: `Compendium.${packInfo.id}.Item.${id}`,
    sourceUuid: `Compendium.${packInfo.id}.Item.${id}`,
    packId: packInfo.id,
    packLabel: packInfo.label,
    packPriority: packInfo.priority + (sourceRules === "2024" ? 4 : 0),
    name: String(entry.name ?? "Unnamed Item"),
    normalizedName,
    descriptionText: normalizeText(getProperty(entry, "system.description.value", "").replace(/<[^>]+>/g, " ")),
    img: String(entry.img ?? "icons/svg/item-bag.svg"),
    itemType: String(entry.type ?? ""),
    subtype: String(getProperty(entry, "system.type.value", "")),
    baseItem: String(getProperty(entry, "system.type.baseItem", "")),
    weaponClass: entry.type === "weapon" ? weaponClass(entry) : "",
    category,
    categoryLabel: categoryLabel(category),
    sourcePriceGp,
    sourceQuantity,
    originalPriceGp,
    priceGp,
    ammunitionBonus: ammoBonus,
    ammunitionPackageSize: ammoPackageSize,
    priceQuantity: ammoPackageSize,
    priceEstimated: sourcePriceGp <= 0 && isMagic,
    priceLabel: `${formatGp(priceGp)}${sourcePriceGp <= 0 && isMagic ? "*" : ""}`,
    rarity,
    rarityRank: isMagic ? Math.max(1, RARITY_RANK[rarity] ?? 1) : 0,
    rarityLabel: isMagic ? (RARITY_LABEL[rarity] ?? rarity ?? "Common") : "Mundane",
    properties,
    sourceRules,
    isMagic,
    isConsumable: entry.type === "consumable" || ["potion", "healing", "poison", "ammunition", "scroll", "food"].includes(category),
    isVirtualScroll: false,
    isVirtualEnchantment: false,
    enchantmentKind,
    isGenericEnchantmentTemplate: Boolean(enchantmentKind),
    enchantmentTiers: []
  };
  normalized.themes = classifyItemThemes(normalized);
  normalized.stockCategories = stockCategoryKeys(normalized);
  return normalized;
}

export function isBeverageItem(item) {
  return Boolean(item && !item.isMagic && item.category === "food" && isBeverageName(item.normalizedName));
}

export async function buildCatalog({ force = false } = {}) {
  if (catalogCache && !force) return catalogCache;
  const packInfos = discoverItemPacks();
  const baseFields = [
    "name", "img", "type", "system.price", "system.quantity", "system.rarity",
    "system.type", "system.properties", "system.source", "system.identifier",
    "system.uses", "system.description.value", "system.level", "system.school"
  ];
  const entries = [];
  const spells = [];
  const indexedPacks = [];
  const failures = [];

  for (const packInfo of packInfos) {
    try {
      const fields = packInfo.id === "dnd5e.equipment24"
        ? [...baseFields, "system.activities"]
        : baseFields;
      const index = await packInfo.pack.getIndex({ fields });
      let compatibleCount = 0;
      let spellCount = 0;
      for (const entry of index) {
        if (entry.type === "spell") {
          const spell = normalizeSpellEntry(entry, packInfo);
          if (spell) { spells.push(spell); spellCount += 1; }
          continue;
        }
        const normalized = normalizeIndexEntry(entry, packInfo);
        if (!normalized) continue;
        entries.push(normalized);
        compatibleCount += 1;
      }
      indexedPacks.push({ ...packInfo, compatibleCount, spellCount });
    } catch (error) {
      console.warn(`${MODULE_ID} | Could not index ${packInfo.id}`, error);
      failures.push(packInfo.id);
    }
  }

  await hydrateEnchantmentTemplates(entries);
  catalogCache = { entries, spells, packs: indexedPacks, failures, indexedAt: Date.now() };
  return catalogCache;
}

export function clearCatalogCache() {
  catalogCache = null;
}
