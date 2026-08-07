import {
  MAGIC_MODES,
  MARKET_PROFILES,
  MODULE_ID,
  OFFICIAL_SRD_PACKS,
  SETTINGS_TEMPLATE,
  RARITY_LABEL,
  RARITY_RANK,
  SHOP_PROFILES,
  STOCK_CATEGORIES,
  TEMPLATE
} from "./constants.mjs";
import {
  effectivePriceCap,
  effectiveRarityCap,
  eligibleEntries,
  generateInventory,
  isItemEligible,
  magicRatio,
  maxScrollLevel,
  rerollStockEntry
} from "./generator.mjs";
import { applyMerchant, sourceDataForStockEntry } from "./merchant.mjs";
import { buildCatalog, clearCatalogCache } from "./catalog.mjs";
import {
  defaultCategoriesForProfiles,
  defaultSelectedPacks,
  detectPartyLevel,
  migrateConfiguration,
  profileSummary,
  readSavedConfiguration,
  saveSourcePacks,
  selectedProfiles
} from "./state.mjs";
import { clamp, escapeHtml, formatGp } from "./utils.mjs";

export function createDefaultShopName(token, profileIds) {
  const owner = String(token?.name ?? token?.actor?.name ?? "Merchant").trim();
  const profiles = (Array.isArray(profileIds) ? profileIds : [profileIds]).filter(Boolean);
  if (profiles.length > 1) return `${owner}'s Emporium`;
  const suffix = ({
    general: "Trading Post",
    blacksmith: "Forge",
    blackMarket: "Black Market",
    herbalist: "Herbal Remedies",
    arcane: "Arcane Emporium",
    artifacts: "Magic Shop",
    jeweler: "Jewelry House",
    temple: "Temple Supplies",
    hunter: "Outfitter",
    luxury: "Artifact Gallery",
    caravan: "Traveling Caravan",
    tavern: "Tavern & Inn"
  })[profiles[0]] ?? "Shop";
  return `${owner}'s ${suffix}`;
}

export class ShopBuilderApplication extends Application {
  constructor(token, catalog, options = {}) {
    super(options);
    this.token = token;
    this.catalog = catalog;
    const detected = detectPartyLevel();
    const saved = readSavedConfiguration();
    const existingRaw = token.actor?.getFlag(MODULE_ID, "shop") ?? token.document?.getFlag(MODULE_ID, "shop") ?? {};
    const existingShop = migrateConfiguration(existingRaw);
    // Source settings are authoritative whenever the builder opens. Actor flags no longer
    // override the world configuration, preventing the two source lists from drifting apart.
    const selectedPacks = defaultSelectedPacks(catalog);
    const base = Object.keys(existingRaw).length ? existingShop : saved;

    this.shopState = migrateConfiguration({
      ...saved,
      ...base,
      partyLevel: existingRaw.partyLevel ?? detected.level,
      selectedPacks,
      // These are deliberate per-session defaults, not persistent shop preferences.
      magicMode: "mixed",
      customerPrice: 1,
      buybackPrice: 0.5,
      shopName: existingRaw.shopName ?? createDefaultShopName(token, base.profiles),
      detectionCount: detected.count
    });
    this._lastAutoName = createDefaultShopName(token, this.shopState.profiles);
    if (!existingRaw.shopName) this.shopState.shopName = this._lastAutoName;
    this.stock = [];
    this.dirty = false;
    this.busy = false;
    this.generateStock();
  }

  static get defaultOptions() {
    return foundry.utils.mergeObject(super.defaultOptions, {
      id: "easy-shops-builder",
      title: "EasyShops — Merchant Builder",
      template: TEMPLATE,
      classes: ["easy-shops-window"],
      width: Math.min(1220, window.innerWidth - 50),
      height: Math.min(860, window.innerHeight - 70),
      resizable: true,
      minimizable: true,
      popOut: true
    });
  }

  generateStock() {
    this.stock = generateInventory(this.catalog, this.shopState, this.stock);
    this.dirty = false;
  }

