import { MODULE_ID } from "./constants.mjs";

const DAMAGE_TYPES = ["acid", "bludgeoning", "cold", "fire", "force", "lightning", "necrotic", "piercing", "poison", "psychic", "radiant", "slashing", "thunder"];
const ELEMENTAL_DAMAGE_TYPES = ["acid", "cold", "fire", "force", "lightning", "necrotic", "poison", "psychic", "radiant", "thunder"];
const PHYSICAL_DAMAGE_TYPES = ["bludgeoning", "piercing", "slashing"];
const DRAGON_VARIANTS = [
  { key: "black", damage: "acid" }, { key: "blue", damage: "lightning" }, { key: "brass", damage: "fire" },
  { key: "bronze", damage: "lightning" }, { key: "copper", damage: "acid" }, { key: "gold", damage: "fire" },
  { key: "green", damage: "poison" }, { key: "red", damage: "fire" }, { key: "silver", damage: "cold" },
  { key: "white", damage: "cold" }
];
const ALIGNMENTS = ["Lawful Good", "Neutral Good", "Chaotic Good", "Lawful Neutral", "Neutral", "Chaotic Neutral", "Lawful Evil", "Neutral Evil", "Chaotic Evil"];
const DAMAGE_ALIASES = new Map([
  ["bludegoning", "bludgeoning"],
  ["bludgeonning", "bludgeoning"],
  ["bludgeoning", "bludgeoning"]
]);

function normalize(value) {
  return String(value ?? "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[’']/g, "").replace(/\s+/g, " ").trim().toLowerCase();
}

function titleCase(value) {
  return String(value ?? "").replace(/\b\w/g, match => match.toUpperCase());
}

function values(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  if (raw instanceof Set) return [...raw];
  if (raw instanceof Map) return [...raw.values()];
  if (typeof raw.values === "function") {
    try { return [...raw.values()]; } catch (_error) { /* continue */ }
  }
  // Collection-shaped fields (activities, effects, table results) must not
  // promote malformed primitive values into fake collection entries.
  return typeof raw === "object" ? Object.values(raw) : [];
}

function get(object, path, fallback = undefined) {
  return foundry.utils.getProperty(object, path) ?? fallback;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#039;");
}

function normalizeDamageType(value) {
  const compact = normalize(value).replace(/[^a-z]/g, "");
  const canonical = DAMAGE_ALIASES.get(compact) ?? compact;
  return DAMAGE_TYPES.includes(canonical) ? canonical : null;
}

function stripFoundryLinks(value) {
  return String(value ?? "")
    .replace(/@UUID\[[^\]]+\](?:\{([^}]*)\})?/gi, (_m, label) => label ?? "")
    .replace(/@Embed\[[^\]]+\](?:\{([^}]*)\})?/gi, (_m, label) => label ?? "")
    .replace(/@UUID\[[^\]]+\]/gi, "")
    .replace(/\[\[\/award\s+([^\]]+)\]\]/gi, "$1");
}

function semanticTokens(value) {
  const raw = normalize(stripFoundryLinks(value)).replace(/[×]/g, "x");
  const tokens = new Set();
  for (const type of DAMAGE_TYPES) {
    const aliases = type === "bludgeoning" ? ["bludgeoning", "bludegoning", "bludgeonning"] : [type];
    if (aliases.some(alias => new RegExp(`\\b${alias}\\b`, "i").test(raw))) tokens.add(`damage:${type}`);
  }
  for (const { key } of DRAGON_VARIANTS) if (new RegExp(`\\b${key}\\b`, "i").test(raw)) tokens.add(`dragon:${key}`);
  for (const golem of ["clay", "flesh", "iron", "stone"]) if (new RegExp(`\\b${golem}\\s+golem\\b`, "i").test(raw)) tokens.add(`golem:${golem}`);
  for (const bead of ["blessing", "curing", "favor", "smiting", "summons", "wind walking"]) {
    if (new RegExp(`\\bbead\\s+of\\s+${bead.replace(" ", "\\s+")}\\b`, "i").test(raw)) tokens.add(`bead:${bead.replace(" ", "-")}`);
  }
  const size = raw.match(/\b(\d+)\s*(?:x|by)\s*(\d+)\s*(?:ft|feet|foot)?\.?/i);
  if (size) tokens.add(`size:${size[1]}x${size[2]}`);
  return [...tokens];
}

function choiceToken(tokens, prefix) {
  return (tokens ?? []).find(token => token.startsWith(`${prefix}:`))?.slice(prefix.length + 1) ?? null;
}

