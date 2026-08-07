import { ALLOWED_ITEM_TYPES, MARKET_PROFILES, MODULE_ID, SETTINGS, SHOP_CONFIGURATION_VERSION } from "./constants.mjs";
import { profileSummary, migrateConfiguration, saveSourcePacks } from "./state.mjs";
import { clamp, getProperty, unique } from "./utils.mjs";

function itemPileApi() {
  const api = game.itempiles?.API;
  if (!api) throw new Error("Item Piles is not ready. Confirm that Item Piles and Item Piles: D&D 5e are active.");
  return api;
}

function generatedItemsOnActor(actor) {
  return actor.items.filter(item => Boolean(item.getFlag(MODULE_ID, "generated")));
}

async function markExistingItemsNotForSale(actor, generatedIds = new Set()) {
  const updates = actor.items
    .filter(item => ALLOWED_ITEM_TYPES.has(item.type) && !generatedIds.has(item.id))
    .map(item => ({ _id: item.id, "flags.item-piles.item.notForSale": true }));
  if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
}

function replaceEnchantmentPlaceholder(value, current) {
  return typeof value === "string" ? value.replaceAll("{}", String(current ?? "")) : value;
}

function applyEnchantmentChange(data, change) {
  const key = String(change?.key ?? "");
  if (!key) return;
  const current = getProperty(data, key);
  const rawValue = replaceEnchantmentPlaceholder(change.value, current);
  const type = String(change.type ?? "override");

  if (key === "system.properties") {
    const properties = Array.isArray(current) ? [...current] : current instanceof Set ? [...current] : [];
    const additions = Array.isArray(rawValue) ? rawValue : [rawValue];
    foundry.utils.setProperty(data, key, unique([...properties, ...additions.filter(Boolean).map(String)]));
    return;
  }

  const numericValue = Number(rawValue);
  const currentNumber = Number(current ?? 0);
  if (type === "add" && Number.isFinite(numericValue) && Number.isFinite(currentNumber)) {
    foundry.utils.setProperty(data, key, currentNumber + numericValue);
    return;
  }
  if (type === "upgrade" && Number.isFinite(numericValue) && Number.isFinite(currentNumber)) {
    foundry.utils.setProperty(data, key, Math.max(currentNumber, numericValue));
    return;
  }
  if (type === "downgrade" && Number.isFinite(numericValue) && Number.isFinite(currentNumber)) {
    foundry.utils.setProperty(data, key, Math.min(currentNumber, numericValue));
    return;
  }
  if (type === "multiply" && Number.isFinite(numericValue) && Number.isFinite(currentNumber)) {
    foundry.utils.setProperty(data, key, currentNumber * numericValue);
    return;
  }
  foundry.utils.setProperty(data, key, rawValue);
}

async function materializeEnchantment(entry) {
  const [base, template] = await Promise.all([fromUuid(entry.baseUuid), fromUuid(entry.templateUuid)]);
  if (!base || !template) return null;
  const data = base.toObject();
  const effect = template.effects?.get?.(entry.effectId)
    ?? [...(template.effects ?? [])].find(candidate => candidate.id === entry.effectId);
  const changes = effect
    ? (getProperty(effect.toObject ? effect.toObject() : effect, "system.changes") ?? getProperty(effect, "changes") ?? [])
    : (entry.enchantmentChanges ?? []);
  for (const change of changes) {
    if (String(change.key ?? "") === "name" && String(change.value ?? "").includes("{}")) continue;
    applyEnchantmentChange(data, change);
  }

  data.name = entry.name;
  data.img = entry.img || data.img;
  foundry.utils.setProperty(data, "system.rarity", entry.rarity);
  foundry.utils.setProperty(data, "system.price", { value: entry.priceGp, denomination: "gp" });
  const properties = getProperty(data, "system.properties", []);
  foundry.utils.setProperty(data, "system.properties", unique([
    ...(properties instanceof Set ? [...properties] : Array.isArray(properties) ? properties : []),
    "mgc"
  ]));
  if (["weapon", "ammunition"].includes(entry.enchantmentKind)) foundry.utils.setProperty(data, "system.magicalBonus", entry.enchantmentBonus);
  if (["armor", "shield"].includes(entry.enchantmentKind)) foundry.utils.setProperty(data, "system.armor.magicalBonus", entry.enchantmentBonus);
  foundry.utils.setProperty(data, `flags.${MODULE_ID}.enchantmentTemplateUuid`, entry.templateUuid);
  foundry.utils.setProperty(data, `flags.${MODULE_ID}.enchantmentEffectId`, entry.effectId);
  foundry.utils.setProperty(data, `flags.${MODULE_ID}.baseItemUuid`, entry.baseUuid);
  return data;
}

