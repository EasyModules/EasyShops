import {
  MAGIC_FALLBACK_PRICE,
  MAGIC_RARITY_WEIGHTS,
  MARKET_PROFILES,
  MODULE_ID,
  RARITY_LABEL,
  RARITY_RANK,
  SCROLL_META,
} from "./constants.mjs";
import { isBeverageItem, isBlackMarketRelevant, isTempleRelevant, stockCategoryKeys } from "./catalog.mjs";
import { selectedProfiles } from "./state.mjs";
import {
  isBlackMarketUtilityName,
  isHunterUtilityName,
  isSmithingUtilityName,
  matchesDrinkAliases,
  MAGIC_AMMUNITION_BATCH_PRICE,
  STANDARD_TAVERN_DRINKS
} from "./rules.mjs";
import { clamp, formatGp, normalizeText, randomBetween, unique } from "./utils.mjs";

export function levelRarityCap(level) {
  if (level <= 2) return 2;
  if (level <= 4) return 3;
  if (level <= 8) return 4;
  return 5;
}

export function levelPriceCap(level) {
  const caps = [0, 1000, 1500, 7000, 10000, 25000, 30000, 40000, 50000, 65000, 90000, 125000, 150000, 180000, 220000, 270000, 330000, 400000, 480000, 570000, 670000];
  return caps[clamp(Math.round(level), 1, 20)];
}

export function effectiveRarityCap(state) {
  return Math.min(levelRarityCap(state.partyLevel), MARKET_PROFILES[state.market].rarityCap);
}

export function effectivePriceCap(state) {
  return Math.round(levelPriceCap(state.partyLevel) * MARKET_PROFILES[state.market].priceMultiplier);
}

export function magicRatio(state) {
  if (state.magicMode === "none") return 0;
  if (state.magicMode === "only") return 1;
  const profiles = selectedProfiles(state);
  const market = MARKET_PROFILES[state.market];
  const level = clamp(Math.round(state.partyLevel), 1, 20);
  const baseline = 0.065 + (level - 1) * 0.0115;
  const profileBias = profiles.length
    ? Math.max(...profiles.map(profile => profile.magicBias)) * 0.42
      + (profiles.reduce((sum, profile) => sum + profile.magicBias, 0) / profiles.length) * 0.18
    : 0.03;
  return clamp((baseline + profileBias) * market.magicMultiplier, 0.06, 0.92);
}

export function minimumMagicSlots(state) {
  if (state.magicMode === "none") return 0;
  if (state.magicMode === "only") return state.stockCount;
  const stock = clamp(state.stockCount, 6, 60);
  const level = clamp(Math.round(state.partyLevel), 1, 20);
  const base = level <= 2 ? 1 : level <= 4 ? 2 : level <= 8 ? 3 : level <= 12 ? 4 : level <= 16 ? 5 : 6;
  const marketBonus = { village: 0, town: 0, city: 1, capital: 2 }[state.market] ?? 0;
  return Math.min(stock, base + marketBonus);
}

function isRelevantContainer(item) {
  return /\b(bottle|vial|flask|jar|pouch|basket|case|sack|backpack|waterskin|quiver)\b/.test(item.normalizedName);
}

function blacksmithContribution(profile, item) {
  const direct = Number(profile.weights[item.category] ?? 0);
  if (direct > 0) return direct;
  if (item.category === "tool" && isSmithingUtilityName(item.normalizedName)) {
    return Number(profile.weights.smithing ?? 0);
  }
  if (["general", "adventuring"].includes(item.category) && isSmithingUtilityName(item.normalizedName)) return 2;
  return 0;
}

