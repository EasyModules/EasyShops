import { CURRENCY_TO_GP } from "./constants.mjs";

export function normalizeText(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[’']/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function getProperty(object, path, fallback = undefined) {
  return foundry.utils.getProperty(object, path) ?? fallback;
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, Number(value)));
}

export function randomBetween(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

export function unique(values) {
  return [...new Set(values)];
}

export function priceToGp(price) {
  if (typeof price === "number") return Number.isFinite(price) ? price : 0;
  const value = Number(price?.value ?? 0);
  const denomination = String(price?.denomination ?? "gp");
  return Number.isFinite(value) ? value * (CURRENCY_TO_GP[denomination] ?? 1) : 0;
}

export function formatGp(value) {
  const gp = Number(value ?? 0);
  if (!Number.isFinite(gp) || gp <= 0) return "0 gp";
  if (gp >= 1000) return `${new Intl.NumberFormat().format(Math.round(gp))} gp`;
  if (gp >= 1) return `${Number.isInteger(gp) ? gp : gp.toFixed(1)} gp`;
  if (gp >= 0.1) return `${Math.round(gp * 10)} sp`;
  return `${Math.max(1, Math.round(gp * 100))} cp`;
}


export function normalizeRarities(value) {
  if (value instanceof Set) return [...value].filter(Boolean).map(String);
  if (Array.isArray(value)) return value.filter(Boolean).map(String);
  if (value && typeof value === "object") return Object.keys(value).filter(key => value[key]).map(String);
  if (typeof value === "string" && value.trim()) return [value.trim()];
  return [];
}

export function getRarities(entry) {
  const modern = normalizeRarities(getProperty(entry, "system.rarities", []));
  if (modern.length) return modern;
  return normalizeRarities(getProperty(entry, "system.rarity", ""));
}

export function getPrimaryRarity(entry) {
  return getRarities(entry)[0] ?? "";
}

export function setPrimaryRarity(data, rarity) {
  const value = String(rarity ?? "").trim();
  const major = Number.parseInt(String(game?.system?.version ?? "0").split(".")[0], 10) || 0;
  if (major >= 6) {
    foundry.utils.setProperty(data, "system.rarities", value ? [value] : []);
    foundry.utils.deleteProperty?.(data, "system.rarity");
  } else {
    foundry.utils.setProperty(data, "system.rarity", value);
  }
  return data;
}

export function getProperties(entry) {
  const raw = getProperty(entry, "system.properties", []);
  if (Array.isArray(raw)) return raw.map(String);
  if (raw instanceof Set) return [...raw].map(String);
  if (raw && typeof raw === "object") return Object.keys(raw).filter(key => raw[key]);
  return [];
}


const ITEM_SUBTYPE_LABELS = Object.freeze({
  simpleM: "Simple Melee Weapon", simpleR: "Simple Ranged Weapon",
  martialM: "Martial Melee Weapon", martialR: "Martial Ranged Weapon",
  light: "Light Armor", medium: "Medium Armor", heavy: "Heavy Armor", shield: "Shield",
  ammo: "Ammunition", trinket: "Adventuring Gear", tool: "Tool"
});

const WEAPON_PROPERTY_LABELS = Object.freeze({
  amm: "Ammunition", fin: "Finesse", hvy: "Heavy", lgt: "Light", lod: "Loading",
  rch: "Reach", rel: "Reload", ret: "Returning", spc: "Special", thr: "Thrown",
  two: "Two-Handed", ver: "Versatile"
});

function titleCase(value) {
  return String(value ?? "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, letter => letter.toUpperCase());
}

export function publicDescriptionHtml(html) {
  const source = String(html ?? "").trim();
  if (!source) return "";
  return source
    .replace(/<section\b[^>]*class=["'][^"']*\bsecret\b[^"']*["'][^>]*>[\s\S]*?<\/section>/gi, "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .trim();
}

function damageFormula(part) {
  const number = Number(part?.number ?? 0);
  const denomination = Number(part?.denomination ?? 0);
  if (!(number > 0) || !(denomination > 0)) return "";
  const types = Array.isArray(part?.types) ? part.types.filter(Boolean).map(titleCase) : [];
  return `${number}d${denomination}${types.length ? ` ${types.join("/")}` : ""}`;
}

export function mechanicalDescriptionHtml(entry) {
  if (!entry) return "";
  const type = String(entry.type ?? "");
  const subtype = String(getProperty(entry, "system.type.value", ""));
  const typeLabel = ITEM_SUBTYPE_LABELS[subtype] ?? titleCase(subtype || type || "Item");
  const weightValue = Number(getProperty(entry, "system.weight.value", 0));
  const weightUnits = String(getProperty(entry, "system.weight.units", "lb") || "lb");

  if (type === "weapon") {
    const baseDamage = damageFormula(getProperty(entry, "system.damage.base", null));
    const versatile = damageFormula(getProperty(entry, "system.damage.versatile", null));
    const mastery = String(getProperty(entry, "system.mastery", "") || "");
    const properties = getProperties(entry)
      .map(property => WEAPON_PROPERTY_LABELS[property] ?? titleCase(property))
      .filter(Boolean);
    const range = Number(getProperty(entry, "system.range.value", 0));
    const longRange = Number(getProperty(entry, "system.range.long", 0));
    const pieces = [];
    if (baseDamage) pieces.push(`<strong>Damage:</strong> ${escapeHtml(baseDamage)}.`);
    if (versatile) pieces.push(`<strong>Versatile:</strong> ${escapeHtml(versatile)}.`);
    if (range > 0) pieces.push(`<strong>Range:</strong> ${range}${longRange > range ? `/${longRange}` : ""} ft.`);
    if (mastery) pieces.push(`<strong>Mastery:</strong> ${escapeHtml(titleCase(mastery))}.`);
    if (properties.length) pieces.push(`<strong>Properties:</strong> ${escapeHtml(properties.join(", "))}.`);
    if (weightValue > 0) pieces.push(`<strong>Weight:</strong> ${weightValue} ${escapeHtml(weightUnits)}.`);
    return `<p><strong>${escapeHtml(typeLabel)}.</strong>${pieces.length ? ` ${pieces.join(" ")}` : ""}</p>`;
  }

  if (type === "equipment") {
    const armorValue = Number(getProperty(entry, "system.armor.value", 0));
    const dex = Number(getProperty(entry, "system.armor.dex", 0));
    const strength = Number(getProperty(entry, "system.strength", 0));
    const properties = getProperties(entry);
    const pieces = [];
    if (armorValue > 0) {
      const armorLabel = subtype === "shield" ? `+${armorValue} AC` : `AC ${armorValue}${dex > 0 ? ` + Dex (max ${dex})` : ""}`;
      pieces.push(`<strong>Armor Class:</strong> ${escapeHtml(armorLabel)}.`);
    }
    if (strength > 0) pieces.push(`<strong>Strength:</strong> ${strength} required.`);
    if (properties.includes("stealthDisadvantage")) pieces.push("<strong>Stealth:</strong> Disadvantage.");
    if (weightValue > 0) pieces.push(`<strong>Weight:</strong> ${weightValue} ${escapeHtml(weightUnits)}.`);
    return `<p><strong>${escapeHtml(typeLabel)}.</strong>${pieces.length ? ` ${pieces.join(" ")}` : ""}</p>`;
  }

  const pieces = [];
  if (weightValue > 0) pieces.push(`<strong>Weight:</strong> ${weightValue} ${escapeHtml(weightUnits)}.`);
  const capacity = Number(getProperty(entry, "system.capacity.weight.value", 0));
  const capacityUnits = String(getProperty(entry, "system.capacity.weight.units", "lb") || "lb");
  if (capacity > 0) pieces.push(`<strong>Capacity:</strong> ${capacity} ${escapeHtml(capacityUnits)}.`);
  return `<p><strong>${escapeHtml(typeLabel)}.</strong>${pieces.length ? ` ${pieces.join(" ")}` : ""}</p>`;
}

export function catalogDescriptionHtml(entry) {
  const explicit = publicDescriptionHtml(getProperty(entry, "system.description.value", ""));
  if (explicit) return explicit;
  return mechanicalDescriptionHtml(entry);
}

export function weaponClass(entry) {
  const subtype = normalizeText(getProperty(entry, "system.type.value", ""));
  if (/martial|mar/.test(subtype)) return "martial";
  if (/simple|sim/.test(subtype)) return "simple";
  const baseItem = normalizeText(getProperty(entry, "system.type.baseItem", ""));
  const name = normalizeText(entry.name);
  const text = `${name} ${baseItem}`;
  const martialNames = /\b(battleaxe|flail|glaive|greataxe|greatsword|halberd|lance|longbow|longsword|maul|morningstar|pike|rapier|scimitar|shortsword|sword|trident|war pick|warhammer|whip|hand crossbow|heavy crossbow|blowgun|oathbow|holy avenger|luck blade|defender|vorpal)\b/;
  if (martialNames.test(text)) return "martial";
  const simpleNames = /\b(club|dagger|greatclub|handaxe|javelin|light hammer|mace|quarterstaff|sickle|spear|light crossbow|dart|shortbow|sling)\b/;
  if (simpleNames.test(text)) return "simple";
  return "";
}
