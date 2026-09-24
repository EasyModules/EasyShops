import {
  CATALOG_GROUPS,
  CATALOG_TEMPLATE,
  MODULE_ID,
  OFFICIAL_SRD_PACKS,
  scrollMeta,
  STOCK_CATEGORIES
} from "./constants.mjs";
import { virtualEnchantmentEntries, virtualScrollEntries } from "./generator.mjs";
import { resolveCatalogOptionPrice } from "./catalog-pricing.mjs";
import {
  captureMerchantBoundary,
  generatedItemsOnActor,
  markExistingItemsNotForSale,
  merchantModeFor,
  restoreMerchantBoundary,
  setMerchantIdentity,
  snapshotGeneratedItems,
  sourceDataForStockEntry
} from "./merchant.mjs";
import { defaultSelectedPacks, saveSourcePacks } from "./state.mjs";
import { recommendedPackIds } from "./sources.mjs";
import { clamp, escapeHtml, formatGp, normalizeText, publicDescriptionHtml } from "./utils.mjs";
import { isCatalogTradeInteractionId, requestCatalogGm } from "./catalog-runtime.mjs";
import { resolutionChoiceValues, resolvedVariantName } from "./item-resolution.mjs";
import {
  abortStockWeightTransition,
  beginStockWeightTransition,
  finishStockWeightTransition
} from "./stock-encumbrance.mjs";

const CATALOG_STATE_VERSION = 5;
const CATEGORY_LABELS = Object.freeze({
  weapons: "Weapons & Ammunition",
  armor: "Armor & Shields",
  magic: "Magic Items",
  mundane: "Mundane Goods",
  scrolls: "Spell Scrolls"
});
const CHOICE_ICONS = Object.freeze({
  weapon: "icons/weapons/swords/greatsword-crossguard-engraved-green.webp",
  armor: "icons/equipment/chest/breastplate-metal-scaled-grey.webp",
  shield: "icons/equipment/shield/heater-steel-grey.webp",
  ammunition: "icons/weapons/ammunition/arrow-head-war-flight.webp",
  scroll: "icons/sundries/scrolls/scroll-bound-sealed-brown.webp"
});
const COMPACT_ENCHANTMENT_KINDS = new Set(["weapon", "armor", "shield", "ammunition"]);
const GENERIC_SCROLL_TEMPLATE_PATTERN = /^spell scroll (?:cantrip|level [1-9]|[1-9](?:st|nd|rd|th)? level)$/;

let catalogApplication = null;
let choicePurchaseBusy = false;
const interfaceBuyers = new Map();

function itemPileApi() {
  const api = game.itempiles?.API;
  if (!api) throw new Error("Item Piles is not ready.");
  return api;
}

function entityActor(entity) {
  return entity?.actor ?? (entity?.documentName === "Actor" ? entity : null);
}

function selectedTemplateKinds(catalog, selectedPacks) {
  const selected = new Set(selectedPacks);
  return new Set(
    catalog.entries
      .filter(item => selected.has(item.packId)
        && item.isGenericEnchantmentTemplate
        && item.sourceRules === "2024"
        && COMPACT_ENCHANTMENT_KINDS.has(item.enchantmentKind))
      .map(item => item.enchantmentKind)
  );
}

function selected2024SelfVariantNames(catalog, selectedPacks) {
  const selected = new Set(selectedPacks);
  const names = new Set();
  for (const template of catalog.entries.filter(item => selected.has(item.packId)
    && item.isGenericEnchantmentTemplate
    && item.sourceRules === "2024"
    && item.enchantmentKind === "self")) {
    for (const tier of template.enchantmentTiers ?? []) {
      const name = String(template.name ?? "")
        .replace(/,?\s*\+1\s*,?\s*\+2\s*,?\s*(?:or\s*)?\+3/i, ` +${tier.bonus}`);
      names.add(normalizeText(name));
    }
  }
  return names;
}

function physicalEnchantmentKind(item) {
  if (item.category === "ammunition") return "ammunition";
  if (item.category === "shield") return "shield";
  if (item.category === "armor") return "armor";
  if (item.itemType === "weapon") return "weapon";
  return "";
}

function normalizedBaseName(item) {
  const name = String(item.normalizedName ?? normalizeText(item.name));
  return name.replace(/\s+\+[123]$/, "").trim();
}

function isLegacyGenericEnchantmentVariant(item, templateKinds, mundaneBaseKeys) {
  if (item.sourceRules !== "2014" || !item.isMagic) return false;
  if (!/\s+\+[123]$/.test(String(item.normalizedName ?? ""))) return false;
  const kind = physicalEnchantmentKind(item);
  if (!kind || !templateKinds.has(kind)) return false;
  const baseKey = String(item.baseItem || normalizedBaseName(item));
  return mundaneBaseKeys.has(`${kind}:${baseKey}`);
}