export async function sourceDataForStockEntry(entry) {
  if (entry.isBuiltInItem) {
    return {
      name: entry.name,
      type: entry.itemType || "consumable",
      img: entry.img,
      system: {
        type: { value: entry.subtype || "food", subtype: "" },
        quantity: 1,
        weight: { value: 0, units: "lb" },
        price: { value: entry.priceGp, denomination: "gp" },
        uses: { spent: 0, max: "", recovery: [] },
        description: { value: entry.builtInDescription || "A standard item supplied by EasyShops." }
      }
    };
  }
  if (entry.isVirtualEnchantment) return materializeEnchantment(entry);
  if (entry.isVirtualScroll) {
    const spell = await fromUuid(entry.spellUuid);
    if (!spell) return null;
    const documentClass = globalThis.dnd5e?.documents?.Item5e ?? CONFIG.Item?.documentClass;
    if (!documentClass) throw new Error("The active D&D 5e system does not expose spell-scroll creation.");
    const config = { level: entry.spellLevel, dialog: false };
    let scroll = null;
    try {
      if (spell.pack && typeof documentClass.createScrollFromCompendiumSpell === "function") {
        scroll = await documentClass.createScrollFromCompendiumSpell(spell.uuid, config);
      } else if (typeof documentClass.createScrollFromSpell === "function") {
        scroll = await documentClass.createScrollFromSpell(spell, {}, config);
      }
    } catch (error) {
      console.warn(`${MODULE_ID} | Could not create ${entry.name}.`, error);
      return null;
    }
    return scroll ? (scroll.toObject ? scroll.toObject() : foundry.utils.deepClone(scroll)) : null;
  }
  const source = await fromUuid(entry.sourceUuid ?? entry.uuid);
  return source?.toObject() ?? null;
}

async function prepareGeneratedItems(stock, state) {
  const prepared = [];
  const failures = [];
  for (const entry of stock) {
    let data = null;
    try {
      data = await sourceDataForStockEntry(entry);
    } catch (error) {
      console.warn(`${MODULE_ID} | Could not prepare ${entry.name}.`, error);
    }
    if (!data) {
      failures.push(entry.name);
      continue;
    }
    delete data._id;
    foundry.utils.setProperty(data, `flags.${MODULE_ID}.generated`, true);
    foundry.utils.setProperty(data, `flags.${MODULE_ID}.sourceUuid`, entry.sourceUuid ?? entry.uuid);
    foundry.utils.setProperty(data, `flags.${MODULE_ID}.profiles`, [...state.profiles]);
    foundry.utils.setProperty(data, `flags.${MODULE_ID}.targetQuantity`, entry.quantity);
    if (entry.isBuiltInItem) {
      foundry.utils.setProperty(data, `flags.${MODULE_ID}.builtInItem`, true);
      foundry.utils.setProperty(data, `flags.${MODULE_ID}.builtInKey`, entry.builtInKey ?? "");
    }
    if (entry.isVirtualScroll) {
      foundry.utils.setProperty(data, `flags.${MODULE_ID}.spellUuid`, entry.spellUuid);
      foundry.utils.setProperty(data, `flags.${MODULE_ID}.virtualScroll`, true);
    }
    if (entry.isVirtualEnchantment) {
      foundry.utils.setProperty(data, `flags.${MODULE_ID}.virtualEnchantment`, true);
      foundry.utils.setProperty(data, `flags.${MODULE_ID}.enchantmentTemplateUuid`, entry.templateUuid);
      foundry.utils.setProperty(data, `flags.${MODULE_ID}.baseItemUuid`, entry.baseUuid);
      foundry.utils.setProperty(data, `flags.${MODULE_ID}.enchantmentBonus`, entry.enchantmentBonus);
    }
    foundry.utils.setProperty(data, "flags.item-piles.item.notForSale", false);
    foundry.utils.setProperty(data, "flags.item-piles.item.infiniteQuantity", false);
    foundry.utils.setProperty(data, "flags.item-piles.item.keepZeroQuantity", false);
    const quantityForPricePath = game.itempiles?.API?.QUANTITY_FOR_PRICE_ATTRIBUTE
      ?? "flags.item-piles.system.quantityForPrice";
    foundry.utils.setProperty(data, quantityForPricePath, Math.max(1, Number(entry.priceQuantity ?? 1) || 1));
    foundry.utils.setProperty(data, "system.price", { value: entry.priceGp, denomination: "gp" });
    if (entry.priceEstimated) foundry.utils.setProperty(data, `flags.${MODULE_ID}.estimatedPrice`, true);
    if (entry.priceCustomized) foundry.utils.setProperty(data, `flags.${MODULE_ID}.customPrice`, true);
    prepared.push({ item: data, quantity: entry.quantity });
  }
  return { prepared, failures };
}

function snapshotGeneratedItems(items) {
  return items.map(item => {
    const data = item.toObject();
    delete data._id;
    return {
      item: data,
      quantity: Math.max(1, Number(getProperty(data, "system.quantity", 1)) || 1)
    };
  });
}