function blackMarketContribution(profile, item) {
  const name = item.normalizedName;
  if (item.category === "poison") return Number(profile.weights.poison ?? 0);
  if (item.category === "scroll") return item.themes?.includes("blackMarket") ? Number(profile.weights.scroll ?? 0) : 0;
  if (["weaponMelee", "weaponRanged"].includes(item.category)) {
    return item.themes?.includes("concealableWeapon") ? Number(profile.weights[item.category] ?? 0) : 0;
  }
  if (item.category === "ammunition") return Number(profile.weights.ammunition ?? 0);
  if (["ring", "jewelry", "luxury"].includes(item.category)) return Number(profile.weights[item.category] ?? 0);
  if (["arcane", "wand", "rod"].includes(item.category)) {
    return item.isMagic && !isTempleRelevant(item) ? Number(profile.weights[item.category] ?? 0) : 0;
  }
  if (item.category === "tool" || item.category === "alchemy") {
    return (/\b(thieves|disguise|forgery|poison|gaming|dice|cards|lockpick)\b/.test(name)
      || isBlackMarketUtilityName(name))
      ? Number(profile.weights[item.category] ?? profile.weights.tool ?? 0) : 0;
  }
  if (["adventuring", "hunting", "general"].includes(item.category)) {
    return /\b(crowbar|caltrops|ball bearings|grappling hook|rope|manacles|lock|costume|dark clothes|hood|mask|sealing wax|spyglass)\b/.test(name)
      ? Number(profile.weights[item.category] ?? profile.weights.general ?? 0) : 0;
  }
  return item.isMagic && isBlackMarketRelevant(item) ? Number(profile.weights.general ?? 0) : 0;
}

function herbalistContribution(profile, item) {
  if (["healing", "potion", "poison", "alchemy"].includes(item.category)) return Number(profile.weights[item.category] ?? 0);
  if (item.category === "tool" && /\b(herbal|alchem|healer|poison|medicine|mortar)\b/.test(item.normalizedName)) return 7;
  if (item.category === "container" && /\b(bottle|vial|flask|jar|pouch|basket)\b/.test(item.normalizedName)) return Number(profile.weights.container ?? 0);
  if (["food", "trade"].includes(item.category)
    && /\b(herb|spice|pepper|saffron|clove|cinnamon|ginger|salt|tea|mushroom|root|leaf|flower|grain)\b/.test(item.normalizedName)) return Number(profile.weights[item.category] ?? 0);
  return 0;
}

function arcaneContribution(profile, item) {
  if (["scroll", "potion", "healing", "arcane", "wand", "staff", "rod"].includes(item.category)) return Number(profile.weights[item.category] ?? 0);
  if (item.category === "tool" && /\b(calligrapher|scribe|ink|book|component|focus)\b/.test(item.normalizedName)) return Number(profile.weights.tool ?? 0);
  if (item.isMagic && ["general", "ring", "jewelry", "sacred", "luxury"].includes(item.category)) {
    const arcaneName = /\b(ioun|spell|magic|mage|wizard|sorcer|warlock|arcane|teleport|telepath|mind|psychic|robe|cloak|book|tome|manual|pearl|crystal|orb|amulet|ring|eyes|sphere|cube|brazier|censer)\b/.test(item.normalizedName);
    return arcaneName ? Number(profile.weights[item.category] ?? 2) : 0;
  }
  return 0;
}

function jewelerContribution(profile, item) {
  if (!["ring", "jewelry"].includes(item.category)) return 0;
  return Number(profile.weights[item.category] ?? 0);
}

function templeContribution(profile, item) {
  if (item.category === "poison" || item.themes?.includes("harmful")) return 0;
  if (item.category === "sacred" || item.category === "healing") return Number(profile.weights[item.category] ?? 0);
  if (item.category === "potion") return item.themes?.includes("beneficialPotion") ? Number(profile.weights.potion ?? 0) : 0;
  if (item.category === "scroll") return item.themes?.includes("temple") ? Number(profile.weights.scroll ?? 0) : 0;
  if (["staff", "rod", "wand", "general", "ring", "jewelry", "arcane", "luxury"].includes(item.category)) {
    return isTempleRelevant(item) ? Number(profile.weights[item.category] ?? profile.weights.general ?? 0) : 0;
  }
  if (["tool", "alchemy"].includes(item.category)
    && /\b(healer|medicine|holy|prayer|incense|herbal)\b/.test(item.normalizedName)) return Number(profile.weights.tool ?? 0);
  if (item.category === "adventuring"
    && /\b(candle|lantern|parchment|paper|ink|garlic|stake)\b/.test(item.normalizedName)) return 3;
  return 0;
}

