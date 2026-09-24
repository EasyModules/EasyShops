import {
  ALLOWED_ITEM_TYPES,
  magicFallbackPrice,
  MODULE_ID,
  OFFICIAL_SRD_PACKS,
  RARITY_LABEL,
  RARITY_RANK,
  SCROLL_META
} from "./constants.mjs";
import {
  catalogDescriptionHtml,
  formatGp,
  getProperties,
  getPrimaryRarity,
  getProperty,
  normalizeRarities,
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
  isOfficialVariantIndexItem,
  isSacredFocusName,
  isUtilityToolName,
  magicAmmunitionBonus,
  MAGIC_AMMUNITION_BATCH_PRICE,
  OFFICIAL_AMMUNITION_BATCHES
} from "./rules.mjs";
import {
  entryPriority,
  isPackSourceEnabled,
  packPriority as sourcePackPriority,
  sourceDescriptor,
  sourceEnvironmentFingerprint
} from "./sources.mjs";
import { detectResolutionKind } from "./item-resolution.mjs";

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
  const bonus = Number(bonusChange?.value ?? String(data.name ?? "").match(/\+(\d+)/)?.[1] ?? 0);
  const rarityChange = changes.find(change => ["system.rarities", "system.rarity"].includes(String(change.key ?? "")));
  const rarity = normalizeRarities(rarityChange?.value)[0] ?? "";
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

function activityValues(document) {
  const activities = document?.system?.activities;
  if (!activities) return [];
  if (typeof activities.values === "function") return [...activities.values()];
  return Object.values(activities);
}

function effectValues(document) {
  const effects = document?.effects;
  if (!effects) return [];
  if (typeof effects.values === "function") return [...effects.values()];
  return Array.isArray(effects) ? effects : Object.values(effects);
}

function documentEffect(document, id) {
  return document?.effects?.get?.(id)
    ?? effectValues(document).find(effect => String(effect.id ?? effect._id ?? "") === String(id));
}

function stripHtml(value) {
  return String(value ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
}

function explicitHeaderUuids(description) {
  const firstSentence = String(description ?? "").split(/(?:<\/p>|\n)/i)[0] ?? "";
  return [...firstSentence.matchAll(/@UUID\[([^\]]+)](?:\{([^}]+)})?/g)].map(match => ({
    uuid: match[1],
    label: String(match[2] ?? "").trim()
  }));
}

/**
 * The 2024 SRD represents many magic weapons/armor as an enchantment template.
 * We only treat an external enchant activity as a catalog template when the
 * item's own rules header describes a Weapon/Armor family (or one of the two
 * explicit variant-family items). This avoids false positives such as Helm of
 * Brilliance and Oil of Sharpness, which happen to contain enchant activities
 * as part of their normal use but are themselves concrete merchandise.
 */
function namedHeaderTargets(text, kind) {
  const match = text.match(new RegExp(`^${kind}\\s*\\(([^)]+)\\)`, "i"));
  if (!match) return [];
  return match[1]
    .split(/\s+or\s+|,|\//i)
    .map(value => normalizeText(value.replace(/@UUID\[[^\]]+]\{([^}]+)}/g, "$1")))
    .map(value => value.replace(/^(?:a|an|the)\s+/, "").trim())
    .filter(Boolean);
}

