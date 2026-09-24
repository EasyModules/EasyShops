import { MODULE_ID } from "./constants.mjs";
import { getPrimaryRarity } from "./utils.mjs";

const RARITY_UI = Object.freeze({
  mundane: { label: "MUNDANE", className: "mundane" },
  common: { label: "COMMON", className: "common" },
  uncommon: { label: "UNCOMMON", className: "uncommon" },
  rare: { label: "RARE", className: "rare" },
  veryRare: { label: "VERY RARE", className: "veryRare" },
  legendary: { label: "LEGENDARY", className: "legendary" },
  artifact: { label: "ARTIFACT", className: "artifact" }
});

const RARITY_FILTER_OPTIONS = Object.freeze([
  ["all", "All Rarities"],
  ["mundane", "Mundane"],
  ["common", "Common"],
  ["uncommon", "Uncommon"],
  ["rare", "Rare"],
  ["veryRare", "Very Rare"],
  ["legendary", "Legendary"],
  ["artifact", "Artifact"]
]);

function actorForItem(item) {
  const parent = item?.parent;
  if (parent?.documentName === "Actor" || parent?.items) return parent;
  return null;
}

function isEasyShopsMerchant(item) {
  const actor = actorForItem(item);
  if (!actor) return false;
  return Boolean(
    actor.getFlag?.(MODULE_ID, "merchantMode")
    || actor.getFlag?.(MODULE_ID, "shop")
    || actor.getFlag?.(MODULE_ID, "catalogShop")
  );
}

function normalizeRarity(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  const compact = raw.replace(/[\s_-]+/g, "").toLowerCase();
  if (compact === "veryrare") return "veryRare";
  return Object.keys(RARITY_UI).find(key => key.toLowerCase() === compact) ?? raw;
}

function rarityForItem(item) {
  return normalizeRarity(getPrimaryRarity(item));
}

const SOURCE_ITEM_CACHE = new Map();

function normalizeAttunement(value) {
  if (value === null || value === undefined || value === "") return "";

  const raw = String(value).trim().toLowerCase();
  if (raw === "required" || raw === "optional") return raw;

  // Legacy dnd5e stored attunement as numeric states. Any positive source
  // value means the item carries an attunement requirement for shop display.
  const numeric = Number(value);
  if (Number.isFinite(numeric) && numeric > 0) return "required";

  return "";
}

async function sourceItemForMerchantItem(item) {
  const sourceUuid = item?.getFlag?.(MODULE_ID, "sourceUuid");
  if (!sourceUuid) return null;

  if (!SOURCE_ITEM_CACHE.has(sourceUuid)) {
    SOURCE_ITEM_CACHE.set(sourceUuid, (async () => {
      try {
        return await fromUuid(sourceUuid);
      } catch (error) {
        console.warn(`${MODULE_ID} | Could not resolve merchant source item for attunement UI`, sourceUuid, error);
        return null;
      }
    })());
  }

  return SOURCE_ITEM_CACHE.get(sourceUuid);
}

async function decorateAttunement(row, item) {
  const nameContainer = row?.querySelector?.(".item-piles-name-container");
  const nameElement = nameContainer?.querySelector?.(":scope > span:first-child");
  if (!nameElement) return;

  const source = await sourceItemForMerchantItem(item);
  if (!row.isConnected || !nameElement.isConnected) return;

  const attunement = normalizeAttunement(
    foundry.utils.getProperty(source, "system.attunement")
  );

  let badge = nameElement.querySelector(":scope > .es-ip-attunement-inline");
  if (!attunement) {
    badge?.remove();
    return;
  }

  if (!badge) {
    badge = document.createElement("span");
    badge.className = "es-ip-attunement-inline";
    badge.innerHTML = '<i class="fas fa-link" aria-hidden="true"></i>';
    nameElement.append(badge);
  }

  const tooltip = attunement === "optional" ? "Optional Attunement" : "Requires Attunement";
  badge.dataset.tooltip = tooltip;
  badge.setAttribute("aria-label", tooltip);
}

function knownRarityTexts(rarity, ui) {
  const values = new Set([
    rarity,
    ui?.label,
    ui?.label?.replace(/\s+/g, ""),
    `DND5E.ItemRarity${ui?.label?.replace(/\s+/g, "") ?? ""}`,
    `DND5E.ITEM.Rarity.${ui?.label?.replace(/\s+/g, "") ?? ""}`
  ].filter(Boolean).map(value => String(value).trim().toLowerCase()));

  for (const key of [
    `DND5E.ItemRarity${ui?.label?.replace(/\s+/g, "") ?? ""}`,
    `DND5E.ITEM.Rarity.${ui?.label?.split(" ").map(part => part[0] + part.slice(1).toLowerCase()).join("") ?? ""}`
  ]) {
    const localized = game.i18n?.localize?.(key);
    if (localized && localized !== key) values.add(String(localized).trim().toLowerCase());
  }
  return values;
}

function merchantHeaders(list) {
  return list ? [...list.querySelectorAll(":scope > .item-piles-item-list-header")] : [];
}

function merchantHeader(list) {
  return merchantHeaders(list)[0] ?? null;
}

function nativeHeaderCells(list) {
  const header = merchantHeader(list);
  if (!header) return [];
  return [...header.children];
}

function nativeColumnIndex(list, label) {
  const wanted = String(label ?? "").trim().toLowerCase();
  return nativeHeaderCells(list).findIndex(cell =>
    String(cell.textContent ?? "").trim().toLowerCase() === wanted
  );
}