function hunterContribution(profile, item) {
  const direct = Number(profile.weights[item.category] ?? 0);
  if (["weaponRanged", "ammunition", "hunting", "food", "trade"].includes(item.category)) return direct;
  if (item.category === "adventuring"
    && /\b(rope|tent|bedroll|grappling|piton|torch|lantern|blanket|waterskin|backpack|pole|trap|snare)\b/.test(item.normalizedName)) return Number(profile.weights.adventuring ?? 0);
  if (item.category === "container" && isRelevantContainer(item)) return Number(profile.weights.container ?? 0);
  if (item.category === "weaponMelee"
    && /\b(dagger|spear|javelin|handaxe|shortsword|club|sickle)\b/.test(item.normalizedName)) {
    if (item.isMagic && item.rarityRank > 2) return 0;
    return Number(profile.weights.weaponMelee ?? 0);
  }
  if (item.category === "armor" && /\b(leather|hide)\b/.test(item.normalizedName)) return Number(profile.weights.armor ?? 0);
  if (item.category === "healing") return direct;
  if (item.category === "tool"
    && (/\b(fishing|navigator|cartographer|herbal|leatherworker|woodcarver)\b/.test(item.normalizedName)
      || isHunterUtilityName(item.normalizedName))) return Number(profile.weights.tool ?? 0);
  return 0;
}

function magicalArtifactsContribution(profile, item) {
  if (!item.isMagic) return 0;
  if (!["ring", "jewelry", "arcane", "wand", "staff", "rod", "general", "sacred", "luxury", "container"].includes(item.category)) return 0;
  return Number(profile.weights[item.category] ?? (item.category === "container" ? 7 : 0));
}

function caravanContribution(profile, item) {
  if (["armor", "shield"].includes(item.category)) return 0;
  if (["weaponMelee", "weaponRanged"].includes(item.category)) {
    const portable = item.weaponClass === "simple"
      || /\b(dagger|shortsword|rapier|handaxe|javelin|spear|shortbow|light crossbow|sling)\b/.test(item.normalizedName);
    if (item.isMagic && item.rarityRank > 2) return 0;
    return portable ? Number(profile.weights[item.category] ?? 0) : 0;
  }
  if (["food", "trade", "adventuring", "container", "tool", "healing", "potion", "ammunition", "jewelry", "luxury", "hunting", "general"].includes(item.category)) {
    return Number(profile.weights[item.category] ?? 0);
  }
  return 0;
}

function generalContribution(profile, item) {
  if (item.isMagic && item.rarityRank > 2) return 0;
  if (item.isMagic && ["armor", "shield", "weaponRanged"].includes(item.category)) return 0;
  return Number(profile.weights[item.category] ?? 0);
}

export function profileContribution(profile, item) {
  if (profile.requiresMagic && !item.isMagic) return 0;
  switch (profile.id) {
    case "general": return generalContribution(profile, item);
    case "blacksmith": return blacksmithContribution(profile, item);
    case "blackMarket": return blackMarketContribution(profile, item);
    case "herbalist": return herbalistContribution(profile, item);
    case "arcane": return arcaneContribution(profile, item);
    case "artifacts":
      if (!item.isMagic) return 0;
      return Number(profile.weights[item.category] ?? (item.category === "container" ? 7 : 0));
    case "jeweler": return jewelerContribution(profile, item);
    case "temple": return templeContribution(profile, item);
    case "hunter": return hunterContribution(profile, item);
    case "luxury": return magicalArtifactsContribution(profile, item);
    case "caravan": return caravanContribution(profile, item);
    case "tavern": return item.category === "food" && !/^feed$/i.test(item.name) ? Number(profile.weights.food ?? 0) : 0;
    default: return 0;
  }
}