  getData() {
    const market = MARKET_PROFILES[this.shopState.market];
    const selectedSet = new Set(this.shopState.selectedPacks);
    const sourceCount = eligibleEntries(this.catalog, this.shopState).length;
    const rarityCap = effectiveRarityCap(this.shopState);
    const magicCount = this.stock.filter(item => item.isMagic).length;
    const scrollCount = this.stock.filter(item => item.isVirtualScroll).length;
    const profiles = selectedProfiles(this.shopState);
    const profileDescription = profiles.length
      ? profiles.map(profile => profile.description).join(" ")
      : "No specialty filter is active. Enabled stock categories fully define this merchant.";

    return {
      tokenName: this.token.name,
      tokenImg: this.token.document?.texture?.src ?? this.token.actor?.img ?? "icons/svg/mystery-man.svg",
      actorName: this.token.actor?.name ?? this.token.name,
      state: this.shopState,
      market,
      profileLabel: profileSummary(this.shopState),
      profileDescription,
      profiles: Object.values(SHOP_PROFILES).map(entry => ({ ...entry, selected: this.shopState.profiles.includes(entry.id) })),
      categories: Object.values(STOCK_CATEGORIES).map(entry => ({
        ...entry,
        selected: this.shopState.enabledCategories.includes(entry.id),
        unavailable: Boolean(entry.requiresMagic && this.shopState.magicMode === "none")
      })),
      magicModes: Object.values(MAGIC_MODES).map(entry => ({ ...entry, selected: entry.id === this.shopState.magicMode })),
      magicMode: MAGIC_MODES[this.shopState.magicMode],
      markets: Object.values(MARKET_PROFILES).map(entry => ({ ...entry, selected: entry.id === this.shopState.market })),
      packs: this.catalog.packs.map(pack => ({
        id: pack.id,
        label: pack.label,
        packageName: pack.packageName,
        packageType: pack.packageType,
        compatibleCount: pack.compatibleCount,
        spellCount: pack.spellCount,
        officialDefault: OFFICIAL_SRD_PACKS.includes(pack.id),
        selected: selectedSet.has(pack.id)
      })),
      stock: this.stock.map(item => ({
        ...item,
        priceLabel: formatGp(item.priceGp),
        priceBasisLabel: Number(item.priceQuantity ?? 1) > 1 ? `per ${item.priceQuantity}` : "",
        quantityStep: Math.max(1, Number(item.priceQuantity ?? 1) || 1),
        quantityMin: Math.max(1, Number(item.priceQuantity ?? 1) || 1),
        rarityClass: `es-rarity-${item.rarity || "mundane"}`,
        sourceLabel: item.isVirtualScroll
          ? `${item.packLabel} · level ${item.spellLevel}${item.sourceRules ? ` · ${item.sourceRules}` : ""}`
          : item.isVirtualEnchantment
            ? `${item.packLabel} · materialized +${item.enchantmentBonus}${item.sourceRules ? ` · ${item.sourceRules}` : ""}`
            : `${item.packLabel}${item.sourceRules ? ` · ${item.sourceRules}` : ""}${item.priceEstimated ? " · estimated price" : ""}`
      })),
      stockCount: this.stock.length,
      magicCount,
      mundaneCount: this.stock.length - magicCount,
      scrollCount,
      sourceCount,
      selectedPackCount: selectedSet.size,
      selectedProfileCount: this.shopState.profiles.length,
      selectedCategoryCount: this.shopState.enabledCategories.length,
      customerPricePercent: Math.round(this.shopState.customerPrice * 100),
      buybackPricePercent: Math.round(this.shopState.buybackPrice * 100),
      rarityCapLabel: RARITY_LABEL[Object.keys(RARITY_RANK).find(key => RARITY_RANK[key] === rarityCap) ?? ""] ?? "Mundane",
      priceCapLabel: formatGp(effectivePriceCap(this.shopState)),
      magicRatioLabel: this.shopState.magicMode === "none" ? "None" : this.shopState.magicMode === "only" ? "100%" : `${Math.round(magicRatio(this.shopState) * 100)}%`,
      scrollLevelLabel: `0–${maxScrollLevel(this.shopState)}`,
      partyDetectionLabel: this.shopState.detectionCount
        ? `Detected from ${this.shopState.detectionCount} player character${this.shopState.detectionCount === 1 ? "" : "s"}`
        : "No assigned characters detected — editable manually",
      dirty: this.dirty,
      busy: this.busy,
      isExistingMerchant: Boolean(game.itempiles?.API?.isItemPileMerchant?.(this.token.document ?? this.token))
    };
  }