function isGenericSpellScrollTemplate(item) {
  const name = String(item.normalizedName ?? normalizeText(item.name))
    .replace(/[,;:()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return GENERIC_SCROLL_TEMPLATE_PATTERN.test(name);
}

function selectedPhysicalEntries(catalog, selectedPacks) {
  const selected = new Set(selectedPacks);
  const templateKinds = selectedTemplateKinds(catalog, selectedPacks);
  const selfVariantNames = selected2024SelfVariantNames(catalog, selectedPacks);
  const raw = catalog.entries.filter(item => selected.has(item.packId)
    && !item.isGenericEnchantmentTemplate
    && !item.isExternalEnchantmentTemplate
    && !item.isAbstractChoiceTemplate
    && !item.resolutionUnsupported
    && (item.isMagic || item.priceGp > 0));

  const mundaneBaseKeys = new Set();
  for (const item of raw.filter(candidate => !candidate.isMagic)) {
    const kind = physicalEnchantmentKind(item);
    if (!kind) continue;
    mundaneBaseKeys.add(`${kind}:${String(item.baseItem || item.normalizedName || normalizeText(item.name))}`);
  }

  const byName = new Map();
  for (const item of raw) {
    // The old dnd5e.items pack contains concrete +X copies of ordinary gear.
    // When the 2024 generic enchantment template is selected, the compact choice
    // replaces those legacy copies rather than displaying both rule generations.
    if (isLegacyGenericEnchantmentVariant(item, templateKinds, mundaneBaseKeys)) continue;
    if (item.sourceRules === "2014" && item.isMagic && selfVariantNames.has(item.normalizedName)) continue;

    // These are generic level templates, not scrolls for a concrete spell.
    // Specific/unique scroll items remain eligible.
    if (item.category === "scroll" && isGenericSpellScrollTemplate(item)) continue;

    const key = item.normalizedName || item.uuid;
    const current = byName.get(key);
    if (!current || item.packPriority > current.packPriority) byName.set(key, item);
  }
  return [...byName.values()];
}

function isMundaneWeapon(item) {
  return !item.isMagic
    && (item.itemType === "weapon" || ["weaponMelee", "weaponRanged", "staff", "ammunition"].includes(item.category));
}

function isMundaneArmor(item) {
  return !item.isMagic && ["armor", "shield"].includes(item.category);
}

function isMundaneGoods(item) {
  return !item.isMagic && !isMundaneWeapon(item) && !isMundaneArmor(item);
}

function defaultQuantity(item) {
  if (item.isMagic) return 1;
  if (item.category === "ammunition") {
    const step = Math.max(1, Number(item.priceQuantity ?? 1) || 1);
    return Math.min(999, step * 5);
  }
  if (item.isConsumable || ["food", "healing", "potion", "poison"].includes(item.category)) return 10;
  return 5;
}

function normalRow(item, groupId) {
  return {
    ...foundry.utils.deepClone(item),
    rowId: foundry.utils.randomID(10),
    groupId,
    isChoice: false,
    manualAdded: false,
    quantity: defaultQuantity(item),
    priceGp: Number(item.priceGp ?? 0),
    priceCustomized: false,
    resolutionSeed: item.resolutionSeed ?? foundry.utils.randomID(16)
  };
}

function kindLabel(kind) {
  return ({ weapon: "Weapon", armor: "Armor", shield: "Shield", ammunition: "Ammunition" })[kind] ?? "Item";
}

function choiceRarity(options) {
  return options[0]?.rarity ?? "common";
}

function deriveChoicePricing(kind, options) {
  const first = options[0] ?? {};
  if (kind === "ammunition") {
    const same = options.every(option => Number(option.priceGp) === Number(first.priceGp));
    if (same) return { priceMode: "fixed", fixedPriceGp: Number(first.priceGp) || 0, surchargeGp: 0 };
  }

  const type = String(first.priceType ?? "add");
  const value = Number(first.priceValue ?? 0);
  const same = options.every(option => String(option.priceType ?? "add") === type
    && Number(option.priceValue ?? 0) === value);

  if (same && type === "add") {
    return {
      priceMode: "add",
      surchargeGp: value > 0 ? value : Math.max(0, Number(first.priceGp ?? 0) - Number(first.sourcePriceGp ?? 0)),
      fixedPriceGp: 0
    };
  }
  if (same && type === "override") {
    return { priceMode: "fixed", fixedPriceGp: value || Number(first.priceGp) || 0, surchargeGp: 0 };
  }
  if (same && type === "multiply") {
    return { priceMode: "multiply", multiplier: value || 1, fixedPriceGp: 0, surchargeGp: 0 };
  }
  if (same && type === "upgrade") {
    return { priceMode: "upgrade", floorGp: value || Number(first.priceGp) || 0, fixedPriceGp: 0, surchargeGp: 0 };
  }
  return { priceMode: "source", fixedPriceGp: 0, surchargeGp: 0 };
}

function priceFormula(choice) {
  const noun = choice.choiceType === "scroll" ? "scroll" : kindLabel(choice.choiceType).toLowerCase();
  switch (choice.priceMode) {
    case "add": return `${formatGp(choice.surchargeGp)} + ${noun} price`;
    case "fixed": return formatGp(choice.fixedPriceGp);
    case "multiply": return `${Number(choice.multiplier || 1)}× ${noun} price`;
    case "upgrade": return `at least ${formatGp(choice.floorGp)}`;
    default: return "Price shown per option";
  }
}

function compactChoiceOption(option, choice) {
  const surcharge = Number(choice?.surchargeGp ?? 0);
  const storedBase = Number(option.basePriceGp);
  const basePriceGp = Number.isFinite(storedBase)
    ? storedBase
    : choice?.priceMode === "add"
      ? Math.max(0, Number(option.priceGp ?? 0) - surcharge)
      : Number(option.sourcePriceGp ?? option.priceGp ?? 0);

  const compact = {
    uuid: option.uuid,
    name: option.name,
    img: option.img,
    sourcePriceGp: Number(option.sourcePriceGp ?? 0),
    priceGp: Number(option.priceGp ?? 0),
    basePriceGp,
    priceQuantity: Math.max(1, Number(option.priceQuantity ?? 1) || 1)
  };

  const strings = {
    sourceUuid: option.sourceUuid,
    spellUuid: option.spellUuid,
    templateUuid: option.templateUuid,
    baseUuid: option.baseUuid,
    effectId: option.effectId,
    externalActivityId: option.externalActivityId,
    enchantmentProfile: option.enchantmentProfile,
    externalPriceType: option.externalPriceType,
    abstractProfileId: option.abstractProfileId,
    enchantmentKind: option.enchantmentKind,
    rarity: option.rarity,
    sourceRules: option.sourceRules,
    itemType: option.itemType,
    subtype: option.subtype,
    category: option.category,
    packId: option.packId,
    identifier: option.identifier,
    resolutionKind: option.resolutionKind,
    resolutionValue: option.resolutionValue,
    resolutionSeed: option.resolutionSeed,
    builtInKey: option.builtInKey,
    builtInDescription: option.builtInDescription
  };
  for (const [key, value] of Object.entries(strings)) {
    if (value !== undefined && value !== null && String(value) !== "") compact[key] = value;
  }

  const numbers = {
    spellLevel: option.spellLevel,
    externalPriceValue: option.externalPriceValue,
    enchantmentBonus: option.enchantmentBonus
  };
  for (const [key, value] of Object.entries(numbers)) {
    const number = Number(value);
    if (Number.isFinite(number) && number !== 0) compact[key] = number;
    else if (key === "spellLevel" && Number.isFinite(number) && number === 0 && option.isVirtualScroll) compact[key] = 0;
  }

  for (const key of [
    "isExternalEnchantment", "selfTemplateBase", "externalPriceNative", "isAbstractVariant",
    "isVirtualScroll", "isVirtualEnchantment", "isConsumable", "isBuiltInItem", "isResolvedVariant"
  ]) {
    if (option[key]) compact[key] = true;
  }

  return compact;
}

function enchantmentChoice(kind, bonus, options) {
  const pricing = deriveChoicePricing(kind, options);
  const row = {
    rowId: foundry.utils.randomID(10),
    id: `choice-${kind}-${bonus}`,
    uuid: `EasyShops.Choice.${kind}.${bonus}`,
    name: `${kindLabel(kind)} +${bonus}`,
    normalizedName: `${kind} +${bonus}`,
    img: options[0]?.templateImg || options[0]?.img || CHOICE_ICONS[kind],
    descriptionHtml: options[0]?.templateDescriptionHtml ?? "",
    category: kind === "weapon" ? "weaponMelee" : kind,
    categoryLabel: `${kindLabel(kind)} Choice`,
    groupId: "magic",
    isChoice: true,
    choiceType: kind,
    enchantmentBonus: bonus,
    isMagic: true,
    rarity: choiceRarity(options),
    rarityLabel: options[0]?.rarityLabel ?? "Magic",
    quantity: Infinity,
    ...pricing
  };
  row.allOptions = options.map(option => compactChoiceOption(option, row));
  row.options = [...row.allOptions];
  row.priceFormula = priceFormula(row);
  return row;
}

function scrollChoice(level, options) {
  const metas = options.map(option => scrollMeta(level, option.sourceRules));
  const first = metas[0] ?? scrollMeta(level, "2024");
  const samePrice = metas.every(meta => Number(meta.price) === Number(first.price));
  const row = {
    rowId: foundry.utils.randomID(10),
    id: `choice-scroll-${level}`,
    uuid: `EasyShops.Choice.Scroll.${level}`,
    name: level === 0 ? "Spell Scroll — Cantrip" : `Spell Scroll — Level ${level}`,
    normalizedName: `spell scroll level ${level}`,
    img: first.icon ?? CHOICE_ICONS.scroll,
    category: "scroll",
    categoryLabel: "Spell Scroll Choice",
    groupId: "magic",
    isChoice: true,
    choiceType: "scroll",
    spellLevel: level,
    isMagic: true,
    rarity: first.rarity,
    rarityLabel: options[0]?.rarityLabel ?? first.rarity,
    quantity: Infinity,
    priceMode: samePrice ? "fixed" : "source",
    fixedPriceGp: samePrice ? first.price : 0,
    surchargeGp: 0
  };
  row.allOptions = options.map(option => compactChoiceOption(option, row));
  row.options = [...row.allOptions];
  row.priceFormula = samePrice ? priceFormula(row) : "Price depends on spell rules source";
  return row;
}

function selectedMundane2024Bases(catalog, state) {
  const selected = new Set(state.selectedPacks ?? []);
  return catalog.entries.filter(item => selected.has(item.packId)
    && item.sourceRules === "2024"
    && !item.isMagic
    && !item.isGenericEnchantmentTemplate
    && !item.isExternalEnchantmentTemplate
    && !item.isAbstractChoiceTemplate
    && item.priceGp > 0);
}

function baseMatchesExternalSpec(base, spec) {
  if (!base || !spec) return false;
  switch (spec.mode) {
    case "explicit": return (spec.baseUuids ?? []).includes(base.uuid);
    case "named": {
      const names = new Set((spec.baseNames ?? []).map(normalizeText));
      return names.has(normalizeText(base.name)) || names.has(normalizeText(base.baseItem));
    }
    case "weaponAny": return base.itemType === "weapon" && ["simple", "martial"].includes(base.weaponClass);
    case "weaponMelee": return base.itemType === "weapon"
      && ["simple", "martial"].includes(base.weaponClass)
      && !["weaponRanged"].includes(base.category);
    case "weaponAxe": return base.itemType === "weapon" && /\baxe\b/.test(base.normalizedName ?? "");
    case "armorAny": return base.category === "armor" && ["light", "medium", "heavy"].includes(base.subtype);
    case "armorMediumHeavy": return base.category === "armor"
      && ["medium", "heavy"].includes(base.subtype)
      && !(spec.excludeHide && /\bhide\b/.test(base.normalizedName ?? ""));
    case "ammunition": return base.category === "ammunition";
    default: return false;
  }
}

function externalOptionPrice(template, profile, base) {
  const basePrice = Number(base?.priceGp ?? 0);
  const value = Number(profile?.priceValue ?? 0);
  switch (String(profile?.priceType ?? "")) {
    case "add": return Math.max(0, basePrice + value);
    case "override": return Math.max(0, value);
    case "upgrade": return Math.max(basePrice, value);
    case "multiply": return Math.max(0, basePrice * value);
    default: return Math.max(0, Number(template.priceGp ?? 0));
  }
}

function externalOptionName(template, profile, base) {
  const pattern = String(profile?.namePattern ?? "").trim();
  if (pattern && pattern.includes("{}")) return pattern.replaceAll("{}", base?.name ?? template.name);
  if (!base) return String(profile?.name ?? template.name);
  const family = String(profile?.name ?? template.name).trim();
  return `${family} · ${base.name}`;
}

function externalProfileSuffix(label) {
  return String(label ?? "")
    .replace(/^Armor:\s*/i, "")
    .replace(/\s+Resistance$/i, "")
    .replace(/\s+Variant$/i, "")
    .trim();
}

function disambiguateExternalOptionNames(options) {
  const groups = new Map();
  for (const option of options) {
    const key = normalizeText(option.name);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(option);
  }

  for (const duplicates of groups.values()) {
    if (duplicates.length < 2) continue;
    const used = new Set();
    for (const option of duplicates) {
      const label = externalProfileSuffix(option._profileLabel)
        || String(option._profileLabel ?? "Variant").trim()
        || "Variant";
      let suffix = label;
      let serial = 2;
      while (used.has(normalizeText(suffix))) suffix = `${label} ${serial++}`;
      used.add(normalizeText(suffix));
      option.name = `${option.name} (${suffix})`;
      option.normalizedName = normalizeText(option.name);
    }
  }

  for (const option of options) delete option._profileLabel;
  return options;
}

function externalChoicePriceFormula(template, profiles, options) {
  const spec = template?.externalTargetSpec ?? {};
  const noun = spec.mode === "ammunition"
    ? "ammunition"
    : spec.itemType === "equipment"
      ? "armor"
      : spec.itemType === "weapon"
        ? "weapon"
        : "base item";
  const signatures = [...new Set((profiles ?? []).map(profile => `${String(profile?.priceType ?? "")}:${Number(profile?.priceValue ?? 0)}`))];
  if (signatures.length === 1) {
    const [type, rawValue] = signatures[0].split(":");
    const value = Number(rawValue ?? 0);
    if (type === "add") return `${formatGp(value)} + ${noun} price`;
    if (type === "override") return formatGp(value);
    if (type === "upgrade") return `at least ${formatGp(value)}`;
    if (type === "multiply") return `${value}× ${noun} price`;
  }
  const prices = (options ?? []).map(option => Number(option?.priceGp ?? 0));
  if (prices.length && prices.every(price => price === prices[0])) return formatGp(prices[0]);
  return `Price shown per ${noun}`;
}

function externalTemplateChoice(template, catalog, state) {
  const spec = template.externalTargetSpec;
  const profiles = (template.externalProfiles ?? []).length
    ? template.externalProfiles
    : [{ id: "", name: template.name, img: template.img, priceType: "", priceValue: 0, namePattern: "" }];
  const bases = spec?.mode === "self"
    ? [null]
    : selectedMundane2024Bases(catalog, state).filter(base => baseMatchesExternalSpec(base, spec));
  if (!bases.length && spec?.mode !== "self") return null;

  const options = [];
  for (const base of bases) {
    for (const profile of profiles) {
      const priceGp = externalOptionPrice(template, profile, base);
      const name = externalOptionName(template, profile, base);
      options.push({
        id: `${template.id}:${base?.id ?? "self"}:${profile.id}`,
        uuid: `EasyShops.External.${template.id}.${base?.id ?? "self"}.${profile.id}`,
        sourceUuid: template.uuid,
        templateUuid: template.uuid,
        baseUuid: base?.uuid ?? template.uuid,
        externalActivityId: template.externalActivityId,
        enchantmentProfile: profile.id,
        externalPriceType: profile.priceType ?? "",
        externalPriceValue: Number(profile.priceValue ?? 0),
        externalPriceNative: Boolean(profile.priceNative),
        isExternalEnchantment: true,
        selfTemplateBase: !base,
        name,
        normalizedName: normalizeText(name),
        img: base?.img || profile.img || template.img,
        itemType: base?.itemType ?? template.itemType,
        subtype: base?.subtype ?? template.subtype,
        category: base?.category ?? template.category,
        categoryLabel: template.categoryLabel,
        rarity: template.rarity,
        rarityRank: template.rarityRank,
        rarityLabel: template.rarityLabel,
        properties: ["mgc"],
        sourceRules: "2024",
        sourcePriceGp: base?.priceGp ?? 0,
        basePriceGp: base?.priceGp ?? 0,
        priceGp,
        priceQuantity: template.category === "ammunition" ? 1 : (base?.priceQuantity ?? 1),
        isMagic: true,
        isVirtualScroll: false,
        isVirtualEnchantment: false,
        packLabel: template.packLabel,
        _profileLabel: profile.name
      });
    }
  }
  if (!options.length) return null;
  disambiguateExternalOptionNames(options);

  const firstPrice = Number(options[0].priceGp ?? 0);
  const samePrice = options.every(option => Number(option.priceGp ?? 0) === firstPrice);
  const row = {
    rowId: foundry.utils.randomID(10),
    id: `choice-external-${template.id}`,
    uuid: `EasyShops.Choice.External.${template.id}`,
    name: template.name,
    normalizedName: template.normalizedName,
    img: template.img,
    descriptionHtml: template.descriptionHtml ?? "",
    category: options[0]?.category ?? template.category,
    categoryLabel: `${options[0]?.categoryLabel ?? template.categoryLabel} Choice`,
    groupId: "magic",
    isChoice: true,
    choiceType: "external",
    isMagic: true,
    rarity: template.rarity,
    rarityLabel: template.rarityLabel,
    quantity: Infinity,
    priceMode: samePrice ? "fixed" : "source",
    fixedPriceGp: samePrice ? firstPrice : 0,
    surchargeGp: 0
  };
  row.allOptions = options.map(option => compactChoiceOption(option, row));
  row.options = [...row.allOptions];
  row.priceFormula = externalChoicePriceFormula(template, profiles, options);
  return row;
}

function potionResistanceChoice(template) {
  const profiles = template.abstractProfiles ?? [];
  if (!profiles.length) return null;
  const priceGp = Number(template.priceGp ?? 0);
  const row = {
    rowId: foundry.utils.randomID(10),
    id: `choice-abstract-${template.id}`,
    uuid: `EasyShops.Choice.Abstract.${template.id}`,
    name: template.name,
    normalizedName: template.normalizedName,
    img: template.img,
    descriptionHtml: template.descriptionHtml ?? "",
    category: template.category,
    categoryLabel: `${template.categoryLabel} Choice`,
    groupId: "magic",
    isChoice: true,
    choiceType: "abstract",
    isMagic: true,
    rarity: template.rarity,
    rarityLabel: template.rarityLabel,
    quantity: Infinity,
    priceMode: "fixed",
    fixedPriceGp: priceGp,
    surchargeGp: 0
  };
  row.allOptions = profiles.map(profile => compactChoiceOption({
    id: `${template.id}:${profile.id}`,
    uuid: `EasyShops.Abstract.${template.id}.${profile.id}`,
    sourceUuid: template.uuid,
    templateUuid: template.uuid,
    isAbstractVariant: true,
    abstractProfileId: profile.id,
    name: `Potion of ${String(profile.name ?? "Resistance").replace(/\s+/g, " ").trim()}`,
    normalizedName: normalizeText(profile.name),
    img: profile.img || template.img,
    itemType: template.itemType,
    subtype: template.subtype,
    category: template.category,
    categoryLabel: template.categoryLabel,
    rarity: template.rarity,
    rarityRank: template.rarityRank,
    rarityLabel: template.rarityLabel,
    properties: template.properties,
    sourceRules: template.sourceRules,
    sourcePriceGp: priceGp,
    priceGp,
    priceQuantity: 1,
    isMagic: true,
    packLabel: template.packLabel
  }, row));
  row.options = [...row.allOptions];
  row.priceFormula = formatGp(priceGp);
  return row;
}

function resolutionChoiceRow(item) {
  const choices = resolutionChoiceValues(item.resolutionKind);
  if (!choices.length) return null;
  const priceGp = Number(item.priceGp ?? 0);
  const row = {
    rowId: foundry.utils.randomID(10),
    id: `choice-resolution-${item.id}`,
    uuid: `EasyShops.Choice.Resolution.${item.id}`,
    name: item.name,
    normalizedName: item.normalizedName,
    img: item.img,
    descriptionHtml: item.descriptionHtml ?? "",
    category: item.category,
    categoryLabel: `${item.categoryLabel} Choice`,
    groupId: "magic",
    isChoice: true,
    choiceType: "resolution",
    isMagic: true,
    rarity: item.rarity,
    rarityLabel: item.rarityLabel,
    quantity: Infinity,
    priceMode: "fixed",
    fixedPriceGp: priceGp,
    surchargeGp: 0
  };
  row.allOptions = choices.map(value => compactChoiceOption({
    id: `${item.id}:${normalizeText(value)}`,
    uuid: `EasyShops.Resolution.${item.id}.${normalizeText(value).replace(/\s+/g, "-")}`,
    sourceUuid: item.sourceUuid ?? item.uuid,
    packId: item.packId,
    identifier: item.identifier,
    resolutionKind: item.resolutionKind,
    resolutionValue: value,
    resolutionSeed: `${item.uuid}:${value}`,
    isResolvedVariant: true,
    name: resolvedVariantName(item, item.resolutionKind, value),
    normalizedName: normalizeText(resolvedVariantName(item, item.resolutionKind, value)),
    img: item.img,
    itemType: item.itemType,
    subtype: item.subtype,
    category: item.category,
    categoryLabel: item.categoryLabel,
    rarity: item.rarity,
    rarityRank: item.rarityRank,
    rarityLabel: item.rarityLabel,
    properties: item.properties,
    sourceRules: item.sourceRules,
    sourcePriceGp: priceGp,
    priceGp,
    priceQuantity: item.priceQuantity ?? 1,
    isMagic: true,
    isConsumable: item.isConsumable,
    packLabel: item.packLabel
  }, row));
  row.options = [...row.allOptions];
  row.priceFormula = formatGp(priceGp);
  return row;
}

function special2024ChoiceRows(catalog, state) {
  const selected = new Set(state.selectedPacks ?? []);
  const rows = [];
  for (const template of catalog.entries.filter(item => selected.has(item.packId) && item.sourceRules === "2024")) {
    if (template.isExternalEnchantmentTemplate && !template.isGenericEnchantmentTemplate) {
      const row = externalTemplateChoice(template, catalog, state);
      if (row) rows.push(row);
    } else if (template.isAbstractChoiceTemplate && normalizeText(template.name) === "potion of resistance") {
      const row = potionResistanceChoice(template);
      if (row) rows.push(row);
    }
  }
  return rows;
}


function magicGenerationState(state) {
  return {
    profiles: [],
    market: "capital",
    partyLevel: 20,
    stockCount: 60,
    magicMode: "mixed",
    randomSpellScrolls: true,
    enabledCategories: Object.keys(STOCK_CATEGORIES),
    selectedPacks: [...state.selectedPacks]
  };
}

function allCatalogCandidates(catalog, state) {
  const magicState = magicGenerationState(state);
  const combined = [
    ...selectedPhysicalEntries(catalog, state.selectedPacks),
    ...virtualEnchantmentEntries(catalog, magicState, { ignoreCaps: true }),
    ...virtualScrollEntries(catalog, magicState, { ignoreCaps: true })
  ];
  return [...new Map(combined.map(item => [item.uuid, item])).values()];
}

function sortCatalogRows(rows) {
  const order = { weapons: 1, armor: 2, magic: 3, mundane: 4 };
  return rows.sort((a, b) => (order[a.groupId] ?? 9) - (order[b.groupId] ?? 9)
    || String(a.categoryLabel).localeCompare(String(b.categoryLabel))
    || String(a.name).localeCompare(String(b.name)));
}


function legacySpecialFamilyMatch(item, specialRow) {
  if (item.sourceRules !== "2014") return false;
  const name = normalizeText(item.name);
  const family = normalizeText(specialRow.name);
  if (!name || !family) return false;
  if ((specialRow.allOptions ?? []).some(option => normalizeText(option.name) === name)) return true;

  const compatibleCategory = item.category === specialRow.category
    || (["armor", "shield"].includes(item.category) && ["armor", "shield"].includes(specialRow.category))
    || (item.category === "ammunition" && specialRow.category === "ammunition");
  if (!compatibleCategory) return false;

  if (name.endsWith(family)) return true;
  if (name.startsWith(`${family} `)) return true;
  const marker = " of ";
  const split = family.indexOf(marker);
  if (split < 0) return false;
  const head = family.slice(0, split);
  const tail = family.slice(split + marker.length);
  if (name.startsWith(`${head} of `) && name.endsWith(` ${tail}`)) return true;
  if (item.category === "ammunition" && name.endsWith(` of ${tail}`)) return true;
  return false;
}

export function buildCatalogStock(catalog, state) {
  const groups = new Set(state.groups ?? []);
  const physical = selectedPhysicalEntries(catalog, state.selectedPacks);
  const rows = [];

  if (groups.has("weapons")) {
    for (const item of physical.filter(isMundaneWeapon)) rows.push(normalRow(item, "weapons"));
  }
  if (groups.has("armor")) {
    for (const item of physical.filter(isMundaneArmor)) rows.push(normalRow(item, "armor"));
  }
  if (groups.has("mundane")) {
    for (const item of physical.filter(isMundaneGoods)) rows.push(normalRow(item, "mundane"));
  }

  if (groups.has("magic")) {
    const specialRows = special2024ChoiceRows(catalog, state);
    const resolutionRows = [];
    for (const item of physical.filter(item => item.isMagic && resolutionChoiceValues(item.resolutionKind).length)) {
      if (item.sourceRules === "2014" && specialRows.some(row => legacySpecialFamilyMatch(item, row))) continue;
      const row = resolutionChoiceRow(item);
      if (row) resolutionRows.push(row);
    }
    const replacementNames = new Set(
      specialRows.flatMap(row => row.allOptions ?? []).map(option => normalizeText(option.name))
    );

    // Artifacts have no standard market price in the 2024 rules. They remain
    // available through Add Item, but are never injected automatically. When
    // a 2024 choice family materializes the same named legacy item, the 2024
    // family is authoritative and the 2014 concrete copy stays out of the list.
    for (const item of physical.filter(item => item.isMagic && item.rarity !== "artifact")) {
      if (resolutionChoiceValues(item.resolutionKind).length) continue;
      if (item.sourceRules === "2014" && (
        replacementNames.has(normalizeText(item.name))
        || specialRows.some(row => legacySpecialFamilyMatch(item, row))
      )) continue;
      rows.push(normalRow(item, "magic"));
    }

    const magicState = magicGenerationState(state);
    const variants = virtualEnchantmentEntries(catalog, magicState, { ignoreCaps: true });
    const grouped = new Map();

    for (const option of variants) {
      if (!COMPACT_ENCHANTMENT_KINDS.has(option.enchantmentKind)) {
        if (option.rarity !== "artifact") rows.push(normalRow(option, "magic"));
        continue;
      }
      const key = `${option.enchantmentKind}:${option.enchantmentBonus}`;
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(option);
    }

    for (const [key, options] of grouped) {
      const [kind, bonus] = key.split(":");
      if (options.length) rows.push(enchantmentChoice(kind, Number(bonus), options.sort((a, b) => a.name.localeCompare(b.name))));
    }

    rows.push(...resolutionRows);
    rows.push(...specialRows);

    const scrolls = virtualScrollEntries(catalog, magicState, { ignoreCaps: true });
    const byLevel = new Map();
    for (const option of scrolls) {
      if (!byLevel.has(option.spellLevel)) byLevel.set(option.spellLevel, []);
      byLevel.get(option.spellLevel).push(option);
    }
    for (const [level, options] of [...byLevel.entries()].sort((a, b) => a[0] - b[0])) {
      rows.push(scrollChoice(level, options.sort((a, b) => a.name.localeCompare(b.name))));
    }
  }

  return sortCatalogRows(rows);
}

function catalogName(token) {
  return `${String(token?.name ?? token?.actor?.name ?? "Merchant").trim()}'s Catalog`;
}

function validSelectedPacks(catalog, savedPacks) {
  const available = new Set(catalog.packs.map(pack => pack.id));
  const saved = Array.isArray(savedPacks) ? savedPacks.filter(id => available.has(id)) : [];
  return saved.length ? saved : defaultSelectedPacks(catalog);
}

function existingCatalogState(token, catalog) {
  const mode = merchantModeFor(token.document ?? token);
  const existing = mode && mode !== "catalog"
    ? {}
    : (token.actor?.getFlag(MODULE_ID, "catalogShop")
      ?? token.document?.getFlag(MODULE_ID, "catalogShop")
      ?? {});
  const state = {
    shopName: String(existing.shopName ?? catalogName(token)),
    groups: Array.isArray(existing.groups)
      ? existing.groups.filter(id => CATALOG_GROUPS[id])
      : [],
    customerPrice: clamp(existing.customerPrice ?? 1, 0, 5),
    buybackPrice: clamp(existing.buybackPrice ?? 0.5, 0, 5),
    tokenShopName: existing.tokenShopName ?? true,
    selectedPacks: validSelectedPacks(catalog, existing.selectedPacks)
  };
  return { state, savedStock: Array.isArray(existing.stock) ? existing.stock : null };
}

function stockDescriptor(row) {
  if (row.isChoice) {
    return {
      kind: "choice",
      id: row.id,
      optionUuids: row.options.map(option => option.uuid),
      priceMode: row.priceMode,
      surchargeGp: Number(row.surchargeGp ?? 0),
      fixedPriceGp: Number(row.fixedPriceGp ?? 0),
      multiplier: Number(row.multiplier ?? 1),
      floorGp: Number(row.floorGp ?? 0)
    };
  }
  return {
    kind: "item",
    uuid: row.uuid,
    groupId: row.groupId,
    quantity: Number(row.quantity ?? 1),
    priceGp: Number(row.priceGp ?? 0),
    priceCustomized: Boolean(row.priceCustomized),
    manualAdded: Boolean(row.manualAdded),
    resolutionSeed: row.resolutionSeed ?? ""
  };
}

export function serializeCatalogStock(stock) {
  return stock.map(stockDescriptor);
}

export function restoreCatalogStock(catalog, state, savedStock) {
  if (!Array.isArray(savedStock)) return buildCatalogStock(catalog, state);

  const baseRows = buildCatalogStock(catalog, state);
  const choices = new Map(baseRows.filter(row => row.isChoice).map(row => [row.id, row]));
  const candidates = new Map(allCatalogCandidates(catalog, state).map(item => [item.uuid, item]));
  const allSourceState = { ...state, selectedPacks: catalog.packs.map(pack => pack.id) };
  const allCandidates = new Map(allCatalogCandidates(catalog, allSourceState).map(item => [item.uuid, item]));
  const restored = [];
  const seen = new Set();

  for (const saved of savedStock) {
    if (saved?.kind === "choice") {
      const source = choices.get(saved.id);
      if (!source || seen.has(`choice:${saved.id}`)) continue;
      const row = foundry.utils.deepClone(source);
      row.rowId = foundry.utils.randomID(10);
      const allowed = new Set(row.allOptions.map(option => option.uuid));
      const savedOptions = Array.isArray(saved.optionUuids) ? saved.optionUuids : null;
      const selected = new Set((savedOptions ?? []).filter(uuid => allowed.has(uuid)));
      // A previously explicit choice that no longer resolves must fail closed.
      // Silently expanding it to every new option could sell variants the GM
      // deliberately excluded before a compendium update.
      if (savedOptions && savedOptions.length && !selected.size) continue;
      row.options = savedOptions ? row.allOptions.filter(option => selected.has(option.uuid)) : [...row.allOptions];
      if (["add", "fixed", "multiply", "upgrade", "source"].includes(saved.priceMode)) row.priceMode = saved.priceMode;
      row.surchargeGp = Math.max(0, Number(saved.surchargeGp ?? row.surchargeGp ?? 0));
      row.fixedPriceGp = Math.max(0, Number(saved.fixedPriceGp ?? row.fixedPriceGp ?? 0));
      row.multiplier = Math.max(0, Number(saved.multiplier ?? row.multiplier ?? 1));
      row.floorGp = Math.max(0, Number(saved.floorGp ?? row.floorGp ?? 0));
      row.priceFormula = priceFormula(row);
      restored.push(row);
      seen.add(`choice:${saved.id}`);
      continue;
    }

    if (saved?.kind !== "item" || !saved.uuid || seen.has(`item:${saved.uuid}`)) continue;
    const candidate = (saved.manualAdded ? allCandidates : candidates).get(saved.uuid);
    if (!candidate) continue;

    // v5 migration: rows that used to be ordinary items but now require an
    // explicit permanent variant must never be restored in their unresolved
    // form. Replace the legacy row with its resolved choice family when that
    // family is part of the rebuilt catalog.
    if (resolutionChoiceValues(candidate.resolutionKind).length) {
      const replacementId = `choice-resolution-${candidate.id}`;
      const replacement = choices.get(replacementId);
      if (replacement && !seen.has(`choice:${replacementId}`)) {
        const row = foundry.utils.deepClone(replacement);
        row.rowId = foundry.utils.randomID(10);
        restored.push(row);
        seen.add(`choice:${replacementId}`);
      }
      continue;
    }

    const fallbackGroup = candidate.isMagic
      ? "magic"
      : isMundaneWeapon(candidate)
        ? "weapons"
        : isMundaneArmor(candidate)
          ? "armor"
          : "mundane";
    const groupId = CATALOG_GROUPS[saved.groupId] ? saved.groupId : fallbackGroup;
    const row = normalRow(candidate, groupId);
    const step = Math.max(1, Number(row.priceQuantity ?? 1) || 1);
    const requested = clamp(Number(saved.quantity ?? row.quantity), step, 999);
    row.quantity = Math.max(step, Math.round(requested / step) * step);
    row.priceGp = Math.max(0, Number(saved.priceGp ?? row.priceGp));
    row.priceCustomized = Boolean(saved.priceCustomized);
    row.manualAdded = Boolean(saved.manualAdded);
    row.resolutionSeed = saved.resolutionSeed || row.resolutionSeed;
    restored.push(row);
    seen.add(`item:${saved.uuid}`);
  }

  return restored;
}

function catalogRowKey(row) {
  return row?.isChoice ? `choice:${row.id}` : `item:${row.uuid}`;
}

function mergeCatalogRebuild(catalog, state, currentStock, removedKeys = new Set()) {
  const fresh = buildCatalogStock(catalog, state);
  const current = new Map(currentStock.map(row => [catalogRowKey(row), row]));
  const merged = [];

  for (const row of fresh) {
    const key = catalogRowKey(row);
    if (removedKeys.has(key)) continue;
    const prior = current.get(key);
    if (!prior) {
      merged.push(row);
      continue;
    }

    if (row.isChoice && prior.isChoice) {
      const allowed = new Set(row.allOptions.map(option => option.uuid));
      const priorSelected = new Set((prior.options ?? []).map(option => option.uuid).filter(uuid => allowed.has(uuid)));
      if ((prior.options ?? []).length && !priorSelected.size) continue;
      row.options = priorSelected.size
        ? row.allOptions.filter(option => priorSelected.has(option.uuid))
        : [...row.allOptions];
      row.priceMode = prior.priceMode ?? row.priceMode;
      row.surchargeGp = Math.max(0, Number(prior.surchargeGp ?? row.surchargeGp ?? 0));
      row.fixedPriceGp = Math.max(0, Number(prior.fixedPriceGp ?? row.fixedPriceGp ?? 0));
      row.multiplier = Math.max(0, Number(prior.multiplier ?? row.multiplier ?? 1));
      row.floorGp = Math.max(0, Number(prior.floorGp ?? row.floorGp ?? 0));
      row.priceFormula = priceFormula(row);
      merged.push(row);
      continue;
    }

    if (!row.isChoice && !prior.isChoice) {
      const step = Math.max(1, Number(row.priceQuantity ?? 1) || 1);
      const requested = clamp(Number(prior.quantity ?? row.quantity), step, 999);
      row.quantity = Math.max(step, Math.round(requested / step) * step);
      if (prior.priceCustomized) {
        row.priceGp = Math.max(0, Number(prior.priceGp ?? row.priceGp));
        row.priceCustomized = true;
      }
      row.resolutionSeed = prior.resolutionSeed || row.resolutionSeed;
      merged.push(row);
    }
  }

  const allSourceState = { ...state, selectedPacks: catalog.packs.map(pack => pack.id) };
  const available = new Map(allCatalogCandidates(catalog, allSourceState).map(item => [item.uuid, item]));
  for (const prior of currentStock.filter(row => !row.isChoice && row.manualAdded)) {
    const key = catalogRowKey(prior);
    if (removedKeys.has(key) || merged.some(row => catalogRowKey(row) === key)) continue;
    const candidate = available.get(prior.uuid);
    if (!candidate) continue;
    const row = normalRow(candidate, prior.groupId ?? (candidate.isMagic ? "magic" : "mundane"));
    row.manualAdded = true;
    row.priceGp = Math.max(0, Number(prior.priceGp ?? row.priceGp));
    row.priceCustomized = Boolean(prior.priceCustomized);
    const step = Math.max(1, Number(row.priceQuantity ?? 1) || 1);
    const requested = clamp(Number(prior.quantity ?? row.quantity), step, 999);
    row.quantity = Math.max(step, Math.round(requested / step) * step);
    merged.push(row);
  }

  return sortCatalogRows(merged);
}


export class CatalogShopApplication extends Application {
  constructor(token, catalog, options = {}) {
    super(options);
    this.token = token;
    this.catalog = catalog;
    const existing = existingCatalogState(token, catalog);
    this.state = existing.state;
    this.stock = existing.savedStock === null
      ? buildCatalogStock(catalog, this.state)
      : restoreCatalogStock(catalog, this.state, existing.savedStock);
    this.busy = false;
    this.dirty = false;
    // A fresh Catalog Shop has no generated preview yet. Keep this separate
    // from stock.length because a GM may intentionally build a manual-only
    // merchant with Add Item and no catalog groups at all.
    this.catalogPreviewBuilt = existing.savedStock !== null;
    this.structureDirty = false;
    const restoredKeys = new Set(this.stock.map(catalogRowKey));
    this.removedKeys = existing.savedStock === null
      ? new Set()
      : new Set(buildCatalogStock(catalog, this.state)
        .map(catalogRowKey)
        .filter(key => !restoredKeys.has(key)));
  }

  static get defaultOptions() {
    return foundry.utils.mergeObject(super.defaultOptions, {
      id: "easy-shops-catalog-builder",
      title: "EasyShops — Catalog Shop",
      template: CATALOG_TEMPLATE,
      classes: ["easy-shops-window", "easy-shops-catalog-window"],
      width: Math.min(1180, window.innerWidth - 50),
      height: Math.min(850, window.innerHeight - 70),
      resizable: true,
      minimizable: true,
      popOut: true
    });
  }

  rebuild() {
    this.stock = mergeCatalogRebuild(this.catalog, this.state, this.stock, this.removedKeys);
    this.catalogPreviewBuilt = true;
    this.structureDirty = false;
    this.dirty = false;
  }

  getData() {
    const selectedSet = new Set(this.state.selectedPacks);
    const choiceCount = this.stock.filter(item => item.isChoice).length;
    const optionCount = this.stock.reduce((sum, item) => sum + (item.isChoice ? item.options.length : 1), 0);
    const hasGroups = this.state.groups.length > 0;
    const buildRequired = Boolean(this.structureDirty);
    const buildLabel = buildRequired
      ? (this.catalogPreviewBuilt ? "Rebuild Required" : "Build Catalog")
      : (this.catalogPreviewBuilt ? "Rebuild Catalog" : "Build Catalog");
    const buildDisabled = !hasGroups && !this.catalogPreviewBuilt;

    const recommendedSet = new Set(recommendedPackIds(this.catalog));
    return {
      tokenName: this.token.name,
      tokenImg: this.token.document?.texture?.src ?? this.token.actor?.img ?? "icons/svg/mystery-man.svg",
      state: this.state,
      groups: Object.values(CATALOG_GROUPS).map(group => ({ ...group, selected: this.state.groups.includes(group.id) })),
      packs: this.catalog.packs.map(pack => ({
        id: pack.id,
        label: pack.label,
        packageName: pack.packageName,
        packageType: pack.packageType,
        compatibleCount: pack.compatibleCount,
        spellCount: pack.spellCount,
        officialDefault: recommendedSet.has(pack.id),
        selected: selectedSet.has(pack.id)
      })),
      stock: this.stock.map(item => {
        const quantityStep = Math.max(1, Number(item.priceQuantity ?? 1) || 1);
        return {
          ...item,
          displayPrice: item.isChoice ? priceFormula(item) : formatGp(item.priceGp),
          priceInputValue: item.isChoice
            ? (item.priceMode === "add" ? item.surchargeGp : item.priceMode === "fixed" ? item.fixedPriceGp : item.priceGp)
            : item.priceGp,
          rarityClass: `es-rarity-${item.rarity || "mundane"}`,
          optionCount: item.isChoice ? item.options.length : 0,
          groupLabel: CATEGORY_LABELS[item.groupId] ?? item.groupId,
          quantityDisplay: item.isChoice ? "∞" : item.quantity,
          quantityStep,
          quantityMin: quantityStep,
          sourceLabel: item.isChoice
            ? `${item.options.length} selectable options`
            : item.isVirtualEnchantment
              ? `${item.packLabel} · materialized +${item.enchantmentBonus}`
              : `${item.packLabel ?? "Source"}${item.sourceRules ? ` · ${item.sourceRules}` : ""}`
        };
      }),
      stockCount: this.stock.length,
      optionCount,
      choiceCount,
      selectedPackCount: selectedSet.size,
      selectedGroupCount: this.state.groups.length,
      customerPricePercent: Math.round(this.state.customerPrice * 100),
      buybackPricePercent: Math.round(this.state.buybackPrice * 100),
      busy: this.busy,
      dirty: this.dirty,
      structureDirty: this.structureDirty,
      catalogPreviewBuilt: this.catalogPreviewBuilt,
      buildRequired,
      buildLabel,
      buildDisabled,
      canApply: !this.structureDirty && this.stock.length > 0,
      isExistingMerchant: Boolean(game.itempiles?.API?.isItemPileMerchant?.(this.token.document ?? this.token))
    };
  }

  captureViewState() {
    const root = this.element?.[0] ?? this.element;
    if (!root?.querySelector) return;
    this._view = {
      sidebar: root.querySelector(".es-sidebar")?.scrollTop ?? 0,
      stock: root.querySelector(".es-stock-body")?.scrollTop ?? 0,
      sourcesOpen: Boolean(root.querySelector(".es-sources-panel details")?.open),
      search: root.querySelector("[data-catalog-search]")?.value ?? ""
    };
  }

  renderStable() {
    this.captureViewState();
    return this.render(false);
  }

  async _render(force = false, options = {}) {
    await super._render(force, options);
    const view = this._view;
    this._view = null;
    if (!view) return;
    requestAnimationFrame(() => {
      const root = this.element?.[0] ?? this.element;
      if (!root) return;
      const sidebar = root.querySelector(".es-sidebar");
      const stock = root.querySelector(".es-stock-body");
      const details = root.querySelector(".es-sources-panel details");
      const search = root.querySelector("[data-catalog-search]");
      if (sidebar) sidebar.scrollTop = view.sidebar;
      if (stock) stock.scrollTop = view.stock;
      if (details) details.open = view.sourcesOpen;
      if (search) {
        search.value = view.search;
        filterRows(root, view.search);
      }
    });
  }

  readFormState(root) {
    const form = root?.matches?.("form") ? root : root?.querySelector?.("form");
    if (!form) return;
    const data = new FormData(form);
    this.state.shopName = String(data.get("shopName") ?? this.state.shopName).trim() || catalogName(this.token);
    this.state.customerPrice = clamp(Number(data.get("customerPrice") ?? 100) / 100, 0, 5);
    this.state.buybackPrice = clamp(Number(data.get("buybackPrice") ?? 50) / 100, 0, 5);
    this.state.tokenShopName = data.get("tokenShopName") === "on";
    this.state.selectedPacks = [...form.querySelectorAll("input[name='sourcePacks']:checked")].map(input => input.value);
  }

  async openStockItem(rowId) {
    const entry = this.stock.find(item => item.rowId === rowId);
    if (!entry || entry.isChoice) return;
    try {
      const data = await sourceDataForStockEntry(entry);
      if (!data) throw new Error("The source item could not be loaded.");
      delete data._id;
      data.name = entry.name || data.name;
      foundry.utils.setProperty(data, "system.price", { value: entry.priceGp, denomination: "gp" });
      foundry.utils.setProperty(data, "system.quantity", entry.quantity);
      const preview = await CONFIG.Item.documentClass.create(data, { temporary: true, renderSheet: false });
      preview?.sheet?.render(true);
    } catch (error) {
      console.error(`${MODULE_ID} | Catalog preview failed`, error);
      ui.notifications.error(error.message ?? "Could not preview this item.");
    }
  }

  async configureChoice(rowId) {
    const row = this.stock.find(item => item.rowId === rowId && item.isChoice);
    if (!row) return;
    const chosen = await chooseOptionsDialog(row);
    if (!chosen) return;
    row.options = (row.allOptions ?? row.options).filter(option => chosen.has(option.uuid));
    row.priceFormula = priceFormula(row);
    this.dirty = true;
    this.renderStable();
  }

  async addManualItem() {
    const current = new Set(this.stock.filter(item => !item.isChoice).map(item => item.uuid));
    const byUuid = new Map();
    for (const item of allCatalogCandidates(this.catalog, this.state)) {
      if (!current.has(item.uuid)) byUuid.set(item.uuid, item);
    }
    const selected = await chooseOneItemDialog([...byUuid.values()].sort((a, b) => a.name.localeCompare(b.name)));
    if (!selected) return;
    const groupId = selected.isMagic
      ? "magic"
      : isMundaneWeapon(selected)
        ? "weapons"
        : isMundaneArmor(selected)
          ? "armor"
          : "mundane";
    const row = normalRow(selected, groupId);
    row.manualAdded = true;
    this.removedKeys.delete(catalogRowKey(row));
    this.stock.push(row);
    this.dirty = true;
    this.renderStable();
  }

  activateListeners(html) {
    super.activateListeners(html);
    const root = html[0];

    html.find("[data-catalog-group]").on("click", event => {
      this.readFormState(root);
      const id = event.currentTarget.dataset.catalogGroup;
      if (!CATALOG_GROUPS[id]) return;
      const set = new Set(this.state.groups);
      if (set.has(id)) set.delete(id);
      else set.add(id);
      this.state.groups = [...set];
      this.structureDirty = true;
      this.dirty = true;
      this.renderStable();
    });

    html.find(".es-sidebar input").on("change", event => {
      this.readFormState(root);
      if (event.currentTarget?.name === "sourcePacks" && this.state.groups.length) this.structureDirty = true;
      this.dirty = true;
    });

    html.find("[data-action='select-all-packs']").on("click", () => {
      this.state.selectedPacks = this.catalog.packs.map(pack => pack.id);
      if (this.state.groups.length) this.structureDirty = true;
      this.dirty = true;
      this.renderStable();
    });

    html.find("[data-action='clear-packs']").on("click", () => {
      this.state.selectedPacks = [];
      if (this.state.groups.length) this.structureDirty = true;
      this.dirty = true;
      this.renderStable();
    });

    html.find("[data-action='rebuild-catalog']").on("click", () => {
      this.readFormState(root);
      if (this.state.groups.length && !this.state.selectedPacks.length) {
        return ui.notifications.warn("Select at least one source compendium for the enabled catalog groups.");
      }
      // With zero groups, Rebuild is useful on an existing preview to remove
      // auto-generated rows while preserving manually added entries.
      this.rebuild();
      this.renderStable();
    });

    html.find("[data-catalog-search]").on("input", event => filterRows(root, event.currentTarget.value));
    html.find("[data-action='open-item']").on("click", event => this.openStockItem(event.currentTarget.dataset.rowId));
    html.find("[data-action='configure-choice']").on("click", event => this.configureChoice(event.currentTarget.dataset.rowId));
    html.find("[data-action='add-item']").on("click", () => this.addManualItem());
    html.find("[data-action='remove-item']").on("click", event => {
      const row = this.stock.find(item => item.rowId === event.currentTarget.dataset.rowId);
      if (row) this.removedKeys.add(catalogRowKey(row));
      this.stock = this.stock.filter(item => item.rowId !== event.currentTarget.dataset.rowId);
      this.dirty = true;
      this.renderStable();
    });

    html.find("[data-price]").on("change", event => {
      const item = this.stock.find(entry => entry.rowId === event.currentTarget.dataset.price);
      if (!item) return;
      const value = Math.max(0, Number(event.currentTarget.value) || 0);
      if (item.isChoice) {
        if (item.priceMode === "add") item.surchargeGp = value;
        else {
          item.priceMode = "fixed";
          item.fixedPriceGp = value;
        }
        item.priceFormula = priceFormula(item);
      } else {
        item.priceGp = Math.round(value * 100) / 100;
        item.priceCustomized = true;
      }
      this.dirty = true;
      this.renderStable();
    });

    html.find("[data-quantity]").on("change", event => {
      const item = this.stock.find(entry => entry.rowId === event.currentTarget.dataset.quantity);
      if (!item || item.isChoice) return;
      const step = Math.max(1, Number(item.priceQuantity ?? 1) || 1);
      const requested = clamp(Number(event.currentTarget.value) || step, step, 999);
      item.quantity = Math.max(step, Math.round(requested / step) * step);
      event.currentTarget.value = item.quantity;
      this.dirty = true;
    });

    html.find("[data-action='apply']").on("click", async event => {
      if (this.busy) return;
      this.readFormState(root);
      if (this.structureDirty) return ui.notifications.warn("Catalog structure changed. Build or rebuild the preview before creating or refreshing the merchant.");
      if (!this.stock.length) return ui.notifications.warn("Add at least one item manually or build a catalog group first.");

      this.busy = true;
      event.currentTarget.disabled = true;
      try {
        await applyCatalogMerchant(this.token, this.state, this.stock);
        this.dirty = false;
      } catch (error) {
        console.error(`${MODULE_ID} | Could not create catalog merchant`, error);
        ui.notifications.error(error.message ?? "EasyShops could not create the catalog merchant.");
      } finally {
        this.busy = false;
        event.currentTarget.disabled = false;
      }
    });
  }
}

function filterRows(root, value) {
  const query = normalizeText(value);
  for (const row of root.querySelectorAll("[data-stock-row]")) {
    row.hidden = Boolean(query) && !normalizeText(row.dataset.search).includes(query);
  }
}

function dialogPromise({ title, content, render, nativeCancel = true }) {
  return new Promise(resolve => {
    let settled = false;
    let dialog = null;
    const done = value => {
      if (!settled) {
        settled = true;
        resolve(value);
      }
    };
    dialog = new Dialog({
      title,
      content,
      buttons: nativeCancel ? {
        cancel: { icon: '<i class="fa-solid fa-xmark"></i>', label: "Cancel", callback: () => done(null) }
      } : {},
      default: nativeCancel ? "cancel" : null,
      render: html => render?.(html, done, dialog),
      close: () => done(null)
    });
    dialog.render(true);
  });
}

async function chooseOptionsDialog(row) {
  const selected = new Set(row.options.map(option => option.uuid));
  const available = row.allOptions ?? row.options;
  const content = `<div class="es-choice-config">
    <input type="search" class="es-choice-search" placeholder="Search ${escapeHtml(row.name)} options…">
    <div class="es-choice-option-list">
      ${available.map(option => `<label class="es-choice-option" data-search="${escapeHtml(normalizeText(option.name))}">
        <input type="checkbox" value="${escapeHtml(option.uuid)}" ${selected.has(option.uuid) ? "checked" : ""}>
        <img src="${escapeHtml(option.img)}">
        <span><strong>${escapeHtml(option.name)}</strong><small>${escapeHtml(formatGp(resolveCatalogOptionPrice(row, option)))}</small></span>
      </label>`).join("")}
    </div>
    <div class="es-choice-config-footer">
      <span data-choice-count>${row.options.length} selected</span>
      <button type="button" class="es-choice-save"><i class="fa-solid fa-check"></i> Save choices</button>
    </div>
  </div>`;

  return dialogPromise({
    title: `Configure ${row.name}`,
    content,
    render: (html, done) => {
      const root = html[0];
      const inputs = [...root.querySelectorAll("input[type='checkbox']")];
      const sync = () => {
        const count = inputs.filter(input => input.checked).length;
        root.querySelector("[data-choice-count]").textContent = `${count} selected`;
      };
      root.querySelector(".es-choice-search").addEventListener("input", event => {
        const query = normalizeText(event.currentTarget.value);
        for (const option of root.querySelectorAll(".es-choice-option")) {
          option.hidden = Boolean(query) && !option.dataset.search.includes(query);
        }
      });
      for (const input of inputs) input.addEventListener("change", sync);
      root.querySelector(".es-choice-save").addEventListener("click", () => {
        const result = new Set(inputs.filter(input => input.checked).map(input => input.value));
        if (!result.size) return ui.notifications.warn("Keep at least one choice enabled.");
        done(result);
        html.closest(".app").find(".window-close").trigger("click");
      });
    }
  });
}

async function chooseOneItemDialog(items) {
  if (!items.length) {
    ui.notifications.warn("No additional items are available from the selected sources.");
    return null;
  }

  const content = `<div class="es-choice-config">
    <input type="search" class="es-choice-search" placeholder="Search available items…">
    <div class="es-choice-option-list">
      ${items.map((option, index) => `<button type="button" class="es-add-option" data-index="${index}" data-search="${escapeHtml(normalizeText(`${option.name} ${option.categoryLabel}`))}">
        <img src="${escapeHtml(option.img)}">
        <span><strong>${escapeHtml(option.name)}</strong><small>${escapeHtml(option.categoryLabel)} · ${escapeHtml(formatGp(option.priceGp))}</small></span>
      </button>`).join("")}
    </div>
  </div>`;

  return dialogPromise({
    title: "Add Catalog Item",
    content,
    render: (html, done) => {
      const root = html[0];
      root.querySelector(".es-choice-search").addEventListener("input", event => {
        const query = normalizeText(event.currentTarget.value);
        for (const option of root.querySelectorAll(".es-add-option")) {
          option.hidden = Boolean(query) && !option.dataset.search.includes(query);
        }
      });
      for (const button of root.querySelectorAll(".es-add-option")) {
        button.addEventListener("click", () => {
          done(items[Number(button.dataset.index)]);
          html.closest(".app").find(".window-close").trigger("click");
        });
      }
    }
  });
}

function itemCategoryForMerchant(row) {
  if (row.choiceType === "scroll" || row.category === "scroll") return CATEGORY_LABELS.scrolls;
  if (row.groupId !== "magic") return CATEGORY_LABELS[row.groupId] ?? CATEGORY_LABELS.mundane;
  if (["weaponMelee", "weaponRanged", "ammunition"].includes(row.category) || row.choiceType === "weapon" || row.choiceType === "ammunition") return "Magic Weapons & Ammunition";
  if (["armor", "shield"].includes(row.category) || row.choiceType === "armor" || row.choiceType === "shield") return "Magic Armor & Shields";
  if (["potion", "healing", "poison"].includes(row.category) || row.choiceType === "abstract") return "Magic Potions & Consumables";
  if (["ring", "jewelry"].includes(row.category)) return "Magic Rings & Jewelry";
  if (["wand", "rod", "staff"].includes(row.category)) return "Wands, Rods & Staves";
  return "Wondrous & Other Magic Items";
}

function compressChoiceOptions(options) {
  if (!options.length) return { common: {}, options: [] };
  const keys = new Set(options.flatMap(option => Object.keys(option)));
  const common = {};
  for (const key of keys) {
    if (["uuid", "name", "img"].includes(key)) continue;
    const values = options.map(option => option[key]);
    const first = JSON.stringify(values[0]);
    if (values.every(value => JSON.stringify(value) === first)) common[key] = values[0];
  }
  return {
    common,
    options: options.map(option => Object.fromEntries(
      Object.entries(option).filter(([key]) => !(key in common))
    ))
  };
}

function inflateChoiceOptions(choice) {
  const common = choice?.commonOption ?? {};
  return (choice?.options ?? []).map(option => ({ ...common, ...option }));
}

function catalogOfferData(row) {
  const choiceRow = row.isChoice
    ? row
    : {
        ...row,
        id: `offer-${row.uuid}`,
        choiceType: "item",
        priceMode: "fixed",
        fixedPriceGp: Number(row.priceGp ?? 0),
        surchargeGp: 0,
        multiplier: 1,
        floorGp: 0,
        options: [row]
      };
  const compact = choiceRow.options.map(option => compactChoiceOption(option, choiceRow));
  const compressed = compressChoiceOptions(compact);
  return {
    version: 5,
    id: choiceRow.id,
    name: row.name,
    isChoice: Boolean(row.isChoice),
    infiniteStock: Boolean(row.isChoice),
    stockStep: Math.max(1, Number(row.priceQuantity ?? 1) || 1),
    choiceType: choiceRow.choiceType,
    enchantmentBonus: choiceRow.enchantmentBonus ?? null,
    spellLevel: choiceRow.spellLevel ?? null,
    priceMode: choiceRow.priceMode,
    surchargeGp: Number(choiceRow.surchargeGp ?? 0),
    fixedPriceGp: Number(choiceRow.fixedPriceGp ?? 0),
    multiplier: Number(choiceRow.multiplier ?? 1),
    floorGp: Number(choiceRow.floorGp ?? 0),
    priceFormula: row.isChoice ? priceFormula(choiceRow) : formatGp(row.priceGp),
    commonOption: compressed.common,
    options: compressed.options
  };
}

function choiceInstruction(row, offer) {
  const count = Math.max(0, Number(row.options?.length ?? 0));
  const noun = ({
    weapon: "base weapon",
    armor: "base armor",
    shield: "shield",
    ammunition: "ammunition type",
    scroll: "spell",
    external: "base item or variant",
    abstract: "variant",
    resolution: "resolved variant"
  })[row.choiceType] ?? "option";
  return `<section class="es-catalog-choice-note"><p><strong>Purchase choice.</strong> Choose the ${noun} when purchasing. ${count} ${count === 1 ? "option is" : "options are"} available.</p><p><strong>Price:</strong> ${escapeHtml(offer.priceFormula)}</p></section>`;
}

function catalogItemDescription(row, offer) {
  const source = publicDescriptionHtml(row.descriptionHtml);
  if (row.isChoice) {
    const intro = source || `<p><strong>${escapeHtml(row.name)}</strong></p>`;
    return `${intro}${choiceInstruction(row, offer)}`;
  }
  return source || `<p><strong>${escapeHtml(row.name)}</strong></p>`;
}

function lightweightCatalogItem(row) {
  if (!row.isChoice && row.rarity === "artifact" && (!row.priceCustomized || Number(row.priceGp) <= 0)) {
    throw new Error(`Set an explicit non-zero price for Artifact item ${row.name} before creating the merchant.`);
  }

  const offer = catalogOfferData(row);
  const choicePrices = row.isChoice
    ? (row.options ?? []).map(option => resolveCatalogOptionPrice(row, option)).filter(value => Number.isFinite(value) && value >= 0)
    : [];
  const displayPrice = row.isChoice
    ? (choicePrices.length ? Math.min(...choicePrices) : Math.max(0, Number(row.fixedPriceGp ?? row.surchargeGp ?? 0)))
    : row.priceGp;
  const quantity = row.isChoice ? 1 : Math.max(0, Number(row.quantity ?? 1) || 0);
  const description = catalogItemDescription(row, offer);

  const item = {
    name: row.name,
    type: "loot",
    img: row.img,
    system: {
      quantity,
      rarity: row.rarity ?? "",
      price: { value: Math.max(0, Number(displayPrice) || 0), denomination: "gp" },
      description: { value: description }
    },
    flags: {
      [MODULE_ID]: {
        generated: true,
        catalogGenerated: true,
        catalogOffer: offer,
        ...(row.isChoice ? { catalogChoice: offer } : {})
      },
      "item-piles": {
        item: {
          // Catalog offers are real sale entries. Native Item Piles trades are
          // still guarded by item-piles-preTradeItems and routed through the
          // EasyShops GM-side transaction, so there is no need to mark every
          // row as administratively Not For Sale.
          notForSale: false,
          infiniteQuantity: Boolean(row.isChoice),
          keepZeroQuantity: Boolean(row.isChoice),
          customCategory: itemCategoryForMerchant(row)
        }
      }
    }
  };
  const quantityForPricePath = game.itempiles?.API?.QUANTITY_FOR_PRICE_ATTRIBUTE
    ?? "flags.item-piles.system.quantityForPrice";
  foundry.utils.setProperty(item, quantityForPricePath, Math.max(1, Number(row.priceQuantity ?? 1) || 1));
  return { item, quantity: Math.max(1, quantity || 1) };
}

export async function preparedCatalogItems(stock) {
  // Catalog rows are intentionally lightweight. Resolving hundreds of complete
  // dnd5e documents here caused effects, activities, riders and embedded contents
  // to be created on the merchant even though most items are never purchased.
  return stock.map(lightweightCatalogItem);
}

export async function applyCatalogMerchant(token, state, stock) {
  const api = itemPileApi();
  const actor = token.actor;
  const tokenDocument = token.document ?? token;
  if (!actor) throw new Error("The selected token has no actor.");
  if (!stock?.length) throw new Error("Add at least one item or build a catalog group before creating the merchant.");

  const prepared = await preparedCatalogItems(stock);
  const existingGenerated = generatedItemsOnActor(actor);
  const existingStaged = actor.items.filter(item => Boolean(item.getFlag(MODULE_ID, "catalogStaged")));
  const existingGeneratedIds = new Set(existingGenerated.map(item => item.id));
  const snapshot = snapshotGeneratedItems(existingGenerated);
  const boundary = await captureMerchantBoundary(token);
  const pileSettings = {
    enabled: true,
    type: "merchant",
    merchantImage: tokenDocument.texture?.src ?? actor.img ?? "",
    description: `${state.shopName} — full catalog merchant created by EasyShops.`,
    infiniteQuantity: false,
    infiniteCurrencies: true,
    purchaseOnly: false,
    hideNewItems: false,
    hideItemsWithZeroCost: false,
    keepZeroQuantity: false,
    onlyAcceptBasePrice: true,
    displayQuantity: "yes",
    buyPriceModifier: clamp(state.customerPrice, 0, 5),
    sellPriceModifier: clamp(state.buybackPrice, 0, 5),
    logMerchantActivity: false
  };

  const saved = {
    version: CATALOG_STATE_VERSION,
    shopName: state.shopName,
    groups: [...state.groups],
    customerPrice: state.customerPrice,
    buybackPrice: state.buybackPrice,
    tokenShopName: state.tokenShopName,
    selectedPacks: [...state.selectedPacks],
    generatedAt: new Date().toISOString(),
    stock: serializeCatalogStock(stock)
  };

  let mutationStarted = false;
  try {
    await beginStockWeightTransition(actor, {
      currentItems: [...existingGenerated, ...existingStaged],
      nextPrepared: prepared
    });
    mutationStarted = true;

    // Bulk inventory mutation must happen while Item Piles is disabled. Creating
    // hundreds of documents on an active merchant makes Item Piles reevaluate the
    // merchant after every create hook; performance diagnostics showed this is prohibitively expensive
    // queue at ~85 seconds for a full SRD catalog.
    if (boundary.wasMerchant) {
      await api.updateItemPile(tokenDocument, { enabled: false });
    } else {
      await markExistingItemsNotForSale(actor, existingGeneratedIds);
    }

    const replaceIds = [...new Set([...existingGenerated, ...existingStaged].map(item => item.id))];
    if (replaceIds.length) await api.removeItems(actor, replaceIds);
    await api.addItems(actor, prepared);

    // Persist EasyShops metadata while the target is still not an active Item
    // Piles merchant. Actor flag writes on an active merchant trigger Item Piles
    // change evaluation and are needlessly expensive for a full catalog.
    await setMerchantIdentity(token, "catalog", state);

    // EasyQOL intentionally uses flags.easy-shops.shop as a VISUAL origin
    // marker (SHOP vs OPEN). Catalog shops keep their full configuration in
    // catalogShop, but must expose the same origin marker as curated shops.
    // merchantMode remains authoritative for deciding which EasyShops builder
    // owns this merchant, so this compatibility marker cannot resurrect the
    // curated workflow.
    const visualShopMarker = {
      version: CATALOG_STATE_VERSION,
      mode: "catalog",
      visualRole: "shop"
    };
    await actor.setFlag(MODULE_ID, "shop", visualShopMarker);
    await tokenDocument.setFlag(MODULE_ID, "shop", visualShopMarker);
    await actor.setFlag(MODULE_ID, "catalogShop", saved);
    await tokenDocument.setFlag(MODULE_ID, "catalogShop", saved);

    if (boundary.wasMerchant) await api.updateItemPile(tokenDocument, pileSettings);
    else await api.turnTokensIntoItemPiles(tokenDocument, { pileSettings });
    await finishStockWeightTransition(actor);
  } catch (error) {
    if (mutationStarted) {
      try {
        const current = generatedItemsOnActor(actor);
        if (current.length) await api.removeItems(actor, current.map(item => item.id));
        if (snapshot.length) await api.addItems(actor, snapshot);
        await restoreMerchantBoundary(token, boundary);
      } catch (rollbackError) {
        console.error(`${MODULE_ID} | Catalog rollback failed`, rollbackError);
      } finally {
        try { await abortStockWeightTransition(actor); }
        catch (weightError) { console.warn(`${MODULE_ID} | Could not restore catalog stock-weight exemption after rollback.`, weightError); }
      }
    }
    throw error;
  }

  try {
    await saveSourcePacks(state.selectedPacks);
  } catch (error) {
    console.warn(`${MODULE_ID} | Catalog created, but EasyShops could not save the latest source defaults.`, error);
  }

  ui.notifications.info(`${state.shopName} is ready with ${stock.length} catalog entries.`);
  Promise.resolve(api.renderItemPileInterface(tokenDocument, { useDefaultCharacter: true }))
    .catch(error => console.warn(`${MODULE_ID} | Catalog created, but the Item Piles interface could not be opened.`, error));
}

async function chooseBuyer(seller) {
  const remembered = interfaceBuyers.get(seller.uuid ?? seller.id);
  if (remembered) {
    const actor = game.actors.get(remembered);
    if (actor && actor.id !== seller.id && (game.user.isGM || actor.testUserPermission(game.user, "OWNER"))) return actor;
  }

  const controlled = [...(canvas?.tokens?.controlled ?? [])]
    .map(token => token.actor)
    .filter(actor => actor && actor.id !== seller.id && actor.testUserPermission(game.user, "OWNER"));
  if (controlled.length === 1) return controlled[0];
  if (!game.user.isGM && game.user.character && game.user.character.id !== seller.id) return game.user.character;
  if (game.user.character
    && game.user.character.id !== seller.id
    && game.user.character.testUserPermission(game.user, "OWNER")) return game.user.character;

  const actors = game.actors.filter(actor => actor.type === "character"
    && actor.id !== seller.id
    && (game.user.isGM || actor.testUserPermission(game.user, "OWNER")));
  if (actors.length === 1) return actors[0];
  if (!actors.length) return null;

  const content = `<div class="es-buyer-choice"><p>Who is buying?</p><select>${actors.map(actor => `<option value="${actor.id}">${escapeHtml(actor.name)}</option>`).join("")}</select></div>`;
  return new Promise(resolve => {
    new Dialog({
      title: "Choose Buyer",
      content,
      buttons: {
        buy: {
          label: "Continue",
          icon: '<i class="fa-solid fa-user-check"></i>',
          callback: html => resolve(game.actors.get(html.find("select").val()))
        },
        cancel: { label: "Cancel", callback: () => resolve(null) }
      },
      default: "buy",
      close: () => resolve(null)
    }).render(true);
  });
}

async function choosePurchaseOption(choice, item) {
  const options = inflateChoiceOptions(choice);
  if (!options.length) return null;
  if (options.length === 1) return options[0];

  const subtitle = option => {
    const subtype = String(option.subtype ?? "").trim();
    const category = String(option.category ?? "").trim();
    const rules = String(option.sourceRules ?? "").trim();
    const labels = {
      light: "Light Armor", medium: "Medium Armor", heavy: "Heavy Armor", shield: "Shield",
      simpleM: "Simple Melee Weapon", simpleR: "Simple Ranged Weapon",
      martialM: "Martial Melee Weapon", martialR: "Martial Ranged Weapon", ammo: "Ammunition"
    };
    const primary = labels[subtype] ?? ({
      weaponMelee: "Melee Weapon", weaponRanged: "Ranged Weapon", armor: "Armor",
      ammunition: "Ammunition", scroll: "Spell Scroll"
    })[category] ?? "";
    return [primary, rules === "2024" ? "2024" : (rules === "2014" ? "2014" : "")].filter(Boolean).join(" · ");
  };

  const content = `<div class="es-purchase-choice">
    <div class="es-purchase-head">
      <div class="es-purchase-title-row">
        <div><strong>${escapeHtml(choice.name)}</strong><small>${options.length} available choices · select one to inspect it</small></div>
        <span class="es-purchase-formula" aria-label="Pricing"><i class="fa-solid fa-tags"></i> ${escapeHtml(choice.priceFormula ?? priceFormula(choice))}</span>
      </div>
      <label class="es-purchase-search"><i class="fa-solid fa-magnifying-glass"></i><input type="search" placeholder="Search choices…"></label>
    </div>
    <div class="es-purchase-main">
      <div class="es-purchase-options" role="listbox" aria-label="${escapeHtml(choice.name)} choices">
        ${options.map((option, index) => `<button type="button" data-index="${index}" data-search="${escapeHtml(normalizeText(`${option.name} ${subtitle(option)}`))}" aria-selected="false">
          <img src="${escapeHtml(option.img)}" alt="">
          <span class="es-purchase-option-copy"><strong>${escapeHtml(option.name)}</strong><small>${escapeHtml(subtitle(option))}</small></span>
          <b class="es-purchase-option-price">${escapeHtml(formatGp(resolveCatalogOptionPrice(choice, option)))}</b>
        </button>`).join("")}
      </div>
      <aside class="es-purchase-preview" data-preview>
        <div class="es-purchase-preview-empty">
          <i class="fa-solid fa-eye"></i>
          <strong>Select an option</strong>
          <span>Its base item description and magical property will appear here before you continue.</span>
        </div>
      </aside>
    </div>
    <div class="es-purchase-footer">
      <button type="button" class="es-purchase-cancel"><i class="fa-solid fa-xmark"></i> Cancel</button>
      <button type="button" class="es-purchase-continue" disabled><i class="fa-solid fa-arrow-right"></i> Continue</button>
    </div>
  </div>`;

  return dialogPromise({
    title: `Choose ${choice.name}`,
    content,
    nativeCancel: false,
    render: (html, done, dialog) => {
      const root = html[0];
      const app = html.closest(".app")[0];
      const previewRoot = root.querySelector("[data-preview]");
      const continueButton = root.querySelector(".es-purchase-continue");
      const optionButtons = [...root.querySelectorAll(".es-purchase-options button")];
      const previewCache = new Map();
      let selectedOption = null;
      let previewNonce = 0;

      const closeDialog = value => {
        done(value ?? null);
        try { dialog?.close?.(); }
        catch (_) { html.closest(".app").find(".window-close").trigger("click"); }
      };
      const finish = option => {
        if (!option) return;
        closeDialog(option);
      };

      if (app) {
        app.classList.add("es-choice-dialog-window");
        requestAnimationFrame(() => {
          const width = Math.min(920, Math.max(620, Math.floor(window.innerWidth * 0.92)));
          const height = Math.min(700, Math.max(500, Math.floor(window.innerHeight * 0.84)));
          Object.assign(app.style, {
            width: `${width}px`,
            height: `${height}px`,
            left: `${Math.max(8, Math.floor((window.innerWidth - width) / 2))}px`,
            top: `${Math.max(8, Math.floor((window.innerHeight - height) / 2))}px`
          });
        });
      }

      const renderPreview = (option, preview) => {
        const base = preview?.base;
        const property = preview?.property;
        const primary = base ?? property;
        const sections = [];
        if (base?.descriptionHtml) {
          sections.push(`<section><h4>${property ? "Base item" : "Item details"}</h4><div class="es-purchase-preview-description">${base.descriptionHtml}</div></section>`);
        }
        if (property?.descriptionHtml) {
          sections.push(`<section class="is-magic"><h4>Magical property</h4><div class="es-purchase-preview-description">${property.descriptionHtml}</div></section>`);
        }
        previewRoot.innerHTML = `<div class="es-purchase-preview-card">
          <header><img src="${escapeHtml(primary?.img ?? option.img)}" alt=""><div><strong>${escapeHtml(option.name)}</strong><small>${escapeHtml(primary?.typeLabel ?? subtitle(option))}</small><b>${escapeHtml(formatGp(resolveCatalogOptionPrice(choice, option)))}</b></div></header>
          <div class="es-purchase-preview-scroll">${sections.join("") || "<p>No additional description is available for this item.</p>"}</div>
        </div>`;
      };

      const selectOption = async button => {
        const index = Number(button.dataset.index);
        const option = options[index];
        if (!option) return;
        selectedOption = option;
        for (const candidate of optionButtons) {
          const selected = candidate === button;
          candidate.classList.toggle("is-selected", selected);
          candidate.setAttribute("aria-selected", selected ? "true" : "false");
        }
        continueButton.disabled = false;
        continueButton.innerHTML = `<i class="fa-solid fa-arrow-right"></i> Continue with ${escapeHtml(option.name)}`;

        const cached = previewCache.get(option.uuid);
        if (cached) return renderPreview(option, cached);
        const nonce = ++previewNonce;
        previewRoot.innerHTML = `<div class="es-purchase-preview-empty is-loading"><i class="fa-solid fa-spinner fa-spin"></i><strong>Loading item details…</strong><span>Only this selected option is being resolved.</span></div>`;
        try {
          const preview = await requestCatalogGm("preview", {
            sellerUuid: item.parent.uuid,
            offerItemId: item.id,
            optionUuid: option.uuid
          });
          previewCache.set(option.uuid, preview);
          if (nonce === previewNonce && selectedOption?.uuid === option.uuid) renderPreview(option, preview);
        } catch (error) {
          console.warn(`${MODULE_ID} | Could not load catalog option preview`, error);
          if (nonce === previewNonce) {
            previewRoot.innerHTML = `<div class="es-purchase-preview-empty is-error"><i class="fa-solid fa-triangle-exclamation"></i><strong>Preview unavailable</strong><span>${escapeHtml(error.message ?? "The item details could not be loaded.")}</span></div>`;
          }
        }
      };

      root.querySelector("input[type='search']").addEventListener("input", event => {
        const query = normalizeText(event.currentTarget.value);
        for (const button of optionButtons) button.hidden = Boolean(query) && !button.dataset.search.includes(query);
      });
      for (const button of optionButtons) {
        button.addEventListener("click", () => selectOption(button));
      }
      root.querySelector(".es-purchase-cancel").addEventListener("click", () => closeDialog(null));
      continueButton.addEventListener("click", () => finish(selectedOption));
      root.querySelector("input[type='search']")?.focus();
    }
  });
}

function quoteLabel(quote) {
  if (String(quote?.priceString ?? "").trim()) return String(quote.priceString).trim();
  const total = Math.max(0, Number(quote?.totalCost ?? 0));
  return total > 0 ? formatGp(total) : "Free";
}

async function confirmPurchase(option, quote, preview = null) {
  const label = quoteLabel(quote);
  const finalPreview = preview?.final ?? null;
  const propertyDescription = String(preview?.propertyDescriptionHtml ?? "").trim();
  const mainDescription = String(finalPreview?.descriptionHtml ?? "").trim();
  const details = [
    mainDescription ? `<section><h4>Item details</h4><div>${mainDescription}</div></section>` : "",
    propertyDescription ? `<section class="is-magic"><h4>Magical property</h4><div>${propertyDescription}</div></section>` : ""
  ].filter(Boolean).join("");

  return new Promise(resolve => {
    new Dialog({
      title: "Confirm Purchase",
      content: `<div class="es-purchase-confirm-shell">
        <div class="es-purchase-confirm">
          <img src="${escapeHtml(finalPreview?.img ?? option.img)}" alt="">
          <div><strong>${escapeHtml(option.name)}</strong><small>${escapeHtml(finalPreview?.typeLabel ?? "")}</small><span>${escapeHtml(label)}</span><em>Final price calculated by Item Piles.</em></div>
        </div>
        ${details ? `<details class="es-purchase-confirm-details" open><summary>Review item</summary><div class="es-purchase-confirm-scroll">${details}</div></details>` : ""}
      </div>`,
      buttons: {
        buy: {
          label: `Buy for ${label}`,
          icon: '<i class="fa-solid fa-coins"></i>',
          callback: () => resolve(true)
        },
        cancel: { label: "Cancel", callback: () => resolve(false) }
      },
      default: "buy",
      render: html => {
        const app = html.closest(".app")[0];
        if (!app) return;
        app.classList.add("es-confirm-dialog-window");
        requestAnimationFrame(() => {
          const width = Math.min(620, Math.max(460, Math.floor(window.innerWidth * 0.78)));
          const height = Math.min(620, Math.max(360, Math.floor(window.innerHeight * 0.72)));
          Object.assign(app.style, {
            width: `${width}px`,
            maxHeight: `${height}px`,
            left: `${Math.max(8, Math.floor((window.innerWidth - width) / 2))}px`,
            top: `${Math.max(8, Math.floor((window.innerHeight - Math.min(height, app.offsetHeight || height)) / 2))}px`
          });
        });
      },
      close: () => resolve(false)
    }).render(true);
  });
}

export async function purchaseCatalogChoice(item) {
  if (choicePurchaseBusy) return ui.notifications.warn("Finish the current catalog purchase first.");
  const offer = item?.getFlag?.(MODULE_ID, "catalogOffer")
    ?? item?.getFlag?.(MODULE_ID, "catalogChoice");
  if (!offer) return;

  choicePurchaseBusy = true;
  const seller = item.parent;
  let transactionId = null;

  const cleanupPrepared = async () => {
    if (!transactionId) return;
    const id = transactionId;
    transactionId = null;
    try {
      await requestCatalogGm("cleanup", { sellerUuid: seller.uuid, transactionId: id });
    } catch (error) {
      console.warn(`${MODULE_ID} | Could not clean a prepared catalog purchase`, error);
    }
  };

  try {
    const buyer = await chooseBuyer(seller);
    if (!buyer) return ui.notifications.warn("Choose or assign a character before buying from this catalog.");

    const optionCount = inflateChoiceOptions(offer).length;
    const canChooseAgain = optionCount > 1;

    while (true) {
      const option = await choosePurchaseOption(offer, item);
      if (!option) return;

      transactionId = foundry.utils.randomID(16);
      let stagedInfo;
      try {
        stagedInfo = await requestCatalogGm("stage", {
          sellerUuid: seller.uuid,
          buyerUuid: buyer.uuid,
          offerItemId: item.id,
          optionUuid: option.uuid,
          transactionId
        });
      } catch (error) {
        console.error(`${MODULE_ID} | Could not prepare catalog option`, error);
        await cleanupPrepared();
        ui.notifications.error(error.message ?? "The selected catalog option could not be prepared.");
        if (canChooseAgain) continue;
        return;
      }

      const confirmed = await confirmPurchase(option, stagedInfo.quote, stagedInfo.preview);
      if (!confirmed) {
        await cleanupPrepared();
        if (canChooseAgain) continue;
        return;
      }

      try {
        const completed = await requestCatalogGm("purchase", { transactionId });
        transactionId = null;
        ui.notifications.info(`${completed.buyerName ?? buyer.name} purchased ${completed.optionName ?? option.name}.`);
        return;
      } catch (error) {
        console.error(`${MODULE_ID} | Catalog purchase failed`, error);
        await cleanupPrepared();
        ui.notifications.error(error.message ?? "The catalog purchase could not be completed.");
        if (canChooseAgain) continue;
        return;
      }
    }
  } catch (error) {
    console.error(`${MODULE_ID} | Catalog purchase flow failed`, error);
    ui.notifications.error(error.message ?? "The catalog purchase could not be completed.");
  } finally {
    await cleanupPrepared();
    choicePurchaseBusy = false;
  }
}

function containsCatalogOfferTrade(value, depth = 0, seen = new Set()) {
  if (!value || depth > 4) return false;
  if (typeof value !== "object") return false;
  if (seen.has(value)) return false;
  seen.add(value);

  if (typeof value.getFlag === "function" && (value.getFlag(MODULE_ID, "catalogOffer") || value.getFlag(MODULE_ID, "catalogChoice"))) return true;
  if (foundry.utils.getProperty(value, `flags.${MODULE_ID}.catalogOffer`) || foundry.utils.getProperty(value, `flags.${MODULE_ID}.catalogChoice`)) return true;
  if (value.item && containsCatalogOfferTrade(value.item, depth + 1, seen)) return true;
  if (Array.isArray(value)) return value.some(entry => containsCatalogOfferTrade(entry, depth + 1, seen));

  for (const key of ["items", "itemDeltas", "sourceItems", "targetItems", "updates"]) {
    if (value[key] && containsCatalogOfferTrade(value[key], depth + 1, seen)) return true;
  }
  return false;
}

export function registerCatalogChoiceHooks() {
  Hooks.on("item-piles-preTradeItems", (...args) => {
    if (args.some(arg => typeof arg === "string" && isCatalogTradeInteractionId(arg))) return true;
    if (!args.some(arg => containsCatalogOfferTrade(arg))) return true;
    ui.notifications.warn("Use the EasyShops Buy button for catalog offers.");
    return false;
  });

  Hooks.on("item-piles-openInterface", (_app, source, recipient) => {
    const seller = entityActor(source);
    const buyer = entityActor(recipient);
    if (seller && buyer && seller.id !== buyer.id) interfaceBuyers.set(seller.uuid ?? seller.id, buyer.id);
  });

  Hooks.on("item-piles-closeInterface", (_app, source) => {
    const seller = entityActor(source);
    if (seller) interfaceBuyers.delete(seller.uuid ?? seller.id);
  });

  Hooks.on("item-piles-renderMerchantItem", (element, item) => {
    const offer = item?.getFlag?.(MODULE_ID, "catalogOffer")
      ?? item?.getFlag?.(MODULE_ID, "catalogChoice");
    if (!offer || !element?.querySelector) return;

    const installButton = () => {
      const sidebar = element.querySelector(".sidebar-buttons");
      if (!sidebar) return false;
      const nativeBuy = [...sidebar.querySelectorAll("span")].find(span => span.querySelector(".fa-shopping-cart"));
      if (!nativeBuy) return false;

      const optionCount = offer.options?.length ?? 0;
      const actionLabel = optionCount > 1 ? "Choose & Buy" : "Buy";
      const detail = optionCount > 1 ? `${optionCount} choices · ${offer.priceFormula ?? "price varies"}` : (offer.priceFormula ?? "Buy item");

      nativeBuy.classList.remove("item-piles-clickable-link-disabled");
      nativeBuy.classList.add("item-piles-clickable-link", "es-catalog-buy-button");
      nativeBuy.setAttribute("data-tooltip", detail);
      nativeBuy.innerHTML = `<i class="fas fa-shopping-cart"></i> ${escapeHtml(actionLabel)}`;

      if (nativeBuy.dataset.easyShopsBound !== item.id) {
        nativeBuy.dataset.easyShopsBound = item.id;
        nativeBuy.addEventListener("click", event => {
          event.preventDefault();
          event.stopImmediatePropagation();
          event.stopPropagation();
          purchaseCatalogChoice(item);
        }, { capture: true });
      }
      return true;
    };

    if (!installButton()) requestAnimationFrame(installButton);
  });
}

export async function openCatalogBuilder(token, catalog) {
  if (catalogApplication?.rendered) await catalogApplication.close();
  catalogApplication = new CatalogShopApplication(token, catalog);
  catalogApplication.render(true);
  return catalogApplication;
}
