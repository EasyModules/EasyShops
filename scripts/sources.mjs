/**
 * D&D 5e source / compendium compatibility helpers.
 * Keeps source selection aligned with the active world's rules version and
 * the D&D 5e Compendium Browser source configuration while still allowing the
 * GM to explicitly select any installed pack in EasyShops.
 */

const SRD_2024 = new Set(["dnd5e.equipment24", "dnd5e.spells24"]);
const SRD_2014 = new Set(["dnd5e.items", "dnd5e.spells"]);
const SHARED_SRD = new Set(["dnd5e.tradegoods"]);

function safeSetting(namespace, key, fallback) {
  try {
    const value = game.settings.get(namespace, key);
    return value ?? fallback;
  } catch (_error) {
    return fallback;
  }
}

export function dnd5eMajorVersion() {
  const raw = String(game?.system?.version ?? "0");
  const major = Number.parseInt(raw.split(".")[0], 10);
  return Number.isFinite(major) ? major : 0;
}

export function dnd5eRulesMode() {
  const value = String(safeSetting("dnd5e", "rulesVersion", "modern"));
  return value === "legacy" ? "legacy" : "modern";
}

export function preferredRulesYear() {
  return dnd5eRulesMode() === "legacy" ? "2014" : "2024";
}

export function packSourceConfiguration() {
  const value = safeSetting("dnd5e", "packSourceConfiguration", {});
  return value && typeof value === "object" ? value : {};
}

export function isPackSourceEnabled(packOrId) {
  const id = String(typeof packOrId === "string" ? packOrId : packOrId?.collection ?? packOrId?.id ?? "");
  if (!id) return true;
  return packSourceConfiguration()[id] !== false;
}

function searchablePackText(pack) {
  return [
    pack?.collection,
    pack?.id,
    pack?.label,
    pack?.title,
    pack?.packageName,
    pack?.metadata?.label,
    pack?.metadata?.packageName
  ].filter(Boolean).join(" ").toLowerCase();
}