  captureViewState() {
    const root = this.element?.[0] ?? this.element;
    if (!root?.querySelector) return;
    this._pendingViewState = {
      sidebar: root.querySelector(".es-sidebar")?.scrollTop ?? 0,
      stock: root.querySelector(".es-stock-body")?.scrollTop ?? 0,
      sourcesOpen: Boolean(root.querySelector(".es-sources-panel details")?.open)
    };
  }

  renderStable() {
    this.captureViewState();
    return this.render(false);
  }

  async _render(force = false, options = {}) {
    await super._render(force, options);
    const view = this._pendingViewState;
    this._pendingViewState = null;
    if (!view) return;
    requestAnimationFrame(() => {
      const root = this.element?.[0] ?? this.element;
      const sidebar = root?.querySelector?.(".es-sidebar");
      const stock = root?.querySelector?.(".es-stock-body");
      const details = root?.querySelector?.(".es-sources-panel details");
      if (sidebar) sidebar.scrollTop = view.sidebar;
      if (stock) stock.scrollTop = view.stock;
      if (details) details.open = view.sourcesOpen;
    });
  }

  async openStockItem(rowId) {
    const entry = this.stock.find(item => item.rowId === rowId);
    if (!entry) return;
    try {
      const data = await sourceDataForStockEntry(entry);
      if (!data) throw new Error("The source item could not be loaded.");
      delete data._id;
      data.name = entry.name || data.name;
      foundry.utils.setProperty(data, "system.price", { value: entry.priceGp, denomination: "gp" });
      foundry.utils.setProperty(data, "system.quantity", entry.quantity);
      const quantityForPricePath = game.itempiles?.API?.QUANTITY_FOR_PRICE_ATTRIBUTE
        ?? "flags.item-piles.system.quantityForPrice";
      foundry.utils.setProperty(data, quantityForPricePath, Math.max(1, Number(entry.priceQuantity ?? 1) || 1));
      const ItemClass = CONFIG.Item?.documentClass;
      if (!ItemClass?.create) throw new Error("The active system cannot create a temporary item preview.");
      const preview = await ItemClass.create(data, { temporary: true, renderSheet: false });
      preview?.sheet?.render(true);
    } catch (error) {
      console.error(`${MODULE_ID} | Could not preview stock item`, error);
      ui.notifications.error(error.message ?? "EasyShops could not open this item preview.");
    }
  }