export function matchesEnabledCategory(item, state) {
  const enabled = new Set(state.enabledCategories ?? []);
  return item.stockCategories.some(key => enabled.has(key));
}

export function combinedProfileWeight(state, item) {
  if (!matchesEnabledCategory(item, state)) return 0;
  const profiles = selectedProfiles(state);
  if (!profiles.length) return item.isMagic ? 6.5 : 7.5;
  return profiles.reduce((sum, profile) => sum + profileContribution(profile, item), 0);
}

function selectedPhysicalEntries(catalog, state) {
  const selected = new Set(state.selectedPacks);
  const filtered = catalog.entries.filter(item => selected.has(item.packId)
    && !item.isGenericEnchantmentTemplate
    && (item.priceGp > 0 || item.isMagic));
  const byName = new Map();
  for (const item of filtered) {
    if (state.randomSpellScrolls && item.category === "scroll") continue;
    const key = item.normalizedName || item.uuid;
    const current = byName.get(key);
    if (!current || item.packPriority > current.packPriority) byName.set(key, item);
  }
  return [...byName.values()];
}

function baseItemsForEnchantment(catalog, state, kind) {
  const selected = new Set(state.selectedPacks);
  const eligible = catalog.entries.filter(item => {
    if (!selected.has(item.packId) || item.isMagic || item.isGenericEnchantmentTemplate || item.priceGp <= 0) return false;
    if (kind === "weapon") return item.itemType === "weapon";
    if (kind === "ammunition") return item.category === "ammunition";
    if (kind === "shield") return item.category === "shield";
    if (kind === "armor") return item.category === "armor";
    return false;
  });
  const deduped = new Map();
  for (const item of eligible) {
    const key = `${kind}:${item.baseItem || item.normalizedName}`;
    const current = deduped.get(key);
    if (!current || item.packPriority > current.packPriority) deduped.set(key, item);
  }
  return [...deduped.values()];
}

function priceAfterEnchantment(basePrice, tier, kind = "") {
  // The 2024 ammunition template defines the listed magic-item value for ten
  // pieces. Store that batch price and tell Item Piles how many pieces the
  // listed price purchases.
  if (kind === "ammunition") {
    const batchPrice = MAGIC_AMMUNITION_BATCH_PRICE[tier.bonus];
    if (batchPrice) return batchPrice;
  }
  if (tier.priceType === "override") return tier.priceValue;
  if (tier.priceType === "upgrade") return Math.max(basePrice, tier.priceValue);
  if (tier.priceType === "multiply") return basePrice * tier.priceValue;
  if (tier.priceValue > 0) return basePrice + tier.priceValue;
  return basePrice + (MAGIC_FALLBACK_PRICE[tier.rarity] ?? 100);
}