function externalEnchantmentHeaderCandidate(entry, sourceRules) {
  if (String(sourceRules) !== "2024") return false;
  const name = normalizeText(entry?.name);
  if (["ring of resistance", "ammunition of slaying"].includes(name)) return true;
  const text = stripHtml(String(getProperty(entry, "system.description.value", "")));
  return /^(?:weapon|armor)\s*\(/i.test(text);
}

/**
 * The 2024 SRD represents many magic weapons/armor as an enchantment template.
 * We only treat an external enchant activity as a catalog template when the
 * item's own rules header describes a Weapon/Armor family (or one of the two
 * explicit variant-family items). This avoids false positives such as Helm of
 * Brilliance and Oil of Sharpness, which happen to contain enchant activities
 * as part of their normal use but are themselves concrete merchandise.
 */
function externalEnchantmentTargetSpec(entry, sourceRules) {
  if (String(sourceRules) !== "2024") return null;

  // A Weapon(...) / Armor(...) rules header does NOT by itself mean that the
  // compendium document is an enchantment template. Many concrete 2024 magic
  // items use the same header (Animated Shield, Sentinel Shield, Dagger of
  // Venom, Sun Blade, etc.) and must be sold as their complete source item.
  // Only documents that actually expose an external enchant activity are
  // materialized onto a mundane base at purchase time.
  const hasExternalEnchantActivity = activityValues(entry).some(activity =>
    String(activity?.type ?? "") === "enchant" && activity?.enchant?.self === false
  );
  if (!hasExternalEnchantActivity) return null;

  const name = normalizeText(entry?.name);
  const description = String(getProperty(entry, "system.description.value", ""));
  const text = stripHtml(description);
  const uuids = explicitHeaderUuids(description);

  if (name === "ring of resistance") return { mode: "self", itemType: "equipment", subtype: "ring", baseUuids: [] };
  if (name === "ammunition of slaying") return { mode: "ammunition", itemType: "consumable", subtype: "ammo", baseUuids: [] };

  if (/^weapon\s*\(/i.test(text)) {
    if (uuids.length) return { mode: "explicit", itemType: "weapon", baseUuids: uuids.map(entry => entry.uuid) };
    if (/any melee weapon/i.test(text)) return { mode: "weaponMelee", itemType: "weapon", baseUuids: [] };
    if (/any ammunition/i.test(text)) return { mode: "ammunition", itemType: "consumable", subtype: "ammo", baseUuids: [] };
    if (/any simple or martial/i.test(text)) return { mode: "weaponAny", itemType: "weapon", baseUuids: [] };
    if (/any axe/i.test(text)) return { mode: "weaponAxe", itemType: "weapon", baseUuids: [] };
    const baseNames = namedHeaderTargets(text, "Weapon");
    if (baseNames.length) return { mode: "named", itemType: "weapon", baseNames, baseUuids: [] };
    return { mode: "weaponAny", itemType: "weapon", baseUuids: [] };
  }

  if (/^armor\s*\(/i.test(text)) {
    if (uuids.length) return { mode: "explicit", itemType: "equipment", baseUuids: uuids.map(entry => entry.uuid) };
    if (/any medium or heavy/i.test(text)) {
      return { mode: "armorMediumHeavy", itemType: "equipment", excludeHide: /except hide armor/i.test(text), baseUuids: [] };
    }
    if (/any light, medium, or heavy/i.test(text)) return { mode: "armorAny", itemType: "equipment", baseUuids: [] };
    const baseNames = namedHeaderTargets(text, "Armor");
    if (baseNames.length) return { mode: "named", itemType: "equipment", baseNames, baseUuids: [] };
    return { mode: "armorAny", itemType: "equipment", baseUuids: [] };
  }

  return null;
}

async function runWithConcurrency(items, limit, worker) {
  const source = [...items];
  let cursor = 0;
  const workers = Array.from({ length: Math.min(Math.max(1, limit), source.length) }, async () => {
    while (true) {
      const index = cursor++;
      if (index >= source.length) return;
      await worker(source[index], index);
    }
  });
  await Promise.all(workers);
}

async function hydrateTemplateMetadata(entries) {
  const targets = entries.filter(candidate => candidate.isGenericEnchantmentTemplate
    || candidate.mayBeExternalEnchantmentTemplate
    || candidate.isExternalEnchantmentTemplate
    || candidate.isAbstractChoiceTemplate);

  await runWithConcurrency(targets, 8, async entry => {
    try {
      const document = await fromUuid(entry.uuid);
      if (!document) return;

      if (entry.isGenericEnchantmentTemplate) {
        entry.enchantmentTiers = effectValues(document)
          .map(enchantmentTierFromEffect)
          .filter(Boolean)
          .sort((a, b) => a.bonus - b.bonus);
      }

      if (entry.mayBeExternalEnchantmentTemplate || entry.isExternalEnchantmentTemplate) {
        const activity = activityValues(document).find(candidate => candidate?.type === "enchant" && candidate?.enchant?.self === false);
        const confirmedSpec = activity ? externalEnchantmentTargetSpec(document, entry.sourceRules) : null;
        entry.isExternalEnchantmentTemplate = Boolean(activity && confirmedSpec);
        entry.externalTargetSpec = confirmedSpec ? foundry.utils.deepClone(confirmedSpec) : null;
        entry.externalActivityId = "";
        entry.externalProfiles = [];
        if (entry.isExternalEnchantmentTemplate) {
          entry.externalActivityId = String(activity.id ?? activity._id ?? "");
          const links = Array.isArray(activity.effects) ? activity.effects : [];
          const profiles = links.map(link => {
            const effect = documentEffect(document, link?._id);
            const changes = effectChanges(effect?.toObject ? effect.toObject() : effect);
            const priceChange = changes.find(change => String(change?.key ?? "") === "system.price.value");
            const nameChange = changes.find(change => String(change?.key ?? "") === "name");
            // External 2024 templates are conceptually a magical property laid
            // over a mundane base. Most profiles encode their price surcharge as
            // an Active Effect change, but a number of official templates (Elven
            // Chain, Berserker Axe, Dwarven Plate, Dragon Slayer, etc.) omit that
            // change and keep only the rarity-level magic value on the template.
            // In those cases use the 2024 rarity value as the implicit surcharge.
            // This also handles Dragon Scale Mail correctly: 40,000 gp magic
            // value + 50 gp Scale Mail = the template's 40,050 gp reference price.
            const implicitSurcharge = priceChange
              ? 0
              : magicFallbackPrice(entry.rarity, "2024");
            const namePattern = String(nameChange?.value ?? "");
            return {
              id: String(link?._id ?? ""),
              name: String(effect?.name ?? link?._id ?? "Variant"),
              img: String(effect?.img ?? entry.img ?? ""),
              namePattern,
              priceType: String(priceChange?.type ?? (implicitSurcharge > 0 ? "add" : "")),
              priceValue: priceChange
                ? (Number(priceChange?.value ?? 0) || 0)
                : Math.max(0, Number(implicitSurcharge ?? 0) || 0),
              priceNative: Boolean(priceChange),
              purchaseProfile: Boolean(priceChange || namePattern.includes("{}"))
            };
          }).filter(profile => profile.id);
          // Some templates expose supplemental enchantment profiles used only
          // after the main item exists (Hammer of Thunderbolts' paired-attunement
          // Giant's Bane profile is the SRD example). If the activity contains
          // normal purchase profiles, keep those and exclude supplemental-only
          // profiles from the shop chooser.
          const hasPurchaseProfiles = profiles.some(profile => profile.purchaseProfile);
          entry.externalProfiles = (hasPurchaseProfiles
            ? profiles.filter(profile => profile.purchaseProfile)
            : profiles).map(({ purchaseProfile, ...profile }) => profile);
        }
      }

      if (entry.isAbstractChoiceTemplate && normalizeText(entry.name) === "potion of resistance") {
        entry.abstractProfiles = effectValues(document)
          .filter(effect => String(effect?.type ?? "") === "base")
          .map(effect => ({ id: String(effect.id ?? effect._id ?? ""), name: String(effect.name ?? "Resistance"), img: String(effect.img ?? entry.img ?? "") }))
          .filter(profile => profile.id);
      }
    } catch (error) {
      console.warn(`${MODULE_ID} | Could not read template metadata from ${entry.uuid}`, error);
      if (entry.isGenericEnchantmentTemplate) entry.enchantmentTiers = [];
      if (entry.isExternalEnchantmentTemplate) entry.externalProfiles = [];
      if (entry.isAbstractChoiceTemplate) entry.abstractProfiles = [];
    }
  });
}

function classifyItem(entry) {
  const type = String(entry.type ?? "");
  const subtype = String(getProperty(entry, "system.type.value", ""));
  const subSubtype = String(getProperty(entry, "system.type.subtype", ""));
  const baseItem = String(getProperty(entry, "system.type.baseItem", ""));
  const name = normalizeText(entry.name);
  const rarity = getPrimaryRarity(entry);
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
  if (!isMagic && isUtilityToolName(name)) return "tool";
  if (!isMagic && isSacredFocusName(name)) return "sacred";
  if (!isMagic && isArcaneFocusName(name)) return "arcane";
  if (/\b(gem|jewel|jewelry|jewellery|ring|necklace|amulet|bracelet|brooch|tiara|pendant|earring|crown|circlet|periapt)\b/.test(name)) return "jewelry";
  if (/holy symbol|reliquary|incense|prayer|vestment|holy water|garlic|wooden stake/.test(name)) return "sacred";
  if (/arcane focus|druidic focus|component pouch|spellbook|crystal|orb|grimoire|tome/.test(name)) return "arcane";
  if (type === "container" || type === "backpack") return "container";
  if (isMagic) return "general";
  if (subtype === "trade" || /trade good/.test(name)) return "trade";
  if (subtype === "food" || /\b(ration|rations|feed|food|water|ale|beer|wine|mead|cider|bread|meal|meat|fruit|grain|flour|salt|pepper|spice|tea|coffee|milk|juice|wheat|cloves|cinnamon|ginger|saffron)\b/.test(name)) return "food";
  if (/healer|healing|bandage|antitoxin|antidote|medicine/.test(name)) return "healing";
  if (HARMFUL_PATTERN.test(name)) return "poison";
  if (/herbal|alchem|mortar|cauldron/.test(name)) return "alchemy";
  if (/trap|snare|fishing|hide|fur|pelt|antler|quiver|tent|bedroll/.test(name)) return "hunting";
  if (/perfume|silk|fine clothes|art object|painting|tapestry|statuette|figurine|goblet/.test(name)) return "luxury";
  if (isAdventuringGearName(name) || /torch|lantern|soap|chalk|parchment|paper|ink|candle|blanket|waterskin|backpack/.test(name)) return "adventuring";
  if (type === "loot") return subtype === "trade" ? "trade" : "general";
  if (type === "consumable") return subSubtype === "ammo" ? "ammunition" : "general";
  return "general";
}

export function categoryLabel(category) {
  return ({
    weaponMelee: "Melee Weapon", weaponRanged: "Ranged Weapon", armor: "Armor", shield: "Shield",
    ammunition: "Ammunition", tool: "Tool", smithing: "Smithing", alchemy: "Alchemy", container: "Container",
    food: "Provisions", potion: "Potion", healing: "Healing", poison: "Poison", scroll: "Spell Scroll",
    arcane: "Arcane", sacred: "Sacred", hunting: "Survival", luxury: "Luxury", jewelry: "Jewelry & Gem",
    trade: "Trade Good", staff: "Staff", wand: "Wand", rod: "Rod", ring: "Ring", adventuring: "Adventuring Gear",
    general: "Other Goods"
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
  if (!TEMPLE_NEGATIVE_PATTERN.test(name) && (item.category === "sacred" || item.category === "healing" || SACRED_ITEM_PATTERN.test(name))) themes.push("temple");
  if (item.category === "potion" && BENEFICIAL_POTION_PATTERN.test(name) && !HARMFUL_PATTERN.test(name)) themes.push("temple", "beneficialPotion");
  if (item.category === "poison" || HARMFUL_PATTERN.test(name)) themes.push("harmful", "blackMarket");
  if (isBlackMarketUtilityName(name) || /\bdark clothes\b/.test(name)) themes.push("blackMarket");
  if (["dagger", "shortsword", "rapier", "hand crossbow", "blowgun", "dart", "sling"].some(term => name.includes(term))) themes.push("concealableWeapon", "blackMarket");
  if (["ring", "jewelry", "luxury"].includes(item.category)) themes.push("valuable");
  if (["healing", "potion", "poison", "alchemy"].includes(item.category) || /\b(herb|spice|mushroom|root|leaf|flower|mortar|vial|flask)\b/.test(name)) themes.push("herbal");
  if (["food", "trade", "adventuring", "container", "tool", "healing", "potion", "jewelry", "luxury", "general"].includes(item.category)) themes.push("caravan");
  if (!TEMPLE_NEGATIVE_PATTERN.test(name) && /\b(holy|prayer|healing|restoration|radiant|saint|devotion|guardian|faith|blessed|protection|invocation)\b/.test(name)) themes.push("templeMagic");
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
    case "staff": keys.push(item.isMagic ? "magicMisc" : (item.weaponClass === "martial" ? "martialWeapons" : "simpleWeapons")); break;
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
    case "container": keys.push("containers"); if (item.isMagic) keys.push("magicMisc"); break;
    case "food": keys.push("provisions"); break;
    case "trade": keys.push("other"); break;
    case "sacred": keys.push("sacred"); break;
    case "hunting":
    case "adventuring": keys.push("adventuring"); break;
    case "arcane": keys.push(item.isMagic ? "magicMisc" : "tools"); break;
    case "wand":
    case "rod": keys.push("magicMisc"); break;
    case "general": keys.push(item.isMagic ? "magicMisc" : "other"); break;
    default: keys.push("other");
  }
  if (isTempleRelevant(item)) keys.push("sacred");
  return unique(keys);
}

function discoverItemPacks() {
  const official = new Set(OFFICIAL_SRD_PACKS);
  return [...game.packs]
    .filter(pack => pack.documentName === "Item")
    .filter(pack => {
      const packageName = pack.metadata?.packageName ?? pack.collection.split(".")[0];
      const packageType = pack.metadata?.packageType ?? "system";
      return packageType !== "system" || packageName !== "dnd5e" || official.has(pack.collection);
    })
    .map(pack => {
      const folderNames = new Map();
      for (const folder of pack.folders ?? []) folderNames.set(folder.id, folder.name);
      return {
        id: pack.collection,
        label: pack.metadata?.label ?? pack.title ?? pack.collection,
        packageName: pack.metadata?.packageName ?? pack.collection.split(".")[0],
        packageType: pack.metadata?.packageType ?? "system",
        priority: sourcePackPriority(pack),
        sourceEnabled: isPackSourceEnabled(pack.collection),
        ...sourceDescriptor(pack),
        folderNames,
        pack
      };
    })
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
    packPriority: entryPriority(packInfo, sourceRules),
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
  if (!ALLOWED_ITEM_TYPES.has(String(entry.type ?? "")) || isExplicitlyExcludedItem(entry.name)) return null;
  const id = entry._id ?? entry.id;
  if (!id) return null;

  const sourceRules = String(getProperty(entry, "system.source.rules", ""));
  const rarityRaw = getPrimaryRarity(entry);
  const properties = getProperties(entry);
  const isMagic = Boolean((RARITY_RANK[rarityRaw] ?? 0) > 0 || properties.includes("mgc"));
  const sourcePriceGp = priceToGp(getProperty(entry, "system.price", 0));
  const sourceQuantity = Math.max(1, Number(getProperty(entry, "system.quantity", 1)) || 1);
  const enchantmentKind = genericEnchantmentKind(entry);
  const externalTargetSpec = enchantmentKind ? null : externalEnchantmentTargetSpec(entry, sourceRules);
  const mayBeExternalEnchantmentTemplate = !enchantmentKind && externalEnchantmentHeaderCandidate(entry, sourceRules);
  const abstractChoice = sourceRules === "2024" && isAbstractChoiceItem(entry.name);
  const isOfficialSystemItem = packInfo.packageName === "dnd5e" && packInfo.packageType === "system";
  const folderName = String(packInfo.folderNames?.get?.(entry.folder) ?? "");

  // Supplemental documents are implementation helpers for other magic items,
  // not standalone merchant goods (e.g. Clawed Gauntlet for Demon Armor).
  if (isOfficialSystemItem && sourceRules === "2024" && folderName === "Supplemental") return null;
  if (isOfficialSystemItem && sourceRules === "2024" && isOfficialVariantIndexItem(entry.name)) return null;

  const isOfficialInternalTemplate = isOfficialSystemItem
    && isMagic && !rarityRaw && sourcePriceGp <= 0
    && !enchantmentKind && !externalTargetSpec && !abstractChoice;
  const isOfficialZeroPriceMundane = isOfficialSystemItem && !isMagic && sourcePriceGp <= 0;
  if (isOfficialInternalTemplate || isOfficialZeroPriceMundane) return null;

  const rarity = rarityRaw || (isMagic ? "common" : "");
  const category = classifyItem(entry);
  const normalizedName = normalizeText(entry.name);
  const ammoSubtype = String(getProperty(entry, "system.type.subtype", ""));
  const ammoBonus = category === "ammunition" ? magicAmmunitionBonus(normalizedName) : 0;
  let ammoPackageSize = category === "ammunition"
    ? ammunitionPackageSize(ammoSubtype, normalizedName, isMagic, sourceRules)
    : 1;
  let originalPriceGp = sourcePriceGp;

  if (category === "ammunition" && isOfficialSystemItem && sourceRules === "2024" && ammoBonus) {
    ammoPackageSize = 10;
    originalPriceGp = MAGIC_AMMUNITION_BATCH_PRICE[ammoBonus] ?? sourcePriceGp;
  } else if (category === "ammunition" && isOfficialSystemItem && sourceRules === "2024" && !isMagic) {
    const officialBatch = OFFICIAL_AMMUNITION_BATCHES[ammoSubtype];
    if (officialBatch) {
      ammoPackageSize = officialBatch.quantity;
      originalPriceGp = officialBatch.priceGp;
    } else if (sourceQuantity > 1 && sourcePriceGp > 0) {
      ammoPackageSize = sourceQuantity;
      originalPriceGp = sourcePriceGp;
    }
  } else if (category === "ammunition" && sourceRules !== "2014" && !isMagic && sourceQuantity > 1 && sourcePriceGp > 0) {
    ammoPackageSize = sourceQuantity;
    originalPriceGp = sourcePriceGp;
  }

  const priceGp = originalPriceGp > 0 ? originalPriceGp : (isMagic ? magicFallbackPrice(rarity, sourceRules) : 0);
  const normalized = {
    id,
    uuid: `Compendium.${packInfo.id}.Item.${id}`,
    sourceUuid: `Compendium.${packInfo.id}.Item.${id}`,
    packId: packInfo.id,
    packLabel: packInfo.label,
    packPriority: entryPriority(packInfo, sourceRules),
    folderName,
    name: String(entry.name ?? "Unnamed Item"),
    normalizedName,
    descriptionHtml: catalogDescriptionHtml(entry),
    descriptionText: normalizeText(catalogDescriptionHtml(entry).replace(/<[^>]+>/g, " ")),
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
    identifier: String(getProperty(entry, "system.identifier", "")),
    isMagic,
    isConsumable: entry.type === "consumable" || ["potion", "healing", "poison", "ammunition", "scroll", "food"].includes(category),
    isVirtualScroll: false,
    isVirtualEnchantment: false,
    enchantmentKind,
    isGenericEnchantmentTemplate: Boolean(enchantmentKind),
    enchantmentTiers: [],
    mayBeExternalEnchantmentTemplate,
    isExternalEnchantmentTemplate: Boolean(externalTargetSpec),
    externalTargetSpec: externalTargetSpec ? foundry.utils.deepClone(externalTargetSpec) : null,
    externalActivityId: "",
    externalProfiles: [],
    isAbstractChoiceTemplate: Boolean(abstractChoice),
    abstractProfiles: [],
    resolutionKind: "",
    resolutionRequired: false,
    resolutionUnsupported: false,
    isOfficialSystemItem,
    magicComponentPriceGp: isMagic ? priceGp : 0,
    basePriceGp: 0,
    priceIncludesPhysicalBase: false
  };
  normalized.resolutionKind = detectResolutionKind(normalized, packInfo.id);
  normalized.resolutionRequired = Boolean(normalized.resolutionKind);
  normalized.resolutionUnsupported = normalized.resolutionKind.startsWith("unsupported-");
  normalized.themes = classifyItemThemes(normalized);
  normalized.stockCategories = stockCategoryKeys(normalized);
  return normalized;
}


function physicalBaseLookupKey(item) {
  const baseItem = String(item?.baseItem ?? "").trim();
  const itemType = String(item?.itemType ?? "").trim();
  return baseItem && itemType ? `${itemType}:${baseItem}` : "";
}

function perUnitPrice(item) {
  const price = Math.max(0, Number(item?.priceGp ?? 0));
  const quantity = Math.max(1, Number(item?.priceQuantity ?? 1) || 1);
  return price / quantity;
}

function compactBaseIdentity(value) {
  return normalizeText(value).replace(/[^a-z0-9]/g, "");
}

function physicalBaseCandidateScore(item, candidate) {
  let score = 0;
  if (String(candidate?.sourceRules ?? "") === String(item?.sourceRules ?? "")) score += 100;
  if (candidate?.isOfficialSystemItem) score += 20;

  // Several mundane documents can share a baseItem (for example an arcane
  // focus Staff and a Quarterstaff). Prefer the document whose own identity
  // actually matches the baseItem key instead of whichever pack row appeared
  // first.
  const base = compactBaseIdentity(item?.baseItem);
  if (base) {
    if (compactBaseIdentity(candidate?.identifier) === base) score += 60;
    if (compactBaseIdentity(candidate?.normalizedName ?? candidate?.name) === base) score += 50;
  }
  score += Math.min(10, Math.max(0, Number(candidate?.packPriority ?? 0)) / 1000);
  return score;
}

function bestPhysicalBaseCandidate(item, candidates = []) {
  return [...candidates].sort((a, b) => physicalBaseCandidateScore(item, b) - physicalBaseCandidateScore(item, a))[0] ?? null;
}

/**
 * Official dnd5e magic weapons, armor, shields, staves, and similar concrete
 * variants store the magic item's value separately from the mundane physical
 * item's cost. The catalog already knows the concrete base through
 * system.type.baseItem, so resolve the final shop price before stock generation.
 *
 * For third-party items with an explicit authored price, preserve that price as
 * potentially already-final. If EasyShops supplied the magic fallback price,
 * adding the mundane base is safe because the fallback is only the magic value.
 */
function applyPhysicalBasePrices(entries) {
  const basesByKey = new Map();
  for (const entry of entries) {
    if (entry?.isMagic || !(Number(entry?.priceGp ?? 0) > 0)) continue;
    const key = physicalBaseLookupKey(entry);
    if (!key) continue;
    if (!basesByKey.has(key)) basesByKey.set(key, []);
    basesByKey.get(key).push(entry);
  }

  for (const item of entries) {
    if (!item?.isMagic || !item?.baseItem) continue;
    if (item.isGenericEnchantmentTemplate || item.isExternalEnchantmentTemplate || item.isAbstractChoiceTemplate) continue;

    // Official dnd5e prices use magic-value + mundane-base semantics. For
    // third-party documents, only apply the rule when EasyShops itself had to
    // estimate the magic value; otherwise respect the author's explicit price.
    if (!item.isOfficialSystemItem && !item.priceEstimated) continue;

    const key = physicalBaseLookupKey(item);
    const base = bestPhysicalBaseCandidate(item, basesByKey.get(key) ?? []);
    if (!base) continue;

    const units = Math.max(1, Number(item.priceQuantity ?? 1) || 1);
    const basePriceGp = perUnitPrice(base) * units;
    if (!(basePriceGp > 0)) continue;

    const magicComponentPriceGp = Math.max(0, Number(item.priceGp ?? 0));
    const finalPriceGp = Math.round((magicComponentPriceGp + basePriceGp) * 10000) / 10000;
    item.magicComponentPriceGp = magicComponentPriceGp;
    item.basePriceGp = Math.round(basePriceGp * 10000) / 10000;
    item.priceGp = finalPriceGp;
    item.originalPriceGp = finalPriceGp;
    item.priceIncludesPhysicalBase = true;
    item.priceLabel = `${formatGp(finalPriceGp)}${item.priceEstimated ? "*" : ""}`;
  }
}

export function isBeverageItem(item) {
  return Boolean(item && !item.isMagic && item.category === "food" && isBeverageName(item.normalizedName));
}

export async function buildCatalog({ force = false } = {}) {
  const fingerprint = sourceEnvironmentFingerprint();
  if (catalogCache && !force && catalogCache.fingerprint === fingerprint) return catalogCache;

  const packInfos = discoverItemPacks();
  const baseFields = [
    "name", "img", "type", "folder", "system.price", "system.quantity", "system.rarities", "system.rarity", "system.type",
    "system.properties", "system.source", "system.identifier", "system.uses", "system.description",
    "system.level", "system.school", "system.damage", "system.range", "system.mastery", "system.activities",
    "system.weight", "system.armor", "system.strength", "system.stealth", "system.capacity"
  ];
  const entries = [];
  const spells = [];
  const indexedPacks = [];
  const failures = [];

  for (const packInfo of packInfos) {
    try {
      const index = await packInfo.pack.getIndex({ fields: baseFields });
      let compatibleCount = 0;
      let spellCount = 0;
      for (const entry of index) {
        if (entry.type === "spell") {
          const spell = normalizeSpellEntry(entry, packInfo);
          if (spell) {
            spells.push(spell);
            spellCount += 1;
          }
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

  applyPhysicalBasePrices(entries);
  await hydrateTemplateMetadata(entries);
  catalogCache = { entries, spells, packs: indexedPacks, failures, indexedAt: Date.now(), fingerprint };
  return catalogCache;
}

export function clearCatalogCache() {
  catalogCache = null;
}