  activateListeners(html) {
    super.activateListeners(html);

    html.find("[data-profile]").on("click", event => {
      this.readFormState(html[0]);
      const profileId = event.currentTarget.dataset.profile;
      if (!SHOP_PROFILES[profileId]) return;
      const selected = new Set(this.shopState.profiles);
      if (selected.has(profileId)) selected.delete(profileId);
      else selected.add(profileId);
      this.shopState.profiles = [...selected];
      if (!this.shopState.categoriesCustomized) this.shopState.enabledCategories = defaultCategoriesForProfiles(this.shopState.profiles);
      if (!this.shopState.shopName || this.shopState.shopName === this._lastAutoName) {
        this._lastAutoName = createDefaultShopName(this.token, this.shopState.profiles);
        this.shopState.shopName = this._lastAutoName;
      }
      this.dirty = true;
      this.renderStable();
    });

    html.find("[data-category]").on("click", event => {
      this.readFormState(html[0]);
      const categoryId = event.currentTarget.dataset.category;
      if (!STOCK_CATEGORIES[categoryId]) return;
      const selected = new Set(this.shopState.enabledCategories);
      if (selected.has(categoryId)) {
        if (selected.size === 1) return ui.notifications.warn("Keep at least one stock category enabled.");
        selected.delete(categoryId);
      } else selected.add(categoryId);
      this.shopState.enabledCategories = [...selected];
      this.shopState.categoriesCustomized = true;
      this.dirty = true;
      this.renderStable();
    });

    html.find("[data-action='profile-category-defaults']").on("click", () => {
      this.shopState.enabledCategories = defaultCategoriesForProfiles(this.shopState.profiles);
      this.shopState.categoriesCustomized = false;
      this.stock = this.stock.filter(item => item.locked && isItemEligible(item, this.shopState));
      this.dirty = true;
      this.renderStable();
    });

    html.find("[data-magic-mode]").on("click", event => {
      this.readFormState(html[0]);
      const mode = event.currentTarget.dataset.magicMode;
      if (!MAGIC_MODES[mode]) return;
      this.shopState.magicMode = mode;
      if (mode === "none") this.stock = this.stock.filter(item => !item.isMagic);
      if (mode === "only") this.stock = this.stock.filter(item => item.isMagic);
      this.dirty = true;
      this.renderStable();
    });

    html.find("[data-market]").on("click", event => {
      const market = event.currentTarget.dataset.market;
      if (!MARKET_PROFILES[market]) return;
      this.readFormState(html[0]);
      this.shopState.market = market;
      this.shopState.stockCount = MARKET_PROFILES[market].stock;
      this.dirty = true;
      this.renderStable();
    });

    const syncSidebarState = () => {
      this.readFormState(html[0]);
      this.dirty = true;
      const levelOutput = html[0].querySelector("[data-level-output]");
      if (levelOutput) levelOutput.textContent = String(this.shopState.partyLevel);
      const stockOutput = html[0].querySelector("[data-stock-output]");
      if (stockOutput) stockOutput.textContent = String(this.shopState.stockCount);
      const sourceSummary = html[0].querySelector(".es-sources-panel summary small");
      if (sourceSummary) sourceSummary.textContent = `${this.shopState.selectedPacks.length} selected`;
      const generateLabel = html[0].querySelector("[data-action='generate'] span");
      if (generateLabel) generateLabel.textContent = "Apply settings & reroll";
    };
    html.find(".es-sidebar input, .es-sidebar select").on("change", syncSidebarState);
    html.find("input[type='range'][name='partyLevel'], input[type='range'][name='stockCount']").on("input", syncSidebarState);

    html.find("[data-action='detect-level']").on("click", () => {
      const detected = detectPartyLevel();
      this.shopState.partyLevel = detected.level;
      this.shopState.detectionCount = detected.count;
      this.dirty = true;
      this.renderStable();
    });

    html.find("[data-action='select-all-packs']").on("click", () => {
      this.shopState.selectedPacks = this.catalog.packs.map(pack => pack.id);
      this.dirty = true;
      this.renderStable();
    });

    html.find("[data-action='clear-packs']").on("click", () => {
      this.shopState.selectedPacks = [];
      this.stock = [];
      this.dirty = true;
      this.renderStable();
    });

    html.find("[data-action='generate']").on("click", () => {
      this.readFormState(html[0]);
      if (!this.shopState.selectedPacks.length) return ui.notifications.warn("Select at least one Item compendium source.");
      if (!this.shopState.enabledCategories.length) return ui.notifications.warn("Enable at least one stock category.");
      this.generateStock();
      if (!this.stock.length) ui.notifications.warn("No compatible item matched these settings. Try a larger market, higher level, more categories, or more sources.");
      this.renderStable();
    });

    html.find("[data-action='open-item']").on("click", event => this.openStockItem(event.currentTarget.dataset.rowId));

    html.find("[data-action='reroll-item']").on("click", event => {
      this.readFormState(html[0]);
      this.stock = rerollStockEntry(this.catalog, this.shopState, this.stock, event.currentTarget.dataset.rowId);
      this.renderStable();
    });

    html.find("[data-action='toggle-lock']").on("click", event => {
      const item = this.stock.find(entry => entry.rowId === event.currentTarget.dataset.rowId);
      if (item) item.locked = !item.locked;
      this.renderStable();
    });

    html.find("[data-action='remove-item']").on("click", event => {
      this.stock = this.stock.filter(entry => entry.rowId !== event.currentTarget.dataset.rowId);
      this.renderStable();
    });

    html.find("[data-price]").on("change", event => {
      const item = this.stock.find(entry => entry.rowId === event.currentTarget.dataset.price);
      if (!item) return;
      const value = Math.max(0, Number(event.currentTarget.value) || 0);
      item.priceGp = Math.round(value * 100) / 100;
      item.priceLabel = formatGp(item.priceGp);
      item.priceEstimated = false;
      item.priceCustomized = true;
    });

    html.find("[data-quantity]").on("change", event => {
      const item = this.stock.find(entry => entry.rowId === event.currentTarget.dataset.quantity);
      if (!item) return;
      const step = Math.max(1, Number(item.priceQuantity ?? 1) || 1);
      const requested = clamp(event.currentTarget.value, step, 999);
      item.quantity = Math.max(step, Math.round(requested / step) * step);
      event.currentTarget.value = item.quantity;
    });

    html.find("[data-action='apply']").on("click", async event => {
      if (this.busy) return;
      this.readFormState(html[0]);
      if (!this.shopState.selectedPacks.length) return ui.notifications.warn("Select at least one Item compendium source.");
      if (!this.shopState.enabledCategories.length) return ui.notifications.warn("Enable at least one stock category.");
      if (!this.stock.length) return ui.notifications.warn("Generate a stock preview first.");
      this.busy = true;
      event.currentTarget.disabled = true;
      let applied = false;
      try {
        await applyMerchant(this.token, this.shopState, this.stock);
        this.dirty = false;
        applied = true;
      } catch (error) {
        console.error(`${MODULE_ID} | Could not create merchant`, error);
        ui.notifications.error(error.message ?? "EasyShops could not create the merchant.");
      } finally {
        this.busy = false;
        event.currentTarget.disabled = false;
        if (applied) {
          const label = event.currentTarget.querySelector("span");
          if (label) label.textContent = "Refresh Merchant";
        }
      }
    });
  }