function virtualEnchantmentEntries(catalog, state) {
  if (state.magicMode === "none") return [];
  const selected = new Set(state.selectedPacks);
  const rarityCap = effectiveRarityCap(state);
  const priceCap = effectivePriceCap(state);
  const variants = [];
  for (const template of catalog.entries.filter(item => selected.has(item.packId) && item.isGenericEnchantmentTemplate)) {
    const bases = template.enchantmentKind === "self"
      ? [{ ...template, uuid: template.uuid, priceGp: 0, originalPriceGp: 0, isMagic: false }]
      : baseItemsForEnchantment(catalog, state, template.enchantmentKind);
    for (const tier of template.enchantmentTiers ?? []) {
      if (tier.rarityRank > rarityCap) continue;
      for (const base of bases) {
        const priceGp = priceAfterEnchantment(base.priceGp, tier, template.enchantmentKind);
        if (priceGp > priceCap) continue;
        const name = template.enchantmentKind === "self"
          ? template.name.replace(/,?\s*\+1\s*,?\s*\+2\s*,?\s*(?:or\s*)?\+3/i, ` +${tier.bonus}`)
          : `${base.name} +${tier.bonus}`;
        const variant = {
          ...base,
          id: `enchantment-${template.id}-${tier.effectId}-${base.id}`,
          uuid: `EasyShops.Enchantment.${template.uuid}.${tier.effectId}.${base.uuid}`,
          sourceUuid: template.uuid,
          templateUuid: template.uuid,
          baseUuid: base.uuid,
          effectId: tier.effectId,
          enchantmentBonus: tier.bonus,
          enchantmentChanges: foundry.utils.deepClone(tier.changes),
          packId: template.packId,
          packLabel: `${template.packLabel} · ${base.packLabel}`,
          packPriority: Math.max(template.packPriority, base.packPriority) + 6,
          name,
          normalizedName: normalizeText(name),
          img: base.img,
          originalPriceGp: priceGp,
          priceGp,
          priceEstimated: false,
          priceLabel: formatGp(priceGp),
          rarity: tier.rarity,
          rarityRank: tier.rarityRank,
          rarityLabel: RARITY_LABEL[tier.rarity] ?? tier.rarity,
          properties: unique([...(base.properties ?? []), "mgc"]),
          sourceRules: template.sourceRules || base.sourceRules,
          isMagic: true,
          ammunitionBonus: template.enchantmentKind === "ammunition" ? tier.bonus : (base.ammunitionBonus ?? 0),
          ammunitionPackageSize: template.enchantmentKind === "ammunition" ? 10 : (base.ammunitionPackageSize ?? 1),
          priceQuantity: template.enchantmentKind === "ammunition" ? 10 : (base.priceQuantity ?? 1),
          isConsumable: base.isConsumable,
          isVirtualScroll: false,
          isVirtualEnchantment: true,
          isGenericEnchantmentTemplate: false,
          enchantmentKind: template.enchantmentKind,
          themes: [...(base.themes ?? [])]
        };
        variant.stockCategories = stockCategoryKeys(variant);
        variants.push(variant);
      }
    }
  }
  return variants;
}

export function maxScrollLevel(state) {
  const levelCap = Math.min(9, Math.max(0, Math.ceil(state.partyLevel / 2)));
  const rarityCap = effectiveRarityCap(state);
  const priceCap = effectivePriceCap(state);
  let allowed = 0;
  for (const [levelText, meta] of Object.entries(SCROLL_META)) {
    const level = Number(levelText);
    if (level <= levelCap && (RARITY_RANK[meta.rarity] ?? 0) <= rarityCap && meta.price <= priceCap) allowed = Math.max(allowed, level);
  }
  return allowed;
}

function virtualScrollEntries(catalog, state) {
  if (state.magicMode === "none" || !state.randomSpellScrolls || !(state.enabledCategories ?? []).includes("scrolls")) return [];
  const selected = new Set(state.selectedPacks);
  const maxLevel = maxScrollLevel(state);
  const rarityCap = effectiveRarityCap(state);
  const priceCap = effectivePriceCap(state);
  const eligible = catalog.spells.filter(spell => {
    const meta = SCROLL_META[spell.level];
    return selected.has(spell.packId) && meta && spell.level <= maxLevel
      && (RARITY_RANK[meta.rarity] ?? 0) <= rarityCap && meta.price <= priceCap;
  });
  const byName = new Map();
  for (const spell of eligible) {
    const key = spell.normalizedName || spell.uuid;
    const current = byName.get(key);
    if (!current || spell.packPriority > current.packPriority) byName.set(key, spell);
  }
  return [...byName.values()].map(spell => {
    const meta = SCROLL_META[spell.level] ?? SCROLL_META[0];
    const item = {
      id: `scroll-${spell.id}`,
      uuid: `EasyShops.Scroll.${spell.uuid}`,
      sourceUuid: spell.uuid,
      spellUuid: spell.uuid,
      spellLevel: spell.level,
      packId: spell.packId,
      packLabel: spell.packLabel,
      packPriority: spell.packPriority,
      name: `Spell Scroll: ${spell.name}`,
      normalizedName: `spell scroll ${spell.normalizedName}`,
      img: meta.icon,
      itemType: "consumable",
      subtype: "scroll",
      baseItem: "",
      weaponClass: "",
      category: "scroll",
      categoryLabel: "Spell Scroll",
      originalPriceGp: meta.price,
      priceGp: meta.price,
      priceEstimated: false,
      priceLabel: formatGp(meta.price),
      rarity: meta.rarity,
      rarityRank: RARITY_RANK[meta.rarity] ?? 1,
      rarityLabel: RARITY_LABEL[meta.rarity],
      properties: ["mgc"],
      sourceRules: spell.sourceRules,
      school: spell.school,
      themes: [...(spell.themes ?? [])],
      isMagic: true,
      isConsumable: true,
      isVirtualScroll: true,
      isVirtualEnchantment: false
    };
    item.stockCategories = ["scrolls", ...(item.themes.includes("temple") ? ["sacred"] : [])];
    return item;
  });
}