export function isPhb2024Pack(pack) {
  const collection = String(pack?.collection ?? pack?.id ?? "");
  const packageName = String(pack?.metadata?.packageName ?? pack?.packageName ?? "");
  if (packageName === "dnd-players-handbook" || collection.startsWith("dnd-players-handbook.")) return true;
  const text = searchablePackText(pack);
  // Also recognize world-imported PHB 2024 packs such as world.phb-2024 or
  // world.phb24-spells without hard-coding a user's exact collection ID.
  return /(?:player'?s handbook|players handbook|\bphb\b|phb[-_ ]?24|phb[-_ ]?2024)/i.test(text)
    && /(?:2024|24|player'?s handbook|players handbook)/i.test(text);
}

export function isDmg2024Pack(pack) {
  const collection = String(pack?.collection ?? pack?.id ?? "");
  const packageName = String(pack?.metadata?.packageName ?? pack?.packageName ?? "");
  if (packageName === "dnd-dungeon-masters-guide" || collection.startsWith("dnd-dungeon-masters-guide.")) return true;
  const text = searchablePackText(pack);
  return /(?:dungeon master'?s guide|dungeon masters guide|\bdmg\b|dmg[-_ ]?24|dmg[-_ ]?2024)/i.test(text)
    && /(?:2024|24|dungeon master'?s guide|dungeon masters guide)/i.test(text);
}

export function packEdition(pack) {
  const id = String(pack?.collection ?? pack?.id ?? "");
  if (SRD_2024.has(id) || isPhb2024Pack(pack) || isDmg2024Pack(pack)) return "2024";
  if (SRD_2014.has(id)) return "2014";
  if (SHARED_SRD.has(id)) return "shared";
  return "";
}

export function packSourceKind(pack) {
  const id = String(pack?.collection ?? pack?.id ?? "");
  if (isDmg2024Pack(pack)) return "dmg2024";
  if (isPhb2024Pack(pack)) return "phb2024";
  if (SRD_2024.has(id)) return "srd2024";
  if (SRD_2014.has(id)) return "srd2014";
  if (SHARED_SRD.has(id)) return "srdShared";
  const packageType = String(pack?.metadata?.packageType ?? pack?.packageType ?? "");
  if (packageType === "world") return "world";
  if (packageType === "module") return "module";
  if (packageType === "system") return "system";
  return "other";
}

/**
 * Base pack priority. Item-level rules metadata is applied separately by
 * entryPriority so mixed-edition packs are resolved correctly.
 */
export function packPriority(pack) {
  const kind = packSourceKind(pack);
  const preferred = preferredRulesYear();
  const edition = packEdition(pack);
  const packageType = String(pack?.metadata?.packageType ?? pack?.packageType ?? "");

  // World content is an explicit GM override and always wins duplicate names.
  if (packageType === "world") return 200;

  if (kind === "dmg2024") return preferred === "2024" ? 175 : 92;
  if (kind === "phb2024") return preferred === "2024" ? 170 : 90;
  if (kind === "srd2024") return preferred === "2024" ? 160 : 80;
  if (kind === "srd2014") return preferred === "2014" ? 160 : 80;
  if (kind === "srdShared") return 145;

  // Other modules/sources can still win over the opposite rules edition when
  // their individual entries declare the world's preferred rules year.
  if (edition === preferred) return 150;
  if (edition && edition !== preferred) return 85;
  if (packageType === "module") return 120;
  if (packageType === "system") return 115;
  return 110;
}

export function entryPriority(packInfo, sourceRules = "") {
  const base = Number(packInfo?.priority ?? packPriority(packInfo));
  const packageType = String(packInfo?.packageType ?? packInfo?.metadata?.packageType ?? "");
  if (packageType === "world") return base;

  const rules = String(sourceRules ?? "");
  const preferred = preferredRulesYear();
  if (rules === preferred) return base + 20;
  if ((rules === "2014" || rules === "2024") && rules !== preferred) return base - 20;
  return base;
}

export function sourceDescriptor(pack) {
  const id = String(pack?.collection ?? pack?.id ?? "");
  const kind = packSourceKind(pack);
  const edition = packEdition(pack);
  const enabled = isPackSourceEnabled(id);
  let editionLabel = "";
  if (kind === "dmg2024") editionLabel = "DMG 2024";
  else if (kind === "phb2024") editionLabel = "PHB 2024";
  else if (kind === "srd2024") editionLabel = "2024 SRD";
  else if (kind === "srd2014") editionLabel = "2014 SRD";
  else if (kind === "srdShared") editionLabel = "SRD";
  else if (edition) editionLabel = edition;
  return {
    kind,
    edition,
    editionLabel,
    enabled,
    sourceKind: kind,
    sourceEdition: edition,
    sourceEnabled: enabled
  };
}

/**
 * Return the recommended packs for the current world. Existing EasyShops
 * saved selections are preserved elsewhere; this is only for first/default
 * selection and the "Recommended for this world" button.
 */
export function recommendedPackIds(catalog) {
  const packs = Array.isArray(catalog?.packs) ? catalog.packs : [];
  const available = new Map(packs.map(pack => [pack.id, pack]));
  const enabled = packs.filter(pack => pack.sourceEnabled !== false && isPackSourceEnabled(pack.id));
  const result = [];
  const add = id => { if (available.has(id) && enabled.some(pack => pack.id === id) && !result.includes(id)) result.push(id); };

  if (preferredRulesYear() === "2014") {
    add("dnd5e.items");
    add("dnd5e.spells");
    add("dnd5e.tradegoods");
    return result.length ? result : enabled.filter(pack => pack.packageType === "system").map(pack => pack.id);
  }

  const dmg = enabled.filter(pack => pack.sourceKind === "dmg2024" || isDmg2024Pack(pack));
  const dmgGoods = dmg.filter(pack => Number(pack.compatibleCount ?? 0) > 0);
  const phb = enabled.filter(pack => pack.sourceKind === "phb2024" || isPhb2024Pack(pack));
  const phbGoods = phb.filter(pack => Number(pack.compatibleCount ?? 0) > 0);
  const phbSpells = phb.filter(pack => Number(pack.spellCount ?? 0) > 0);
  for (const pack of dmgGoods) if (!result.includes(pack.id)) result.push(pack.id);
  for (const pack of phbGoods) if (!result.includes(pack.id)) result.push(pack.id);
  for (const pack of phbSpells) if (!result.includes(pack.id)) result.push(pack.id);
  // Keep 2024 SRD equipment whenever DMG 2024 is absent so magic items remain
  // available even when PHB 2024 provides mundane equipment.
  if (!dmgGoods.length) add("dnd5e.equipment24");
  if (!phbSpells.length) add("dnd5e.spells24");
  add("dnd5e.tradegoods");

  return result.length ? result : enabled.filter(pack => pack.packageType === "system").map(pack => pack.id);
}

export function sourceEnvironmentFingerprint() {
  const packs = [...(game?.packs ?? [])]
    .filter(pack => pack.documentName === "Item")
    .map(pack => `${pack.collection}:${pack.metadata?.packageType ?? ""}:${pack.metadata?.packageName ?? ""}`)
    .sort();
  const config = Object.entries(packSourceConfiguration()).sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify({
    system: String(game?.system?.version ?? ""),
    rules: dnd5eRulesMode(),
    config,
    packs
  });
}