  readFormState(root) {
    const form = root?.matches?.("form") ? root : root?.querySelector?.("form");
    if (!form) return;
    const data = new FormData(form);
    this.shopState.shopName = String(data.get("shopName") ?? this.shopState.shopName).trim()
      || createDefaultShopName(this.token, this.shopState.profiles);
    this.shopState.partyLevel = clamp(data.get("partyLevel") ?? this.shopState.partyLevel, 1, 20);
    this.shopState.stockCount = clamp(data.get("stockCount") ?? this.shopState.stockCount, 6, 60);
    this.shopState.randomSpellScrolls = data.get("randomSpellScrolls") === "on";
    this.shopState.customerPrice = clamp(Number(data.get("customerPrice") ?? 100) / 100, 0, 5);
    this.shopState.buybackPrice = clamp(Number(data.get("buybackPrice") ?? 50) / 100, 0, 5);
    this.shopState.tokenShopName = data.get("tokenShopName") === "on";
    this.shopState.selectedPacks = [...form.querySelectorAll("input[name='sourcePacks']:checked")].map(input => input.value);
  }
}

let sourceConfigurationApplication = null;

function sourcePackView(pack, selectedSet) {
  const isOfficial = OFFICIAL_SRD_PACKS.includes(pack.id);
  const packageLabel = pack.packageType === "system" ? "System" : "Module";
  return {
    ...pack,
    selected: selectedSet.has(pack.id),
    isOfficial,
    packageLabel,
    searchText: `${pack.label} ${pack.id} ${pack.packageName ?? ""} ${packageLabel}`.toLowerCase(),
    goodsLabel: `${pack.compatibleCount} good${pack.compatibleCount === 1 ? "" : "s"}`,
    spellsLabel: `${pack.spellCount} spell${pack.spellCount === 1 ? "" : "s"}`
  };
}

export class SourceConfigurationApplication extends FormApplication {
  constructor(catalog = null, options = {}) {
    if (catalog && !Array.isArray(catalog.packs)) {
      options = catalog;
      catalog = null;
    }
    super(options);
    this.catalog = catalog;
    this._busy = false;
    this._draftSelection = null;
  }

