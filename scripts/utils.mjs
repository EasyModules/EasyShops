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

export function getProperties(entry) {
  const raw = getProperty(entry, "system.properties", []);
  if (Array.isArray(raw)) return raw.map(String);
  if (raw instanceof Set) return [...raw].map(String);
  if (raw && typeof raw === "object") return Object.keys(raw).filter(key => raw[key]);
  return [];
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
  // Generic magic-weapon documents can legally represent either class. They are
  // exposed through both stock categories instead of being mislabeled as simple.
  return "";
}