function columnCell(row, label) {
  const list = row.closest(".item-piles-items-list");
  const nativeIndex = nativeColumnIndex(list, label);
  if (nativeIndex < 0) return null;
  return row.children?.[nativeIndex] ?? null;
}

function rarityColumnSpan(row) {
  const cell = columnCell(row, "rarity");
  if (!cell) return null;
  return cell.matches?.("span") ? cell : cell.querySelector?.("span");
}

function findExistingRaritySpan(row, rarity, ui) {
  // Item Piles renders the merchant header and every item row from the same
  // column array, so the header gives us a stable index even when dnd5e 6
  // leaves the legacy system.rarity column empty.
  const byHeader = rarityColumnSpan(row);
  if (byHeader) return byHeader;

  const candidates = knownRarityTexts(rarity, ui);
  for (const span of row.querySelectorAll("span")) {
    if (span.closest(".item-piles-name-container")) continue;
    if (span.closest(".sidebar-buttons")) continue;
    const text = String(span.textContent ?? "").trim().toLowerCase();
    if (text && candidates.has(text)) return span;
    if (text.startsWith("dnd5e.itemrarity") || text.startsWith("dnd5e.item.rarity")) return span;
  }
  return null;
}

function ensureInlineRarity(row, rarity, ui) {
  const nameContainer = row.querySelector(".item-piles-name-container");
  if (!nameContainer) return;
  let badge = nameContainer.querySelector(":scope > .es-ip-rarity-inline");
  if (!badge) {
    badge = document.createElement("span");
    badge.className = "es-ip-rarity es-ip-rarity-inline";
    nameContainer.append(badge);
  }
  badge.textContent = ui.label;
  badge.dataset.rarity = rarity;
  for (const key of Object.keys(RARITY_UI)) badge.classList.remove(`es-ip-rarity-${RARITY_UI[key].className}`);
  badge.classList.add(`es-ip-rarity-${ui.className}`);
}

function decorateRarity(row, item) {
  const rarity = rarityForItem(item) || "mundane";
  row.dataset.easyShopsRarity = rarity;
  row.classList.add("es-ip-merchant-row");

  const ui = RARITY_UI[rarity];
  if (!ui) return;

  const existing = findExistingRaritySpan(row, rarity, ui);
  if (existing) {
    existing.textContent = ui.label;
    existing.classList.add("es-ip-rarity", `es-ip-rarity-${ui.className}`);
    existing.parentElement?.classList.add("es-ip-rarity-cell");
    row.querySelector(".es-ip-rarity-inline")?.remove();
    return;
  }

  // dnd5e 6 stores rarity in system.rarities while the current Item Piles
  // D&D5e bridge still reads system.rarity. If the native column is blank,
  // keep rarity visible beside the item name instead of depending on that path.
  ensureInlineRarity(row, rarity, ui);
}

function applyRarityFilter(list) {
  if (!list) return;
  const selected = list.dataset.easyShopsRarityFilter || "all";
  for (const row of list.querySelectorAll(".item-piles-item-row[data-easy-shops-rarity]")) {
    const hidden = selected !== "all" && row.dataset.easyShopsRarity !== selected;
    row.classList.toggle("es-ip-rarity-filtered", hidden);
  }
}

function ensureRarityFilter(row) {
  const list = row.closest(".item-piles-items-list");
  if (!list) return;
  const controls = list.previousElementSibling;
  if (!controls?.classList?.contains("item-piles-flexrow")) return;

  let wrapper = controls.querySelector(":scope > .es-ip-rarity-filter-wrap");
  if (!wrapper) {
    wrapper = document.createElement("label");
    wrapper.className = "es-ip-rarity-filter-wrap";
    wrapper.setAttribute("data-tooltip", "Filter by item rarity");

    const icon = document.createElement("i");
    icon.className = "fas fa-gem";
    wrapper.append(icon);

    const select = document.createElement("select");
    select.className = "es-ip-rarity-filter";
    select.setAttribute("aria-label", "Filter by item rarity");
    for (const [value, label] of RARITY_FILTER_OPTIONS) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      select.append(option);
    }
    select.value = list.dataset.easyShopsRarityFilter || "all";
    select.addEventListener("change", () => {
      list.dataset.easyShopsRarityFilter = select.value || "all";
      applyRarityFilter(list);
    });
    wrapper.append(select);

    const selects = [...controls.querySelectorAll(":scope > select")];
    const sortSelect = selects.at(-1) ?? null;
    controls.insertBefore(wrapper, sortSelect);
  }

  applyRarityFilter(list);
}

function enhanceMerchantRow(element, item) {
  if (!element?.querySelector || !isEasyShopsMerchant(item)) return;
  const row = element.matches?.(".item-piles-item-row") ? element : element.closest?.(".item-piles-item-row");
  if (!row) return;

  decorateRarity(row, item);
  ensureRarityFilter(row);
  void decorateAttunement(row, item);
}

export function registerMerchantUiHooks() {
  Hooks.on("item-piles-renderMerchantItem", (element, item) => {
    enhanceMerchantRow(element, item);
    // Custom columns and sidebar controls are separate Svelte children. One
    // animation frame lets them finish mounting before we replace the legacy
    // rarity localization or insert the filter control.
    requestAnimationFrame(() => enhanceMerchantRow(element, item));
  });
}

export const __merchantUiTest = Object.freeze({ normalizeRarity, normalizeAttunement });