  static get defaultOptions() {
    return foundry.utils.mergeObject(super.defaultOptions, {
      id: "easy-shops-settings",
      title: "EasyShops — Configuration",
      template: SETTINGS_TEMPLATE,
      classes: ["easy-shops-settings-window"],
      width: Math.min(780, window.innerWidth - 70),
      height: Math.min(790, window.innerHeight - 90),
      resizable: true,
      minimizable: true,
      popOut: true,
      closeOnSubmit: false,
      submitOnChange: false,
      submitOnClose: false
    });
  }

  async ensureCatalog({ force = false } = {}) {
    if (force) {
      clearCatalogCache();
      this.catalog = null;
    }
    this.catalog ??= await buildCatalog({ force });
    return this.catalog;
  }

  async getData() {
    const catalog = await this.ensureCatalog();
    const available = new Set(catalog.packs.map(pack => pack.id));
    const selectedSet = new Set((this._draftSelection ?? defaultSelectedPacks(catalog)).filter(id => available.has(id)));
    const packs = catalog.packs.map(pack => sourcePackView(pack, selectedSet));
    const recommended = packs.filter(pack => pack.isOfficial);
    const systemSources = packs.filter(pack => !pack.isOfficial && pack.packageType === "system");
    const moduleSources = packs.filter(pack => !pack.isOfficial && pack.packageType !== "system");
    const selected = packs.filter(pack => pack.selected);

    return {
      recommended,
      systemSources,
      moduleSources,
      hasRecommended: recommended.length > 0,
      hasSystemSources: systemSources.length > 0,
      hasModuleSources: moduleSources.length > 0,
      packCount: packs.length,
      selectedCount: selected.length,
      selectedGoods: selected.reduce((sum, pack) => sum + Number(pack.compatibleCount || 0), 0),
      selectedSpells: selected.reduce((sum, pack) => sum + Number(pack.spellCount || 0), 0),
      busy: this._busy
    };
  }

  async _updateObject(_event, _formData) {
    // Persistence is explicit through the Save Settings button.
  }