export async function applyMerchant(token, state, stock) {
  if (!token?.actor) throw new Error("The selected token has no actor.");
  if (!stock.length) throw new Error("Generate at least one stock item before creating the merchant.");

  const api = itemPileApi();
  const tokenDocument = token.document ?? token;
  const actor = token.actor;
  const market = MARKET_PROFILES[state.market];
  const pileSettings = {
    enabled: true,
    type: "merchant",
    merchantImage: tokenDocument.texture?.src ?? actor.img ?? "",
    description: `${state.shopName} — ${profileSummary(state)}, ${market.label}. Stock generated for a level ${state.partyLevel} party by EasyShops.`,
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

  // Resolve every source before changing the merchant. A missing compendium entry or
  // scroll API change must never erase a previously working shop inventory.
  const { prepared, failures } = await prepareGeneratedItems(stock, state);
  if (failures.length) {
    const visible = failures.slice(0, 4).join(", ");
    const suffix = failures.length > 4 ? ` and ${failures.length - 4} more` : "";
    throw new Error(`Could not prepare ${visible}${suffix}. The existing merchant was left unchanged.`);
  }
  if (!prepared.length) throw new Error("None of the preview items could be loaded from their source compendiums.");

  const wasMerchant = api.isItemPileMerchant(tokenDocument);
  const previousGenerated = generatedItemsOnActor(actor);
  const previousGeneratedIds = new Set(previousGenerated.map(item => item.id));
  const previousSnapshot = snapshotGeneratedItems(previousGenerated);
  let stockMutationStarted = false;

  try {
    if (wasMerchant) await api.updateItemPile(tokenDocument, pileSettings);
    else await api.turnTokensIntoItemPiles(tokenDocument, { pileSettings });

    // When converting an ordinary actor into a merchant, protect its pre-existing
    // inventory before adding EasyShops stock. Doing this after addItems would also
    // mark the freshly generated merchandise as notForSale.
    if (!wasMerchant) await markExistingItemsNotForSale(actor, previousGeneratedIds);

    if (previousGenerated.length) {
      stockMutationStarted = true;
      await api.removeItems(actor, previousGenerated.map(item => item.id));
    }
    stockMutationStarted = true;
    await api.addItems(actor, prepared);
    await api.updateItemPile(actor, pileSettings);
    if (state.tokenShopName && tokenDocument.name !== state.shopName) await tokenDocument.update({ name: state.shopName });
  } catch (error) {
    if (stockMutationStarted) {
      try {
        const currentGenerated = generatedItemsOnActor(actor);
        if (currentGenerated.length) await api.removeItems(actor, currentGenerated.map(item => item.id));
        if (previousSnapshot.length) await api.addItems(actor, previousSnapshot);
      } catch (rollbackError) {
        console.error(`${MODULE_ID} | Merchant stock rollback failed.`, rollbackError);
      }
    }
    throw error;
  }

  const savedShop = {
    version: SHOP_CONFIGURATION_VERSION,
    shopName: state.shopName,
    profiles: [...state.profiles],
    market: state.market,
    partyLevel: state.partyLevel,
    stockCount: state.stockCount,
    magicMode: state.magicMode,
    randomSpellScrolls: state.randomSpellScrolls,
    enabledCategories: [...state.enabledCategories],
    categoriesCustomized: state.categoriesCustomized,
    customerPrice: state.customerPrice,
    buybackPrice: state.buybackPrice,
    tokenShopName: state.tokenShopName,
    selectedPacks: [...state.selectedPacks],
    generatedAt: new Date().toISOString(),
    stock: stock.map(item => ({
      uuid: item.uuid,
      sourceUuid: item.sourceUuid,
      spellUuid: item.spellUuid,
      templateUuid: item.templateUuid,
      baseUuid: item.baseUuid,
      enchantmentBonus: item.enchantmentBonus,
      builtInKey: item.builtInKey,
      quantity: item.quantity,
      priceGp: item.priceGp,
      priceQuantity: item.priceQuantity ?? 1,
      priceCustomized: Boolean(item.priceCustomized),
      name: item.name
    }))
  };
  await actor.setFlag(MODULE_ID, "shop", savedShop);
  await tokenDocument.setFlag(MODULE_ID, "shop", savedShop);
  await game.settings.set(MODULE_ID, SETTINGS.LAST_CONFIGURATION, migrateConfiguration({
    profiles: state.profiles,
    market: state.market,
    partyLevel: state.partyLevel,
    stockCount: state.stockCount,
    magicMode: state.magicMode,
    randomSpellScrolls: state.randomSpellScrolls,
    enabledCategories: state.enabledCategories,
    categoriesCustomized: state.categoriesCustomized,
    customerPrice: state.customerPrice,
    buybackPrice: state.buybackPrice,
    tokenShopName: state.tokenShopName
  }));
  await saveSourcePacks(state.selectedPacks);

  ui.notifications.info(`${state.shopName} is ready with ${prepared.length} stock entries.`);
  Promise.resolve(api.renderItemPileInterface(tokenDocument, { useDefaultCharacter: true }))
    .catch(error => console.warn(`${MODULE_ID} | Merchant created, but the Item Piles interface could not be opened.`, error));
}