function tableReferences(description) {
  const refs = [];
  const regex = /(?:@Embed|@UUID)\[Compendium\.([^.\]]+\.[^.\]]+)\.RollTable\.([A-Za-z0-9]+)(?:\s+[^\]]*)?\](?:\{([^}]*)\})?/gi;
  for (const match of String(description ?? "").matchAll(regex)) {
    refs.push({ packId: String(match[1] ?? ""), id: String(match[2] ?? ""), uuid: `Compendium.${match[1]}.RollTable.${match[2]}`, label: String(match[3] ?? "") });
  }
  return refs;
}

function itemUuidReferences(description) {
  const refs = [];
  for (const match of String(description ?? "").matchAll(/@UUID\[([^\]]*\.Item\.[^\]]+)\](?:\{([^}]*)\})?/gi)) {
    refs.push({ uuid: String(match[1] ?? ""), label: String(match[2] ?? "") });
  }
  return refs;
}

function hashSeed(value) {
  let hash = 2166136261;
  for (const char of String(value ?? "easy-shops")) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function seededRng(seed) {
  let state = hashSeed(seed) || 0x6d2b79f5;
  return () => {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomInt(rng, min, max) {
  const low = Math.ceil(min), high = Math.floor(max);
  return low + Math.floor(rng() * Math.max(1, high - low + 1));
}

function randomChoice(rng, array) {
  if (!array?.length) return null;
  return array[Math.min(array.length - 1, Math.floor(rng() * array.length))] ?? null;
}

function rollDice(rng, count, sides, bonus = 0) {
  let total = Number(bonus) || 0;
  for (let i = 0; i < count; i += 1) total += randomInt(rng, 1, sides);
  return total;
}

async function deterministicTableResult(tableUuid, rng) {
  if (!tableUuid) return null;
  let table = null;
  try { table = await fromUuid(tableUuid); } catch (_error) { table = null; }
  if (!table || table.documentName !== "RollTable") return null;
  const rows = values(table.results);
  if (!rows.length) return null;
  const ranges = rows.map(row => Array.isArray(row.range) ? row.range : [1, 1]);
  const min = Math.min(...ranges.map(range => Number(range[0] ?? 1)));
  const max = Math.max(...ranges.map(range => Number(range[1] ?? range[0] ?? 1)));
  const total = randomInt(rng, min, max);
  const result = rows.find(row => {
    const range = Array.isArray(row.range) ? row.range : [1, 1];
    return total >= Number(range[0] ?? 1) && total <= Number(range[1] ?? range[0] ?? 1);
  }) ?? rows.at(-1);
  return {
    total,
    id: String(result?._id ?? result?.id ?? ""),
    description: String(result?.description ?? result?.text ?? result?.name ?? ""),
    range: foundry.utils.deepClone(result?.range ?? null),
    tableUuid
  };
}


let cachedSpellPool = null;

function addSpellCandidate(target, spell, uuid = "") {
  if (!spell) return;
  const type = String(spell.type ?? "");
  if (type && type !== "spell") return;
  const level = Number(get(spell, "system.level", -1));
  if (level < 1 || level > 3) return;
  const name = String(spell.name ?? "").trim();
  const resolvedUuid = String(uuid || spell.uuid || spell._stats?.compendiumSource || "").trim();
  if (!name || !resolvedUuid) return;
  target.push({ name, level, uuid: resolvedUuid });
}

async function spellsFromRegistry() {
  const registry = globalThis.dnd5e?.registry?.spellLists;
  if (!registry?.ready || !Array.isArray(registry.options)) return [];

  const spells = [];
  const seenLists = new Set();
  for (const option of registry.options) {
    const key = String(option?.value ?? "");
    if (!key || seenLists.has(key)) continue;
    seenLists.add(key);
    const list = registry.forType?.(key);
    if (!list?.uuids) continue;
    for (const uuid of list.uuids) {
      let spell = null;
      try { spell = globalThis.fromUuidSync?.(uuid) ?? null; } catch (_error) { spell = null; }
      if (!spell) {
        try { spell = await globalThis.fromUuid(uuid); } catch (_error) { spell = null; }
      }
      addSpellCandidate(spells, spell, uuid);
    }
  }
  return spells;
}

async function spellsFromCompendiumIndexes() {
  const spells = [];
  for (const pack of [...(game?.packs ?? [])].filter(pack => pack.documentName === "Item")) {
    try {
      // Do not request nested system.source.* fields here. Third-party packs may
      // index system.source as a primitive, which makes Foundry's index merger
      // attempt to assign properties to a number (e.g. `1.rules`). We only need
      // spell level; name/type are standard index fields.
      const index = await pack.getIndex({ fields: ["system.level"] });
      for (const entry of index) {
        if (entry.type !== "spell") continue;
        const id = entry._id ?? entry.id;
        if (!id) continue;
        addSpellCandidate(spells, entry, `Compendium.${pack.collection}.Item.${id}`);
      }
    } catch (error) {
      console.debug(`${MODULE_ID} | Skipping spell index ${pack.collection} while resolving a composite item.`, error);
    }
  }
  return spells;
}

async function availableSpellPool() {
  if (cachedSpellPool) return cachedSpellPool;

  const registrySpells = await spellsFromRegistry();
  // Merge a safe compendium-index fallback as well. This picks up world or
  // third-party spell packs that do not register a D&D 5e spell list while
  // avoiding unsafe nested source-field indexing.
  const indexedSpells = await spellsFromCompendiumIndexes();
  const deduped = new Map();
  for (const spell of [...registrySpells, ...indexedSpells]) {
    const key = `${normalize(spell.name)}:${Number(spell.level)}`;
    if (!deduped.has(key)) deduped.set(key, spell);
  }

  cachedSpellPool = [...deduped.values()];
  return cachedSpellPool;
}

function identifierOf(entry) {
  return normalize(entry?.identifier ?? get(entry, "system.identifier", "")).replace(/\s+/g, "-");
}

export function detectResolutionKind(entry, packId = "") {
  const identifier = identifierOf(entry);
  const name = normalize(entry?.name);
  const sourceRules = String(entry?.sourceRules ?? get(entry, "system.source.rules", ""));
  const pack = String(packId || entry?.packId || entry?.pack || "");
  const isLegacy = pack === "dnd5e.items" || sourceRules === "2014";
  const is2024 = pack === "dnd5e.equipment24"
    || pack.startsWith("dnd-dungeon-masters-guide.")
    || pack.startsWith("dnd-players-handbook.")
    || sourceRules === "2024";
  const idOrName = (...candidates) => candidates.some(candidate => identifier === candidate || name === candidate.replaceAll("-", " "));

  if (idOrName("ring-of-spell-storing")
    || identifier === "ioun-stone-of-reserve"
    || identifier === "reserve-ioun-stone"
    || name === "ioun stone of reserve") return "unsupported-stored-spells";
  if (idOrName("potion-of-resistance")) return is2024 ? "effect-table" : "";
  if (idOrName("carpet-of-flying") && is2024) return "activity-size";
  if (idOrName("manual-of-golems")) return is2024 ? "activity-golem" : (isLegacy ? "legacy-manual" : "");
  if (idOrName("necklace-of-prayer-beads")) return "prayer-beads";
  if (idOrName("robe-of-useful-items")) return "robe-patches";
  if (idOrName("bag-of-beans")) return "initial-bag-beans";
  if (idOrName("deck-of-illusions")) return "initial-deck-illusions";
  if (idOrName("sovereign-glue")) return "initial-d6-plus-1";
  if (idOrName("universal-solvent") && is2024) return "initial-d6-plus-1";
  if (idOrName("deck-of-many-things") && isLegacy) return "initial-deck-many-things";

  // The 2014 pack stores Armor of Resistance as twelve already-formed armor
  // documents (Padded Armor of Resistance, Plate Armor of Resistance, etc.).
  // Some Foundry indices omit system.identifier, so the family must also be
  // recognized from the canonical item name rather than relying on the index.
  if (isLegacy && (/(?:^|-)armor-of-resistance$/.test(identifier) || name === "armor of resistance" || name.endsWith(" armor of resistance"))) {
    return "legacy-resistance";
  }
  if (isLegacy && (identifier === "armor-of-vulnerability" || name === "armor of vulnerability")) return "legacy-vulnerability";
  if (isLegacy && (identifier === "dragon-scale-mail" || name === "dragon scale mail")) return "legacy-dragon-scale";
  if (isLegacy && (identifier === "candle-of-invocation" || name === "candle of invocation")) return "legacy-candle";

  return "";
}

export function resolutionChoiceValues(kind) {
  if (kind === "legacy-resistance" || kind === "effect-table") return [...ELEMENTAL_DAMAGE_TYPES];
  if (kind === "legacy-vulnerability") return [...PHYSICAL_DAMAGE_TYPES];
  if (kind === "legacy-dragon-scale") return DRAGON_VARIANTS.map(entry => entry.key);
  if (kind === "legacy-manual" || kind === "activity-golem") return ["clay", "flesh", "iron", "stone"];
  if (kind === "activity-size") return ["3x5", "4x6", "5x7", "6x9"];
  if (kind === "legacy-candle") return [...ALIGNMENTS];
  return [];
}

export function resolvedVariantName(entry, kind, value) {
  const base = String(entry?.name ?? "Magic Item");
  if (kind === "legacy-resistance") return base.replace(/armor of resistance$/i, `Armor of ${titleCase(value)} Resistance`);
  if (kind === "effect-table") return `Potion of ${titleCase(value)} Resistance`;
  if (kind === "legacy-vulnerability") return `${base} — ${titleCase(value)} Resistance`;
  if (kind === "legacy-dragon-scale") return `${titleCase(value)} Dragon Scale Mail`;
  if (kind === "legacy-manual" || kind === "activity-golem") return `${base} (${titleCase(value)} Golem)`;
  if (kind === "activity-size") return `Carpet of Flying (${String(value).replace("x", " × ")} ft.)`;
  if (kind === "legacy-candle") return `${base} (${value})`;
  return base;
}

function effectChanges(effect) {
  return [...values(effect?.changes ?? []), ...values(effect?.system?.changes ?? [])];
}

function effectSemanticTokens(effect, allEffects = []) {
  const tokens = new Set(semanticTokens(`${effect?.name ?? ""} ${effect?.description ?? ""}`));
  for (const change of effectChanges(effect)) {
    const key = String(change?.key ?? "");
    if (["system.traits.dr.value", "system.traits.dv.value", "system.traits.di.value"].includes(key)) {
      const type = normalizeDamageType(change?.value);
      if (type) tokens.add(`damage:${type}`);
    }
    for (const token of semanticTokens(change?.value)) tokens.add(token);
  }
  const riderIds = values(effect?.flags?.dnd5e?.riders?.effect);
  for (const riderId of riderIds) {
    const rider = allEffects.find(candidate => String(candidate?._id ?? candidate?.id ?? "") === String(riderId));
    if (rider) for (const token of effectSemanticTokens(rider, [])) tokens.add(token);
  }
  return [...tokens];
}

function randomDocumentId() {
  return typeof foundry?.utils?.randomID === "function" ? foundry.utils.randomID(16) : Math.random().toString(36).slice(2, 18).padEnd(16, "0").slice(0, 16);
}

function itemActivities(data) {
  return values(get(data, "system.activities", {}));
}

function setActivities(data, activities) {
  const current = get(data, "system.activities", {});
  if (Array.isArray(current)) {
    foundry.utils.setProperty(data, "system.activities", activities);
    return;
  }
  const next = {};
  for (const activity of activities) {
    const id = String(activity?._id ?? activity?.id ?? randomDocumentId());
    activity._id = id;
    next[id] = activity;
  }
  foundry.utils.setProperty(data, "system.activities", next);
}

function setActivityEffects(activity, ids) {
  if (!activity || !("effects" in activity)) return;
  activity.effects = values(activity.effects).filter(ref => ids.includes(String(ref?._id ?? ref?.id ?? ref ?? "")));
}

function createTraitEffect(name, changes, img = "icons/svg/aura.svg") {
  return {
    _id: randomDocumentId(), name, img, type: "base", disabled: false, transfer: true,
    system: { changes: changes.map(change => ({ key: String(change.key), value: String(change.value), priority: null, type: change.type ?? "add", phase: change.phase ?? "initial" })) },
    duration: { value: null, units: "seconds", expiry: null, expired: false }, description: "", origin: null, tint: "#ffffff", statuses: [], flags: {}, sort: 0
  };
}

function appendSummary(data, title, lines) {
  const clean = (lines ?? []).filter(Boolean);
  if (!clean.length) return;
  const current = String(get(data, "system.description.value", ""));
  const list = clean.map(line => `<li>${escapeHtml(line)}</li>`).join("");
  foundry.utils.setProperty(data, "system.description.value", `${current}<hr><section class="easy-shops-resolution"><h3>${escapeHtml(title)}</h3><ul>${list}</ul></section>`);
}

function sanitizeDamageChanges(data) {
  for (const effect of values(data?.effects ?? [])) {
    const arrays = [];
    if (Array.isArray(effect?.system?.changes)) arrays.push(effect.system.changes);
    if (Array.isArray(effect?.changes)) arrays.push(effect.changes);
    for (const changes of arrays) {
      for (const change of changes) {
        if (!["system.traits.dr.value", "system.traits.dv.value", "system.traits.di.value"].includes(String(change?.key ?? ""))) continue;
        const type = normalizeDamageType(change?.value);
        if (type) change.value = type;
      }
    }
  }
}

function activityTokens(activity) {
  return semanticTokens(`${activity?.name ?? ""} ${activity?.spell?.uuid ?? ""}`);
}

function matchActivity(activity, selector, tokenValue) {
  const tokens = new Set(activityTokens(activity));
  return tokens.has(`${selector}:${tokenValue}`);
}

function beadTypeForActivity(activity, choices) {
  const direct = choiceToken(activityTokens(activity), "bead");
  if (direct) return direct;
  const spellUuid = String(activity?.spell?.uuid ?? "");
  return choices.find(choice => choice.spellUuid && choice.spellUuid === spellUuid)?.bead ?? null;
}

function resolvedBeadName(bead) {
  return `Bead of ${titleCase(String(bead ?? "").replaceAll("-", " "))}`;
}

function makeUtilityActivity(label, count, template = null) {
  const activity = foundry.utils.deepClone(template ?? {
    type: "utility", sort: 0,
    activation: { type: "action", value: null, override: false, condition: "" },
    consumption: { scaling: { allowed: false }, spellSlot: true, targets: [{ type: "activityUses", value: "1", scaling: {} }] },
    description: { chatFlavor: "" }, duration: { units: "inst", concentration: false, override: false }, effects: [],
    range: { override: false, units: "self", special: "" },
    target: { template: { contiguous: false, units: "ft", type: "", stationary: false }, affects: { choice: false, count: "", type: "" }, override: false, prompt: true },
    visibility: { requireMagic: true, level: { min: null, max: null }, identifier: "", requireAttunement: false, requireIdentification: false }, flags: {}
  });
  activity._id = randomDocumentId();
  activity.name = label;
  activity.type = "utility";
  activity.uses = { ...(activity.uses ?? {}), spent: 0, recovery: [], max: String(count) };
  activity.consumption ??= { scaling: { allowed: false }, spellSlot: true, targets: [] };
  activity.consumption.targets = [{ type: "activityUses", value: "1", scaling: {} }];
  activity.effects = [];
  return activity;
}

function stampResolution(data, entry, choice) {
  foundry.utils.setProperty(data, `flags.${MODULE_ID}.itemResolution`, {
    version: 1,
    required: true,
    complete: true,
    kind: String(choice?.kind ?? entry?.resolutionKind ?? "unknown"),
    seed: String(entry?.resolutionSeed ?? ""),
    choice: foundry.utils.deepClone(choice ?? null),
    sourceUuid: String(entry?.sourceUuid ?? entry?.uuid ?? "")
  });
}

function tableLabel(outcome) {
  return stripFoundryLinks(outcome?.description ?? "").replace(/<br\s*\/?>/gi, " | ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function tableUuidFromDocument(document) {
  return tableReferences(get(document, "system.description.value", ""))[0]?.uuid ?? null;
}

async function resolveChoice(document, entry, rng) {
  const kind = entry?.resolutionKind || detectResolutionKind(document, entry?.packId);
  const forced = String(entry?.resolutionValue ?? "").trim();
  const tableUuid = tableUuidFromDocument(document);

  if (!kind) return null;
  if (kind === "unsupported-stored-spells") throw new Error(`${document.name} requires stored spells and is intentionally excluded until EasyShops has a safe spell-storage resolver.`);

  if (kind === "legacy-resistance" || kind === "effect-table") {
    if (forced) return { kind, damageType: normalizeDamageType(forced) };
    const outcome = await deterministicTableResult(tableUuid, rng);
    const label = tableLabel(outcome);
    const damageType = choiceToken(semanticTokens(label), "damage") ?? ELEMENTAL_DAMAGE_TYPES.find(type => new RegExp(`\\b${type}\\b`, "i").test(normalize(label)));
    if (!damageType) throw new Error(`EasyShops could not resolve the damage type for ${document.name}.`);
    return { kind, damageType, tableOutcome: outcome };
  }

  if (kind === "legacy-vulnerability") return { kind, damageType: normalizeDamageType(forced) || randomChoice(rng, PHYSICAL_DAMAGE_TYPES) };

  if (kind === "legacy-dragon-scale") {
    const dragon = forced || randomChoice(rng, DRAGON_VARIANTS)?.key;
    const variant = DRAGON_VARIANTS.find(candidate => candidate.key === normalize(dragon));
    if (!variant) throw new Error(`EasyShops could not resolve the dragon type for ${document.name}.`);
    return { kind, dragon: variant.key, damageType: variant.damage };
  }

  if (kind === "activity-size") {
    if (forced) return { kind, size: forced };
    const outcome = await deterministicTableResult(tableUuid, rng);
    const size = choiceToken(semanticTokens(tableLabel(outcome)), "size");
    if (!size) throw new Error(`EasyShops could not resolve the carpet size for ${document.name}.`);
    return { kind, size, tableOutcome: outcome };
  }

  if (kind === "activity-golem" || kind === "legacy-manual") {
    let golem = normalize(forced);
    let outcome = null;
    if (!golem) {
      outcome = await deterministicTableResult(tableUuid, rng);
      golem = choiceToken(semanticTokens(tableLabel(outcome)), "golem");
      if (!golem && Number.isFinite(outcome?.total)) {
        const total = Number(outcome.total);
        golem = total <= 5 ? "clay" : total <= 17 ? "flesh" : total === 18 ? "iron" : "stone";
      }
    }
    if (!["clay", "flesh", "iron", "stone"].includes(golem)) throw new Error(`EasyShops could not resolve the golem type for ${document.name}.`);
    return { kind, golem, tableOutcome: outcome };
  }

  if (kind === "prayer-beads") {
    const count = rollDice(rng, 1, 4, 2);
    const choices = [];
    for (let i = 0; i < count; i += 1) {
      const outcome = await deterministicTableResult(tableUuid, rng);
      const bead = choiceToken(semanticTokens(tableLabel(outcome)), "bead");
      const spellRef = itemUuidReferences(outcome?.description ?? "").find(ref => /\.spells(?:24)?\.Item\./i.test(ref.uuid));
      if (!bead) throw new Error(`EasyShops could not resolve prayer bead ${i + 1} for ${document.name}.`);
      choices.push({ bead, spellUuid: spellRef?.uuid ?? null });
    }
    const counts = {};
    for (const choice of choices) counts[choice.bead] = (counts[choice.bead] ?? 0) + 1;
    return { kind, count, choices, counts };
  }

  if (kind === "robe-patches") {
    const extraCount = rollDice(rng, 4, 4, 0);
    const counts = {};
    for (let i = 0; i < extraCount; i += 1) {
      const outcome = await deterministicTableResult(tableUuid, rng);
      if (!outcome) throw new Error(`EasyShops could not resolve robe patch ${i + 1} for ${document.name}.`);
      let label = tableLabel(outcome);
      if (!label) throw new Error(`EasyShops received an empty Robe of Useful Items table result for ${document.name}.`);
      if (/spell scroll/i.test(label)) {
        const supplied = (entry?.resolutionSpellPool ?? []).filter(spell => Number(spell.level) >= 1 && Number(spell.level) <= 3);
        const pool = supplied.length ? supplied : await availableSpellPool();
        const spell = randomChoice(rng, pool);
        if (!spell) throw new Error(`EasyShops could not resolve the spell scroll patch for ${document.name}.`);
        label = `Spell Scroll of ${spell.name}`;
      }
      counts[label] = (counts[label] ?? 0) + 1;
    }
    return { kind, extraCount, counts };
  }

  if (kind === "initial-bag-beans") return { kind, count: rollDice(rng, 3, 4), unit: "beans", removeActivity: "Count Beans" };
  if (kind === "initial-deck-illusions") return { kind, count: 34 - (randomInt(rng, 1, 20) - 1), unit: "cards", removeActivity: "Count Number of Cards" };
  if (kind === "initial-d6-plus-1") return { kind, count: rollDice(rng, 1, 6, 1), unit: "ounces", removeActivity: "Determine Ounces" };
  if (kind === "initial-deck-many-things") return { kind, count: rng() < 0.75 ? 13 : 22, unit: "cards" };

  if (kind === "legacy-candle") {
    if (forced) return { kind, alignment: forced };
    const outcome = await deterministicTableResult(tableUuid, rng);
    const alignment = tableLabel(outcome) || randomChoice(rng, ALIGNMENTS);
    return { kind, alignment, tableOutcome: outcome };
  }

  return null;
}

function applyChoice(document, entry, choice) {
  const data = document.toObject();
  const kind = choice.kind;

  if (kind === "effect-table") {
    const effects = values(data.effects ?? []);
    const wanted = `damage:${choice.damageType}`;
    const selected = effects.find(effect => effectSemanticTokens(effect, effects).includes(wanted));
    if (!selected) throw new Error(`EasyShops could not find the ${choice.damageType} effect for ${document.name}.`);
    data.effects = [selected];
    for (const activity of itemActivities(data)) setActivityEffects(activity, [String(selected._id ?? selected.id)]);
    data.name = `Potion of ${titleCase(choice.damageType)} Resistance`;
    appendSummary(data, "Resolved Resistance", [`Damage type: ${titleCase(choice.damageType)}`]);
  }

  if (kind === "activity-size") {
    const selected = itemActivities(data).find(activity => matchActivity(activity, "size", choice.size));
    if (!selected) throw new Error(`EasyShops could not identify the ${choice.size} Carpet of Flying activity.`);
    setActivities(data, [selected]);
    data.name = `Carpet of Flying (${choice.size.replace("x", " × ")} ft.)`;
    appendSummary(data, "Resolved Carpet Size", [data.name]);
  }

  if (kind === "activity-golem") {
    const selected = itemActivities(data).find(activity => matchActivity(activity, "golem", choice.golem));
    if (!selected) throw new Error(`EasyShops could not identify the ${choice.golem} golem activity.`);
    setActivities(data, [selected]);
    data.name = `${document.name} (${titleCase(choice.golem)} Golem)`;
    appendSummary(data, "Resolved Golem Type", [`${titleCase(choice.golem)} Golem`]);
  }

  if (kind === "legacy-manual") {
    data.name = `${document.name} (${titleCase(choice.golem)} Golem)`;
    appendSummary(data, "Resolved Golem Type", [`${titleCase(choice.golem)} Golem`]);
  }

  if (kind === "legacy-resistance") {
    const type = normalizeDamageType(choice.damageType);
    if (!type) throw new Error(`EasyShops could not validate the resistance type for ${document.name}.`);
    data.effects = [...values(data.effects ?? []), createTraitEffect(`${titleCase(type)} Resistance`, [{ key: "system.traits.dr.value", value: type }], `systems/dnd5e/icons/svg/damage/${type}.svg`)];
    data.name = document.name.replace(/armor of resistance$/i, `Armor of ${titleCase(type)} Resistance`);
    appendSummary(data, "Resolved Resistance", [`Damage type: ${titleCase(type)}`]);
  }

  if (kind === "legacy-vulnerability") {
    const type = normalizeDamageType(choice.damageType);
    if (!PHYSICAL_DAMAGE_TYPES.includes(type)) throw new Error(`EasyShops could not validate Armor of Vulnerability.`);
    const other = PHYSICAL_DAMAGE_TYPES.filter(candidate => candidate !== type);
    data.effects = [...values(data.effects ?? []), createTraitEffect(`Armor of Vulnerability — ${titleCase(type)} Resistance`, [
      { key: "system.traits.dr.value", value: type }, ...other.map(value => ({ key: "system.traits.dv.value", value }))
    ], `systems/dnd5e/icons/svg/damage/${type}.svg`)];
    data.name = `${document.name} — ${titleCase(type)} Resistance`;
    appendSummary(data, "Resolved Damage Type", [`Resistance: ${titleCase(type)}`, `Curse vulnerability: ${other.map(titleCase).join(", ")}`]);
  }

  if (kind === "legacy-dragon-scale") {
    const type = normalizeDamageType(choice.damageType);
    if (!type || !choice.dragon) throw new Error(`EasyShops could not validate Dragon Scale Mail.`);
    data.effects = [...values(data.effects ?? []), createTraitEffect(`${titleCase(choice.dragon)} Dragon Resistance`, [{ key: "system.traits.dr.value", value: type }], `systems/dnd5e/icons/svg/damage/${type}.svg`)];
    data.name = `${titleCase(choice.dragon)} Dragon Scale Mail`;
    appendSummary(data, "Resolved Dragon Type", [`${titleCase(choice.dragon)} dragon — ${titleCase(type)} resistance`]);
  }

  if (kind === "prayer-beads") {
    const activities = itemActivities(data);
    const kept = [];
    const covered = new Set();
    const legacy = String(entry?.packId ?? "") === "dnd5e.items" || String(entry?.sourceRules ?? "") === "2014";
    const recovery = [{ period: "dawn", type: "recoverAll" }];
    if (legacy) {
      const curing = Number(choice.counts?.curing ?? 0);
      data.system ??= {};
      data.system.uses = { ...(data.system.uses ?? {}), spent: 0, max: String(curing), recovery };
    }
    for (const activity of activities) {
      const bead = beadTypeForActivity(activity, choice.choices ?? []);
      const count = Number(choice.counts?.[bead] ?? 0);
      if (!bead || count <= 0) continue;
      const copy = foundry.utils.deepClone(activity);
      if (!(legacy && bead === "curing")) copy.uses = { ...(copy.uses ?? {}), spent: 0, max: String(count), recovery };
      else copy.uses = { ...(copy.uses ?? {}), spent: 0, max: "" };
      if (!copy.name) copy.name = resolvedBeadName(bead);
      kept.push(copy); covered.add(bead);
    }
    const expected = Object.keys(choice.counts ?? {}).filter(bead => Number(choice.counts[bead]) > 0);
    if (!kept.length || expected.some(bead => !covered.has(bead))) throw new Error(`EasyShops could not map every prayer bead for ${document.name}.`);
    setActivities(data, kept);
    appendSummary(data, "Resolved Magic Beads", expected.map(bead => `${resolvedBeadName(bead)} ×${choice.counts[bead]}`));
  }

  if (kind === "robe-patches") {
    const activities = itemActivities(data);
    const named = activities.filter(activity => String(activity?.name ?? "").trim());
    const template = named.find(activity => activity.type === "utility") ?? activities.find(activity => activity.type === "utility") ?? null;
    const baseNames = ["Bullseye Lantern", "Dagger", "Mirror", "Pole", "Rope (Coiled)", "Sack"];
    const finalActivities = [];
    if (named.length >= 6) {
      for (const activity of named) {
        const copy = foundry.utils.deepClone(activity);
        copy.uses = { ...(copy.uses ?? {}), spent: 0, max: String(copy.uses?.max || 2) };
        finalActivities.push(copy);
      }
    } else {
      for (const name of baseNames) finalActivities.push(makeUtilityActivity(name, 2, template));
    }
    for (const [label, count] of Object.entries(choice.counts ?? {})) finalActivities.push(makeUtilityActivity(label, count, template));
    setActivities(data, finalActivities);
    appendSummary(data, "Resolved Patches", [...baseNames.map(name => `${name} ×2`), ...Object.entries(choice.counts ?? {}).map(([label, count]) => `${label} ×${count}`)]);
  }

  if (kind.startsWith("initial-")) {
    const count = Number(choice.count);
    if (!Number.isFinite(count) || count < 1) throw new Error(`EasyShops could not validate the starting quantity for ${document.name}.`);
    data.system ??= {};
    if (!data.system.uses || typeof data.system.uses !== "object" || Array.isArray(data.system.uses)) {
      data.system.uses = { max: "", spent: 0, recovery: [] };
    }
    data.system.uses.max = String(count);
    data.system.uses.spent = 0;
    if (choice.removeActivity) setActivities(data, itemActivities(data).filter(activity => normalize(activity?.name) !== normalize(choice.removeActivity)));
    appendSummary(data, "Resolved Starting Quantity", [`${count} ${choice.unit ?? "uses"}`]);
  }

  if (kind === "legacy-candle") {
    if (!choice.alignment) throw new Error(`EasyShops could not validate Candle of Invocation alignment.`);
    data.name = `${document.name} (${choice.alignment})`;
    appendSummary(data, "Resolved Invocation Alignment", [`Alignment: ${choice.alignment}`]);
  }

  sanitizeDamageChanges(data);
  stampResolution(data, entry, choice);

  if (kind === "effect-table" && values(data.effects ?? []).length !== 1) throw new Error(`EasyShops blocked an unresolved effect on ${document.name}.`);
  if (["activity-size", "activity-golem"].includes(kind) && itemActivities(data).length !== 1) throw new Error(`EasyShops blocked unresolved activities on ${document.name}.`);
  if (["legacy-resistance", "legacy-vulnerability", "legacy-dragon-scale"].includes(kind) && !values(data.effects ?? []).length) throw new Error(`EasyShops blocked an unresolved trait on ${document.name}.`);
  return data;
}

export async function resolveShopItemDocument(document, entry = {}) {
  if (!document) throw new Error("EasyShops could not load the source item for resolution.");
  const kind = entry.resolutionKind || detectResolutionKind(document, entry.packId);
  if (!kind) return document.toObject();
  const seed = String(entry.resolutionSeed || `${entry.sourceUuid ?? document.uuid}:${entry.rowId ?? entry.id ?? "legacy-stock"}`);
  const rng = seededRng(seed);
  const augmented = { ...entry, resolutionKind: kind };
  const choice = await resolveChoice(document, augmented, rng);
  if (!choice) throw new Error(`EasyShops blocked unresolved magic item ${document.name}.`);
  return applyChoice(document, augmented, choice);
}