  activateListeners(html) {
    super.activateListeners(html);
    const root = html?.[0] ?? html;
    if (!root?.querySelector) return;

    const allRows = () => [...root.querySelectorAll("[data-source-row]")];
    const allInputs = () => [...root.querySelectorAll("input[name='sourcePacks']")];
    const visibleInputs = () => allRows().filter(row => !row.hidden).map(row => row.querySelector("input[name='sourcePacks']")).filter(Boolean);

    const syncMetrics = () => {
      const selectedInputs = allInputs().filter(input => input.checked);
      const selectedRows = selectedInputs.map(input => input.closest("[data-source-row]")).filter(Boolean);
      const goods = selectedRows.reduce((sum, row) => sum + Number(row.dataset.goods || 0), 0);
      const spells = selectedRows.reduce((sum, row) => sum + Number(row.dataset.spells || 0), 0);
      const count = root.querySelector("[data-selected-count]");
      const goodsNode = root.querySelector("[data-selected-goods]");
      const spellsNode = root.querySelector("[data-selected-spells]");
      if (count) count.textContent = String(selectedInputs.length);
      if (goodsNode) goodsNode.textContent = String(goods);
      if (spellsNode) spellsNode.textContent = String(spells);
      for (const row of allRows()) row.classList.toggle("is-selected", Boolean(row.querySelector("input[name='sourcePacks']")?.checked));
    };

    const setChecked = (predicate, checked = true) => {
      for (const row of allRows()) {
        const input = row.querySelector("input[name='sourcePacks']");
        if (input && predicate(row, input)) input.checked = checked;
      }
      syncMetrics();
    };

    root.querySelector("[data-source-search]")?.addEventListener("input", event => {
      const query = String(event.currentTarget.value ?? "").trim().toLowerCase();
      let shown = 0;
      for (const row of allRows()) {
        const matches = !query || String(row.dataset.search ?? "").includes(query);
        row.hidden = !matches;
        if (matches) shown += 1;
      }
      const empty = root.querySelector("[data-search-empty]");
      if (empty) empty.hidden = shown > 0;
    });

    for (const input of allInputs()) input.addEventListener("change", syncMetrics);

    root.querySelector("[data-action='select-recommended']")?.addEventListener("click", () => {
      for (const input of allInputs()) input.checked = false;
      setChecked(row => row.dataset.official === "true", true);
    });
    root.querySelector("[data-action='select-system']")?.addEventListener("click", () => {
      for (const input of allInputs()) input.checked = false;
      setChecked(row => row.dataset.packageType === "system", true);
    });
    root.querySelector("[data-action='select-visible']")?.addEventListener("click", () => {
      for (const input of visibleInputs()) input.checked = true;
      syncMetrics();
    });
    root.querySelector("[data-action='clear-visible']")?.addEventListener("click", () => {
      for (const input of visibleInputs()) input.checked = false;
      syncMetrics();
    });
    root.querySelector("[data-action='restore-defaults']")?.addEventListener("click", () => {
      for (const input of allInputs()) input.checked = false;
      const officialRows = allRows().filter(row => row.dataset.official === "true");
      const fallbackRows = officialRows.length ? officialRows : allRows().filter(row => row.dataset.packageType === "system");
      for (const row of fallbackRows) {
        const input = row.querySelector("input[name='sourcePacks']");
        if (input) input.checked = true;
      }
      const search = root.querySelector("[data-source-search]");
      if (search) search.value = "";
      for (const row of allRows()) row.hidden = false;
      const empty = root.querySelector("[data-search-empty]");
      if (empty) empty.hidden = true;
      syncMetrics();
      ui.notifications.info("EasyShops default source choices restored in the form. Save Settings to apply them.");
    });

    root.querySelector("[data-action='rebuild-catalog']")?.addEventListener("click", async event => {
      if (this._busy) return;
      this._busy = true;
      event.currentTarget.disabled = true;
      try {
        this._draftSelection = allInputs().filter(input => input.checked).map(input => input.value);
        await this.ensureCatalog({ force: true });
        ui.notifications.info("EasyShops source index rebuilt.");
        await this.render(false);
      } catch (error) {
        console.error(`${MODULE_ID} | Could not rebuild source index`, error);
        ui.notifications.error(error.message ?? "EasyShops could not rebuild the source index.");
      } finally {
        this._busy = false;
      }
    });

    root.querySelector("[data-action='cancel-settings']")?.addEventListener("click", () => this.close());
    root.querySelector("[data-action='save-settings']")?.addEventListener("click", async event => {
      if (this._busy) return;
      const selected = allInputs().filter(input => input.checked).map(input => input.value);
      if (!selected.length) return ui.notifications.warn("Select at least one Item or Spell compendium source.");
      this._busy = true;
      event.currentTarget.disabled = true;
      try {
        await saveSourcePacks(selected);
        this._draftSelection = null;
        ui.notifications.info(`EasyShops default sources updated (${selected.length} compendium${selected.length === 1 ? "" : "s"}).`);
        await this.close();
      } catch (error) {
        console.error(`${MODULE_ID} | Could not save source configuration`, error);
        ui.notifications.error(error.message ?? "EasyShops could not save its configuration.");
        event.currentTarget.disabled = false;
      } finally {
        this._busy = false;
      }
    });

    syncMetrics();
  }
}

export async function openSourceConfiguration(catalog = null) {
  if (!game.user.isGM) return ui.notifications.warn("Only the GM can configure EasyShops.");
  if (sourceConfigurationApplication?.rendered) {
    sourceConfigurationApplication.bringToTop?.();
    return sourceConfigurationApplication;
  }
  sourceConfigurationApplication = new SourceConfigurationApplication(catalog);
  const originalClose = sourceConfigurationApplication.close.bind(sourceConfigurationApplication);
  sourceConfigurationApplication.close = async (...args) => {
    const result = await originalClose(...args);
    sourceConfigurationApplication = null;
    return result;
  };
  sourceConfigurationApplication.render(true);
  return sourceConfigurationApplication;
}