export function selectedCatalogEntries(catalog, state) {
  const combined = [
    ...selectedPhysicalEntries(catalog, state),
    ...virtualEnchantmentEntries(catalog, state),
    ...virtualScrollEntries(catalog, state)
  ];
  const byName = new Map();
  for (const item of combined) {
    const key = item.normalizedName || item.uuid;
    const current = byName.get(key);
    if (!current || item.packPriority > current.packPriority) byName.set(key, item);
  }
  return [...byName.values()];
}

export function isItemEligible(item, state) {
  if (combinedProfileWeight(state, item) <= 0) return false;
  if (item.rarityRank > effectiveRarityCap(state)) return false;
  if (item.priceGp > effectivePriceCap(state)) return false;
  if (state.magicMode === "none" && item.isMagic) return false;
  if (state.magicMode === "only" && !item.isMagic) return false;
  if (item.rarity === "artifact") return false;
  return true;
}

export function eligibleEntries(catalog, state) {
  return selectedCatalogEntries(catalog, state).filter(item => isItemEligible(item, state));
}

export function candidatePool(catalog, state, { magic = null, category = null, exclude = new Set(), entries = null } = {}) {
  const source = entries ?? eligibleEntries(catalog, state);
  return source.filter(item => {
    if (exclude.has(item.uuid)) return false;
    if (magic !== null && item.isMagic !== magic) return false;
    if (category && item.category !== category) return false;
    return true;
  });
}

function weightedEntryChoice(items, state) {
  if (!items.length) return null;
  const priceCap = effectivePriceCap(state);
  const weighted = items.map(item => {
    const categoryWeight = combinedProfileWeight(state, item);
    const affordability = clamp(1.18 - (item.priceGp / Math.max(1, priceCap)) * 0.48, 0.45, 1.18);
    const sourceWeight = item.sourceRules === "2024" ? 1.04 : 1;
    const scrollVariety = item.isVirtualScroll ? 1.12 : 1;
    return { item, weight: Math.max(0.01, categoryWeight * affordability * sourceWeight * scrollVariety) };
  });
  const total = weighted.reduce((sum, entry) => sum + entry.weight, 0);
  let roll = Math.random() * total;
  for (const entry of weighted) {
    roll -= entry.weight;
    if (roll <= 0) return entry.item;
  }
  return weighted.at(-1).item;
}

function weightedChoice(items, state) {
  if (!items.length) return null;
  const magical = items.filter(item => item.isMagic);
  const mundane = items.filter(item => !item.isMagic);
  if (!magical.length) return weightedEntryChoice(mundane, state);
  if (mundane.length) return weightedEntryChoice(items, state);

  const byRarity = new Map();
  for (const item of magical) {
    const rarity = item.rarity || "common";
    if (!byRarity.has(rarity)) byRarity.set(rarity, []);
    byRarity.get(rarity).push(item);
  }
  const distribution = MAGIC_RARITY_WEIGHTS[clamp(Math.round(state.partyLevel), 1, 20)] ?? MAGIC_RARITY_WEIGHTS[1];
  const available = [...byRarity.entries()]
    .map(([rarity, entries]) => ({ rarity, entries, weight: Number(distribution[rarity] ?? 0) }))
    .filter(group => group.weight > 0 && group.entries.length);
  if (!available.length) return weightedEntryChoice(magical, state);
  const total = available.reduce((sum, group) => sum + group.weight, 0);
  let roll = Math.random() * total;
  let selected = available.at(-1);
  for (const group of available) {
    roll -= group.weight;
    if (roll <= 0) { selected = group; break; }
  }
  return weightedEntryChoice(selected.entries, state);
}

