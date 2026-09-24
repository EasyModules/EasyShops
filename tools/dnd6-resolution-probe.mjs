import { buildCatalog } from "../scripts/catalog.mjs";
import { detectResolutionKind, resolutionChoiceValues, resolveShopItemDocument } from "../scripts/item-resolution.mjs";
import { generatedStockWeight } from "../scripts/stock-encumbrance.mjs";

const MODULE_ID = "easy-shops";
const clone = value => foundry.utils.deepClone(value);
const values = raw => {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  if (raw instanceof Set || raw instanceof Map) return [...raw.values()];
  if (typeof raw.values === "function") {
    try { return [...raw.values()]; } catch (_error) { /* continue */ }
  }
  return typeof raw === "object" ? Object.values(raw) : [raw];
};
const get = (object, path, fallback = undefined) => foundry.utils.getProperty(object, path) ?? fallback;
const activities = data => values(get(data, "system.activities", {}));
const effects = data => values(data?.effects ?? []);
const hasChange = (data, key, value) => effects(data).some(effect => values(effect?.system?.changes ?? effect?.changes ?? []).some(change => String(change?.key ?? "") === key && String(change?.value ?? "") === value));

async function resolveSample(entry, resolutionValue = "") {
  const document = await fromUuid(entry.sourceUuid ?? entry.uuid);
  if (!document) return { ok: false, error: "source not found" };
  try {
    const data = await resolveShopItemDocument(document, {
      ...entry,
      resolutionSeed: `easy-shops-probe:${entry.uuid}`,
      resolutionValue,
      resolutionSpellPool: [{ name: "Magic Missile", level: 1, uuid: "Compendium.dnd5e.spells24.Item.phbsplMagicMissi" }]
    });
    return { ok: true, data };
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error) };
  }
}

const module = game.modules.get(MODULE_ID);
const catalog = await buildCatalog({ force: true });
const required = catalog.entries.filter(entry => entry.resolutionRequired);
const unsupported = catalog.entries.filter(entry => entry.resolutionUnsupported);
const legacyArmor = required.filter(entry => entry.packId === "dnd5e.items" && entry.resolutionKind === "legacy-resistance");
const choiceFamilies = required.filter(entry => resolutionChoiceValues(entry.resolutionKind).length);
const report = {
  environment: {
    foundry: game.version,
    dnd5e: game.system.version,
    easyShops: module?.version ?? "unknown"
  },
  catalog: {
    entries: catalog.entries.length,
    resolutionRequired: required.length,
    explicitChoiceFamilies: choiceFamilies.length,
    unsupportedStoredSpellItems: unsupported.length,
    legacyArmorOfResistance: legacyArmor.length,
    physicalBasePriceAdjusted: catalog.entries.filter(entry => entry.priceIncludesPhysicalBase).length
  },
  kinds: Object.fromEntries([...new Set(required.map(entry => entry.resolutionKind))].sort().map(kind => [kind, required.filter(entry => entry.resolutionKind === kind).length])),
  checks: []
};

if (legacyArmor.length) {
  const sample = legacyArmor[0];
  const result = await resolveSample(sample, "fire");
  report.checks.push({
    check: "Legacy Armor of Resistance",
    source: sample.name,
    ok: Boolean(result.ok && /fire resistance/i.test(result.data?.name ?? "") && hasChange(result.data, "system.traits.dr.value", "fire")),
    result: result.ok ? result.data.name : result.error
  });
}

for (const [kind, value, label] of [
  ["activity-size", "4x6", "Carpet of Flying"],
  ["activity-golem", "flesh", "Manual of Golems"],
  ["effect-table", "poison", "Potion of Resistance"]
]) {
  const sample = required.find(entry => entry.resolutionKind === kind);
  if (!sample) continue;
  const result = await resolveSample(sample, value);
  let ok = result.ok;
  if (ok && kind === "activity-size") ok = activities(result.data).length === 1 && /4\s*[×x]\s*6/i.test(result.data.name ?? "");
  if (ok && kind === "activity-golem") ok = activities(result.data).length === 1 && /flesh golem/i.test(result.data.name ?? "");
  if (ok && kind === "effect-table") ok = effects(result.data).length === 1 && /poison resistance/i.test(result.data.name ?? "");
  report.checks.push({ check: label, source: sample.name, ok, result: result.ok ? result.data.name : result.error });
}


for (const [name, expected] of [
  ["Chain Shirt Armor of Resistance", 4050],
  ["Adamantine Breastplate", 800],
  ["Flame Tongue Greatsword", 4050]
]) {
  const item = catalog.entries.find(entry => String(entry.name ?? "").toLowerCase() === name.toLowerCase());
  if (!item) continue;
  const actual = Number(item.priceGp ?? 0);
  report.checks.push({
    check: "Physical base price",
    source: item.name,
    ok: Math.abs(actual - expected) < 0.0001 && Boolean(item.priceIncludesPhysicalBase),
    result: `${actual} gp (magic ${Number(item.magicComponentPriceGp ?? 0)} + base ${Number(item.basePriceGp ?? 0)})`
  });
}

const selectedMerchant = [...(canvas?.tokens?.controlled ?? [])].find(token => token.actor?.getFlag?.(MODULE_ID, "merchantMode"));
if (selectedMerchant?.actor) {
  const actor = selectedMerchant.actor;
  const weight = await generatedStockWeight(actor);
  const effect = actor.effects.find(candidate => Boolean(candidate.getFlag?.(MODULE_ID, "stockWeightExemption")));
  const exempted = Number(effect?.getFlag?.(MODULE_ID, "weight") ?? 0);
  report.checks.push({
    check: "Merchant stock weight exemption",
    source: actor.name,
    ok: weight > 0 ? Boolean(effect && Math.abs(weight - exempted) <= 0.11) : !effect,
    result: `${weight} stock-weight units / ${exempted} exempted`
  });
}

for (const entry of unsupported) {
  const document = await fromUuid(entry.sourceUuid ?? entry.uuid);
  let blocked = false;
  let error = "";
  if (document) {
    try {
      await resolveShopItemDocument(document, { ...entry, resolutionSeed: `easy-shops-probe:${entry.uuid}` });
    } catch (caught) {
      blocked = true;
      error = String(caught?.message ?? caught);
    }
  }
  report.checks.push({ check: "Fail-closed stored spells", source: entry.name, ok: blocked, result: blocked ? error : "NOT BLOCKED" });
}

report.pass = report.checks.every(check => check.ok) && (!game.packs.get("dnd5e.items") || legacyArmor.length === 12);
console.log("=== EasyShops D&D 6 Item Resolution Probe ===");
console.log(report);
console.table(report.checks);
if (game.packs.get("dnd5e.items")) console.log(`Legacy Armor of Resistance detected: ${legacyArmor.length}/12`);
ui.notifications[report.pass ? "info" : "warn"](`EasyShops resolution probe: ${report.pass ? "PASS" : "CHECK CONSOLE"}.`);