function quantityForItem(item, state) {
  if (item.isVirtualScroll) return 1;
  if (item.category === "ammunition") {
    if (item.isMagic && !item.ammunitionBonus) return 1;
    const packageSize = Math.max(1, Number(item.ammunitionPackageSize ?? 1) || 1);
    if (item.isMagic) return state.market === "city" || state.market === "capital" ? 20 : 10;
    const desiredBatches = { village: 1, town: 1, city: randomBetween(1, 2), capital: randomBetween(2, 3) }[state.market] ?? 1;
    const maxBatches = Math.max(1, Math.floor(99 / packageSize));
    return packageSize * Math.min(desiredBatches, maxBatches);
  }
  if (item.isMagic) return 1;
  let range;
  if (item.priceGp < 0.1) range = [8, 24];
  else if (item.priceGp < 1) range = [5, 15];
  else if (item.priceGp < 10) range = [3, 9];
  else if (item.priceGp < 50) range = [2, 5];
  else if (item.priceGp < 200) range = [1, 3];
  else range = [1, 1];
  if (item.isConsumable && range[1] > 1) range[1] += 2;
  const marketBonus = { village: -1, town: 0, city: 1, capital: 2 }[state.market] ?? 0;
  return clamp(randomBetween(Math.max(1, range[0] + marketBonus), Math.max(1, range[1] + marketBonus)), 1, 99);
}

function stockEntry(item, state, existing = {}) {
  return {
    ...item,
    quantity: existing.quantity ?? quantityForItem(item, state),
    locked: Boolean(existing.locked),
    rowId: existing.rowId ?? foundry.utils.randomID(10)
  };
}

const RATION_PROFILES = new Set(["general", "temple", "hunter", "caravan", "tavern"]);

function mandatoryRationEntry(catalog, state, exclude) {
  if (state.magicMode === "only") return null;
  if (!(state.profiles ?? []).some(id => RATION_PROFILES.has(id))) return null;
  const selected = new Set(state.selectedPacks ?? []);
  const candidates = catalog.entries.filter(item => selected.has(item.packId)
    && !item.isMagic && item.priceGp > 0
    && /^rations?$/i.test(String(item.name ?? "").trim()));
  const best = candidates.sort((a, b) => b.packPriority - a.packPriority)[0];
  if (!best || exclude.has(best.uuid)) return null;
  return { ...stockEntry(best, state), featuredOrder: 4, essentialStock: true };
}

function builtInTavernDrink(definition) {
  return {
    id: `tavern-drink-${definition.id}`,
    uuid: `EasyShops.BuiltIn.${definition.id}`,
    sourceUuid: "",
    packId: MODULE_ID,
    packLabel: "EasyShops Tavern Essentials",
    packPriority: 80,
    name: definition.name,
    normalizedName: normalizeText(definition.name),
    img: definition.img,
    itemType: "consumable",
    subtype: "food",
    baseItem: "",
    weaponClass: "",
    category: "food",
    categoryLabel: "Food & Drink",
    originalPriceGp: definition.priceGp,
    priceGp: definition.priceGp,
    priceEstimated: false,
    priceLabel: formatGp(definition.priceGp),
    rarity: "",
    rarityRank: 0,
    rarityLabel: "Mundane",
    properties: [],
    sourceRules: "builtin",
    isMagic: false,
    isConsumable: true,
    isVirtualScroll: false,
    isVirtualEnchantment: false,
    isBuiltInItem: true,
    builtInKey: definition.id,
    builtInDescription: definition.description,
    stockCategories: ["provisions"],
    themes: ["tavern"]
  };
}

function featuredTavernDrinks(catalog, state, exclude) {
  if (state.magicMode === "only" || !(state.profiles ?? []).includes("tavern")) return [];
  const selected = new Set(state.selectedPacks ?? []);
  const realBeverages = catalog.entries
    .filter(item => selected.has(item.packId) && !item.isGenericEnchantmentTemplate && isBeverageItem(item))
    .sort((a, b) => b.packPriority - a.packPriority || a.name.localeCompare(b.name));

  return STANDARD_TAVERN_DRINKS.map((definition, index) => {
    const real = realBeverages.find(item => !exclude.has(item.uuid)
      && matchesDrinkAliases(item.normalizedName, definition.aliases));
    const item = real ?? builtInTavernDrink(definition);
    return {
      ...stockEntry(item, state),
      featuredOrder: index + 1,
      essentialStock: true
    };
  });
}

export function generateInventory(catalog, state, existingStock = []) {
  const eligible = eligibleEntries(catalog, state);
  const eligibleUuids = new Set(eligible.map(item => item.uuid));
  const locked = existingStock.filter(item => item.locked && eligibleUuids.has(item.uuid));
  const desired = clamp(state.stockCount, 6, 60);
  const stock = [...locked];
  const exclude = new Set(stock.map(item => item.uuid));

  for (const beverage of featuredTavernDrinks(catalog, state, exclude)) {
    if (stock.length >= desired) break;
    stock.push(beverage);
    exclude.add(beverage.uuid);
  }
  const ration = mandatoryRationEntry(catalog, state, exclude);
  if (ration && stock.length < desired) {
    stock.push(ration);
    exclude.add(ration.uuid);
  }
  const desiredMagic = state.magicMode === "only"
    ? desired
    : Math.min(desired - stock.length, Math.max(minimumMagicSlots(state), Math.round(desired * magicRatio(state))));
  let magicRemaining = Math.max(0, desiredMagic - stock.filter(item => item.isMagic).length);

  while (stock.length < desired) {
    const remainingSlots = desired - stock.length;
    const wantsMagic = state.magicMode === "only" ? true
      : state.magicMode === "none" ? false
        : (magicRemaining > 0 && (remainingSlots <= magicRemaining || Math.random() < magicRatio(state)));
    let pool = candidatePool(catalog, state, { magic: wantsMagic, exclude, entries: eligible });
    if (!pool.length && state.magicMode === "mixed") pool = candidatePool(catalog, state, { magic: null, exclude, entries: eligible });
    if (!pool.length) break;
    const item = weightedChoice(pool, state);
    if (!item) break;
    stock.push(stockEntry(item, state));
    exclude.add(item.uuid);
    if (item.isMagic && magicRemaining > 0) magicRemaining -= 1;
  }

  return stock.sort((a, b) => {
    const aFeatured = Number(a.featuredOrder ?? 999);
    const bFeatured = Number(b.featuredOrder ?? 999);
    if (aFeatured !== bFeatured) return aFeatured - bFeatured;
    if (a.categoryLabel !== b.categoryLabel) return a.categoryLabel.localeCompare(b.categoryLabel);
    return a.name.localeCompare(b.name);
  });
}

export function rerollStockEntry(catalog, state, stock, rowId) {
  const index = stock.findIndex(item => item.rowId === rowId);
  if (index < 0) return stock;
  const current = stock[index];
  const eligible = eligibleEntries(catalog, state);
  const exclude = new Set(stock.map(item => item.uuid));
  exclude.delete(current.uuid);
  let pool = candidatePool(catalog, state, { magic: current.isMagic, category: current.category, exclude, entries: eligible });
  if (!pool.length) pool = candidatePool(catalog, state, { magic: current.isMagic, exclude, entries: eligible });
  if (!pool.length) pool = candidatePool(catalog, state, { exclude, entries: eligible });
  const replacement = weightedChoice(pool, state);
  if (!replacement) return stock;
  const next = [...stock];
  next[index] = stockEntry(replacement, state, { rowId: current.rowId, locked: false });
  return next;
}

