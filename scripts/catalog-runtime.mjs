import { MODULE_ID } from "./constants.mjs";
import { resolveCatalogOptionPrice } from "./catalog-pricing.mjs";
import { resetItemPilesSaleFlags, sourceDataForStockEntry } from "./merchant.mjs";
import { catalogDescriptionHtml, getProperty, publicDescriptionHtml } from "./utils.mjs";
import { dnd5eMajorVersion } from "./sources.mjs";

const SOCKET_CHANNEL = `module.${MODULE_ID}`;
const SOCKET_TIMEOUT_MS = 20000;
const STAGED_MAX_AGE_MS = 5 * 60 * 1000;
const STAGED_SYNC_TIMEOUT_MS = 8000;
const pendingRequests = new Map();
const pendingPurchases = new Map();

function itemPileApi() {
  const api = game.itempiles?.API;
  if (!api) throw new Error("Item Piles is not ready.");
  return api;
}

function responsibleGm() {
  return [...game.users]
    .filter(user => user.active && user.isGM)
    .sort((a, b) => String(a.id).localeCompare(String(b.id)))[0] ?? null;
}

function offerFlag(item) {
  return item?.getFlag?.(MODULE_ID, "catalogOffer")
    ?? item?.getFlag?.(MODULE_ID, "catalogChoice")
    ?? null;
}

function inflateOptions(offer) {
  const common = offer?.commonOption ?? {};
  return (offer?.options ?? []).map(option => ({ ...common, ...option }));
}

function purchaseAmounts(option) {
  const quantityForPrice = Math.max(1, Number(option?.priceQuantity ?? 1) || 1);
  return { stageQuantity: quantityForPrice, quantityForPrice, tradeQuantity: 1 };
}

function stripExternalTemplateScaffolding(data, activity) {
  const profileIds = new Set();
  const riderIds = new Set();
  for (const link of activity?.effects ?? []) {
    if (link?._id) profileIds.add(String(link._id));
    for (const rider of link?.riders?.effect ?? []) riderIds.add(String(rider));
  }

  const activities = foundry.utils.getProperty(data, "system.activities");
  if (activities && typeof activities === "object" && !Array.isArray(activities)) {
    foundry.utils.setProperty(data, "system.activities", Object.fromEntries(
      Object.entries(activities).filter(([, value]) => String(value?.type ?? "") !== "enchant")
    ));
  }

  if (Array.isArray(data.effects)) {
    data.effects = data.effects.filter(effect => {
      const id = String(effect?._id ?? effect?.id ?? "");
      return !profileIds.has(id) && !riderIds.has(id) && String(effect?.type ?? "") !== "enchantment";
    });
  }
  return data;
}

function materializeAbstractData(template, option, rawPrice) {
  const data = template.toObject();
  const selectedId = String(option.abstractProfileId ?? "");
  data.effects = (data.effects ?? []).filter(effect => String(effect?._id ?? effect?.id ?? "") === selectedId);

  const activities = foundry.utils.getProperty(data, "system.activities");
  if (activities && typeof activities === "object" && !Array.isArray(activities)) {
    for (const activity of Object.values(activities)) {
      if (Array.isArray(activity.effects)) {
        activity.effects = activity.effects.filter(link => String(link?._id ?? "") === selectedId);
      }
    }
  }

  data.name = option.name || data.name;
  data.img = option.img || data.img;
  foundry.utils.setProperty(data, "system.price", { value: rawPrice, denomination: "gp" });
  return data;
}


function previewTypeLabel(document) {
  const subtype = String(getProperty(document, "system.type.value", "") || "");
  const labels = {
    simpleM: "Simple Melee Weapon", simpleR: "Simple Ranged Weapon",
    martialM: "Martial Melee Weapon", martialR: "Martial Ranged Weapon",
    light: "Light Armor", medium: "Medium Armor", heavy: "Heavy Armor", shield: "Shield",
    trinket: "Adventuring Gear", ammo: "Ammunition"
  };
  const type = String(document?.type ?? "item");
  const fallback = type.charAt(0).toUpperCase() + type.slice(1);
  const rules = String(getProperty(document, "system.source.rules", "") || "");
  return [labels[subtype] ?? fallback, rules === "2024" || rules === "2014" ? rules : ""].filter(Boolean).join(" · ");
}

function serializeItemPreview(document, { name = null, img = null } = {}) {
  if (!document) return null;
  return {
    name: String(name ?? document.name ?? "Item"),
    img: String(img ?? document.img ?? "icons/svg/item-bag.svg"),
    typeLabel: previewTypeLabel(document),
    descriptionHtml: catalogDescriptionHtml(document)
  };
}

function previewSafeHtml(html) {
  return publicDescriptionHtml(html)
    .replace(/@Embed\[[^\]]+\](?:\{[^}]*\})?/gi, "")
    .replace(/<p>\s*<\/p>/gi, "")
    .trim();
}

async function enrichPreviewHtml(html, relativeTo = null) {
  const cleaned = previewSafeHtml(html);
  if (!cleaned) return "";
  const enrich = globalThis.TextEditor?.enrichHTML;
  if (typeof enrich !== "function") return cleaned;
  try {
    return await enrich.call(globalThis.TextEditor, cleaned, {
      async: true,
      secrets: false,
      documents: true,
      links: true,
      relativeTo
    });
  } catch (error) {
    console.warn(`${MODULE_ID} | Could not enrich catalog preview HTML`, error);
    return cleaned;
  }
}

async function resolveOfferOption({ sellerUuid, offerItemId, optionUuid }) {
  const seller = await fromUuid(sellerUuid);
  if (!seller?.items) throw new Error("The catalog merchant could not be resolved.");
  const placeholder = seller.items.get(offerItemId);
  const offer = offerFlag(placeholder);
  if (!offer) throw new Error("The selected merchant entry is not an EasyShops catalog offer.");
  const option = inflateOptions(offer).find(candidate => candidate.uuid === optionUuid);
  if (!option) throw new Error("That catalog option is no longer available from this merchant.");
  return { seller, placeholder, offer, option };
}

async function previewOfferOnGm({ sellerUuid, offerItemId, optionUuid }) {
  const { offer, option } = await resolveOfferOption({ sellerUuid, offerItemId, optionUuid });
  let baseDocument = null;
  let propertyDocument = null;

  if (option.isExternalEnchantment || (option.isVirtualEnchantment && option.baseUuid && option.templateUuid)) {
    [baseDocument, propertyDocument] = await Promise.all([
      fromUuid(option.baseUuid),
      fromUuid(option.templateUuid)
    ]);
  } else if (option.isAbstractVariant) {
    propertyDocument = await fromUuid(option.templateUuid ?? option.sourceUuid ?? option.uuid);
  } else if (option.isVirtualScroll) {
    baseDocument = await fromUuid(option.spellUuid ?? option.sourceUuid ?? option.uuid);
  } else {
    baseDocument = await fromUuid(option.sourceUuid ?? option.uuid);
  }

  const base = baseDocument ? serializeItemPreview(baseDocument) : null;
  if (base) base.descriptionHtml = await enrichPreviewHtml(base.descriptionHtml, baseDocument);
  const property = propertyDocument ? {
    ...serializeItemPreview(propertyDocument),
    descriptionHtml: publicDescriptionHtml(getProperty(propertyDocument, "system.description.value", "")) || catalogDescriptionHtml(propertyDocument)
  } : null;
  if (property) property.descriptionHtml = await enrichPreviewHtml(property.descriptionHtml, propertyDocument);

  return {
    optionName: option.name,
    optionImg: option.img,
    choiceName: offer.name,
    base,
    property
  };
}

async function prepareStagedData(option, rawPrice) {
  if (option.isAbstractVariant) {
    const template = await fromUuid(option.templateUuid);
    if (!template) throw new Error(`Could not load ${option.name}.`);
    return { data: materializeAbstractData(template, option, rawPrice), nativeEnchantment: null, propertyDescriptionHtml: publicDescriptionHtml(getProperty(template, "system.description.value", "")) };
  }

  if (option.isExternalEnchantment) {
    const [base, template] = await Promise.all([fromUuid(option.baseUuid), fromUuid(option.templateUuid)]);
    if (!base || !template) throw new Error(`Could not load the source documents for ${option.name}.`);
    const activity = template.system?.activities?.get?.(option.externalActivityId)
      ?? [...(template.system?.activities ?? [])].find(candidate => candidate.id === option.externalActivityId);
    if (!activity?.applyEnchantment) throw new Error(`${template.name} does not expose a usable D&D 5e enchantment activity.`);

    const data = base.toObject();
    if (option.selfTemplateBase) stripExternalTemplateScaffolding(data, activity);
    const priceAppliedByEnchantment = Boolean(option.externalPriceNative);
    if (!priceAppliedByEnchantment) {
      foundry.utils.setProperty(data, "system.price", { value: rawPrice, denomination: "gp" });
    }
    return {
      data,
      nativeEnchantment: {
        activity,
        profile: option.enchantmentProfile,
        // Some official 2024 enchantment templates omit a price Active Effect
        // change. Their rarity value is treated as the magic surcharge by the
        // catalog, so pin the staged item's base price to the resolved final
        // price after the enchantment is applied.
        forcePrice: priceAppliedByEnchantment ? null : rawPrice
      },
      propertyDescriptionHtml: publicDescriptionHtml(getProperty(template, "system.description.value", ""))
    };
  }

  const data = await sourceDataForStockEntry({ ...option, priceGp: rawPrice });
  if (!data) throw new Error(`Could not materialize ${option.name}.`);
  let propertyDescriptionHtml = "";
  if (option.isVirtualEnchantment && option.templateUuid) {
    const template = await fromUuid(option.templateUuid);
    propertyDescriptionHtml = publicDescriptionHtml(getProperty(template, "system.description.value", ""));
  }
  return { data, nativeEnchantment: null, propertyDescriptionHtml };
}

function effectEntries(document) {
  const effects = document?.effects;
  if (!effects) return [];
  if (typeof effects.values === "function") return [...effects.values()];
  return Array.isArray(effects) ? effects : Object.values(effects);
}

function appliedEnchantmentEffect(item, profile, activityUuid) {
  return effectEntries(item).find(effect => {
    const appliedProfile = String(foundry.utils.getProperty(effect, "flags.dnd5e.enchantmentProfile") ?? "");
    const origin = String(effect?.origin ?? "");
    return (profile && appliedProfile === String(profile))
      || (activityUuid && origin === String(activityUuid) && String(effect?.type ?? "") === "enchantment");
  }) ?? null;
}

async function applyExternalEnchantment(nativeEnchantment, staged, optionName) {
  const { activity, profile } = nativeEnchantment;
  let nativeError = null;
  try {
    const created = await activity.applyEnchantment(profile, staged, { strict: false });
    const refreshed = staged.parent?.items?.get?.(staged.id) ?? staged;
    if (created || appliedEnchantmentEffect(refreshed, profile, activity.uuid)) return refreshed;
  } catch (error) {
    nativeError = error;
    console.warn(`${MODULE_ID} | Native dnd5e enchantment application failed for ${optionName}.`, error);
  }

  // Some embedded Item / Item Piles operations expose a successfully-created
  // ActiveEffect a few ticks after applyEnchantment returns. Give the native
  // path a brief chance to settle before deciding it failed.
  if (!nativeError) {
    const deadline = Date.now() + 750;
    let refreshed = staged.parent?.items?.get?.(staged.id) ?? staged;
    while (!appliedEnchantmentEffect(refreshed, profile, activity.uuid) && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 50));
      refreshed = staged.parent?.items?.get?.(staged.id) ?? staged;
    }
    if (appliedEnchantmentEffect(refreshed, profile, activity.uuid)) return refreshed;
  }

  // dnd5e 6+ enriches enchantments with additional origin/application data.
  // If the native API cannot apply the profile, do not silently fall back to
  // the older 5.3 data-cloning approximation; abort so the purchase can roll
  // back cleanly instead of delivering a partially-defined magic item.
  if (dnd5eMajorVersion() >= 6) {
    if (nativeError) throw nativeError;
    throw new Error(`D&D 5e could not apply the ${optionName} enchantment with its native API.`);
  }

  // dnd5e 5.3.x implements external enchantment by cloning the selected
  // enchantment profile onto the target Item. In some Item Piles / embedded
  // Item timing paths applyEnchantment can return null even though the source
  // profile is valid. Reproduce that native data operation as a narrow fallback
  // instead of materializing the template itself as a weapon/armor.
  const sourceItem = activity?.item;
  const sourceEffect = sourceItem?.effects?.get?.(profile)
    ?? effectEntries(sourceItem).find(effect => String(effect?.id ?? effect?._id ?? "") === String(profile ?? ""));
  if (!sourceEffect) {
    if (nativeError) throw nativeError;
    throw new Error(`D&D 5e could not resolve the ${optionName} enchantment profile.`);
  }

  const dnd5eFlags = { enchantmentProfile: String(profile ?? "") };
  let enchantmentData;
  if (typeof sourceEffect.clone === "function") {
    enchantmentData = sourceEffect.clone({
      origin: activity.uuid,
      "flags.dnd5e": dnd5eFlags
    }).toObject();
  } else {
    enchantmentData = foundry.utils.deepClone(sourceEffect.toObject ? sourceEffect.toObject() : sourceEffect);
    enchantmentData.origin = activity.uuid;
    foundry.utils.setProperty(enchantmentData, "flags.dnd5e", dnd5eFlags);
  }

  const EffectClass = globalThis.ActiveEffect ?? globalThis.CONFIG?.ActiveEffect?.documentClass;
  let createdEffect = null;
  if (EffectClass?.create) {
    createdEffect = await EffectClass.create(enchantmentData, {
      parent: staged,
      keepId: true,
      keepOrigin: true
    });
  } else if (typeof staged.createEmbeddedDocuments === "function") {
    const created = await staged.createEmbeddedDocuments("ActiveEffect", [enchantmentData], { keepId: true });
    createdEffect = Array.isArray(created) ? created[0] : created;
  } else {
    throw new Error(`D&D 5e could not apply the ${optionName} enchantment.`);
  }

  // Embedded document collections can lag a successful create by a few ticks
  // while Item Piles / socket hooks are busy. A created ActiveEffect document is
  // already authoritative success; still wait briefly for the Item collection
  // to expose it so subsequent price / trade code sees the enchanted state.
  const deadline = Date.now() + 1500;
  let refreshed = staged.parent?.items?.get?.(staged.id) ?? staged;
  while (!appliedEnchantmentEffect(refreshed, profile, activity.uuid) && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 50));
    refreshed = staged.parent?.items?.get?.(staged.id) ?? staged;
  }
  if (!createdEffect && !appliedEnchantmentEffect(refreshed, profile, activity.uuid)) {
    throw new Error(`D&D 5e could not apply the ${optionName} enchantment.`);
  }
  return refreshed;
}

function markAsStaged(data, transactionId, rawPrice, amounts, option) {
  delete data._id;
  resetItemPilesSaleFlags(data, { hidden: true });
  foundry.utils.setProperty(data, "system.quantity", amounts.stageQuantity);
  const quantityForPricePath = itemPileApi().QUANTITY_FOR_PRICE_ATTRIBUTE
    ?? "flags.item-piles.system.quantityForPrice";
  foundry.utils.setProperty(data, quantityForPricePath, amounts.quantityForPrice);
  foundry.utils.setProperty(data, `flags.${MODULE_ID}.choiceTransaction`, transactionId);
  foundry.utils.setProperty(data, `flags.${MODULE_ID}.catalogStaged`, true);
  foundry.utils.setProperty(data, `flags.${MODULE_ID}.catalogStagedAt`, Date.now());
  foundry.utils.setProperty(data, `flags.${MODULE_ID}.catalogOptionUuid`, option?.uuid ?? "");
  foundry.utils.setProperty(data, `flags.${MODULE_ID}.catalogStackable`, Boolean(
    Number(option?.priceQuantity ?? 1) > 1
      || option?.isVirtualScroll
      || option?.isAbstractVariant
      || option?.isConsumable
      || ["consumable", "loot"].includes(String(option?.itemType ?? ""))
  ));
  // The temporary seller copy must never merge with another staged purchase.
  foundry.utils.setProperty(data, "flags.item-piles.item.canStack", "no");
  if (rawPrice >= 0 && !foundry.utils.getProperty(data, "system.price")) {
    foundry.utils.setProperty(data, "system.price", { value: rawPrice, denomination: "gp" });
  }
  return data;
}

function deltaItemId(delta) {
  return delta?.item?._id ?? delta?.item?.id ?? delta?._id ?? delta?.id ?? null;
}

async function waitForStagedItem(actor, transactionId, preferredId = null) {
  const deadline = Date.now() + STAGED_SYNC_TIMEOUT_MS;
  do {
    const item = (preferredId ? actor.items.get(preferredId) : null)
      ?? actor.items.find(candidate => candidate.getFlag(MODULE_ID, "choiceTransaction") === transactionId);
    if (item) return item;
    await new Promise(resolve => setTimeout(resolve, 50));
  } while (Date.now() < deadline);
  return null;
}

async function cleanupStagedOnActor(actor, transactionId = null, { staleOnly = false } = {}) {
  if (!actor) return;
  const now = Date.now();
  const matches = actor.items.filter(item => {
    if (!item.getFlag(MODULE_ID, "catalogStaged")) return false;
    if (transactionId && item.getFlag(MODULE_ID, "choiceTransaction") !== transactionId) return false;
    if (!staleOnly) return true;
    const stagedAt = Number(item.getFlag(MODULE_ID, "catalogStagedAt") ?? 0);
    return !stagedAt || (now - stagedAt) > STAGED_MAX_AGE_MS;
  });
  if (matches.length) {
    try { await itemPileApi().removeItems(actor, matches.map(item => item.id)); }
    catch (_) { await actor.deleteEmbeddedDocuments("Item", matches.map(item => item.id)); }
  }
}

function serializeQuote(quote) {
  return {
    priceString: String(quote?.priceString ?? ""),
    totalCost: Math.max(0, Number(quote?.totalCost ?? 0)),
    baseCost: Math.max(0, Number(quote?.baseCost ?? 0)),
    maxQuantity: Number(quote?.maxQuantity ?? 0),
    primary: Boolean(quote?.primary),
    free: Boolean(quote?.free)
  };
}

function placeholderStockAvailable(placeholder, offer, amounts) {
  if (offer?.infiniteStock) return true;
  const current = Math.max(0, Number(foundry.utils.getProperty(placeholder, "system.quantity") ?? 0));
  return current >= amounts.quantityForPrice;
}

function buyerActor(document) {
  return document?.actor ?? document ?? null;
}

function requesterMayBuyWith(requesterId, buyerDocument) {
  const user = game.users.get(requesterId);
  const actor = buyerActor(buyerDocument);
  if (!user || !actor) return false;
  if (user.isGM) return true;
  return Boolean(actor.testUserPermission?.(user, "OWNER") || user.character?.id === actor.id);
}

async function cleanupExpiredPurchases() {
  const cutoff = Date.now() - STAGED_MAX_AGE_MS;
  const expired = [...pendingPurchases.entries()]
    .filter(([, purchase]) => Number(purchase?.createdAt ?? 0) < cutoff);
  for (const [transactionId, purchase] of expired) {
    pendingPurchases.delete(transactionId);
    try {
      const seller = purchase?.sellerUuid ? await fromUuid(purchase.sellerUuid) : null;
      if (seller?.items) await cleanupStagedOnActor(seller, transactionId);
    } catch (error) {
      console.warn(`${MODULE_ID} | Failed to clean an expired catalog purchase`, error);
    }
  }
}

async function stageOfferOnGm({ sellerUuid, buyerUuid, offerItemId, optionUuid, transactionId }, { requesterId } = {}) {
  const [{ seller, placeholder, offer, option }, buyer] = await Promise.all([
    resolveOfferOption({ sellerUuid, offerItemId, optionUuid }),
    fromUuid(buyerUuid)
  ]);
  if (!buyer?.items) throw new Error("The buyer could not be resolved.");
  if (!requesterMayBuyWith(requesterId, buyer)) throw new Error("The selected buyer is not owned by the requesting user.");

  await cleanupExpiredPurchases();
  const amounts = purchaseAmounts(option);
  if (!placeholderStockAvailable(placeholder, offer, amounts)) throw new Error(`${placeholder.name} is out of stock.`);

  await cleanupStagedOnActor(seller, null, { staleOnly: true });
  const rawPrice = resolveCatalogOptionPrice(offer, option);
  const { data, nativeEnchantment, propertyDescriptionHtml } = await prepareStagedData(option, rawPrice);
  markAsStaged(data, transactionId, rawPrice, amounts, option);

  try {
    const deltas = await itemPileApi().addItems(seller, [{ item: data, quantity: amounts.stageQuantity }], {
      interactionId: `${MODULE_ID}:stage:${transactionId}`
    });
    const preferredId = Array.isArray(deltas) ? deltas.map(deltaItemId).find(Boolean) : null;
    let staged = await waitForStagedItem(seller, transactionId, preferredId);
    if (!staged) throw new Error("EasyShops could not synchronize the selected catalog item on the GM client.");

    if (nativeEnchantment) {
      staged = await applyExternalEnchantment(nativeEnchantment, staged, option.name);
      staged = seller.items.get(staged.id) ?? staged;
      if (nativeEnchantment.forcePrice !== null) {
        await staged.update({ "system.price": { value: nativeEnchantment.forcePrice, denomination: "gp" } });
      }
    }

    const prices = itemPileApi().getPricesForItem(staged, { seller, buyer, quantity: amounts.tradeQuantity });
    if (!prices?.length) throw new Error("Item Piles could not calculate a purchase price for this item.");
    const paymentIndex = 0;
    const quote = prices[paymentIndex];
    if (Number(quote.maxQuantity ?? 0) < amounts.tradeQuantity) {
      throw new Error(`${buyer.name} cannot afford this purchase.`);
    }

    const resolvedOptionName = option.resolutionKind ? String(staged.name ?? option.name) : option.name;
    pendingPurchases.set(transactionId, {
      createdAt: Date.now(),
      sellerUuid,
      buyerUuid,
      requesterId,
      offerItemId,
      optionUuid,
      optionName: resolvedOptionName,
      optionImg: option.img,
      itemId: staged.id,
      paymentIndex,
      amounts,
      infiniteStock: Boolean(offer.infiniteStock)
    });

    const finalPreview = serializeItemPreview(staged, { name: resolvedOptionName, img: option.img });
    if (finalPreview) finalPreview.descriptionHtml = await enrichPreviewHtml(finalPreview.descriptionHtml, staged);
    const enrichedPropertyDescription = await enrichPreviewHtml(propertyDescriptionHtml || "");

    return {
      optionName: resolvedOptionName,
      optionImg: option.img,
      rawPrice,
      amounts,
      quote: serializeQuote(quote),
      preview: {
        final: finalPreview,
        propertyDescriptionHtml: enrichedPropertyDescription
      }
    };
  } catch (error) {
    pendingPurchases.delete(transactionId);
    try { await cleanupStagedOnActor(seller, transactionId); }
    catch (cleanupError) { console.warn(`${MODULE_ID} | Failed to clean a staged item after an error`, cleanupError); }
    throw error;
  }
}

async function normalizePurchasedItem(buyer, transactionId) {
  const item = await waitForStagedItem(buyer, transactionId);
  if (!item) return;

  const stackable = Boolean(item.getFlag(MODULE_ID, "catalogStackable"));
  const optionUuid = item.getFlag(MODULE_ID, "catalogOptionUuid");
  await item.update({
    [`flags.${MODULE_ID}.-=choiceTransaction`]: null,
    [`flags.${MODULE_ID}.-=catalogStaged`]: null,
    [`flags.${MODULE_ID}.-=catalogStagedAt`]: null,
    "flags.item-piles.item.hidden": false,
    "flags.item-piles.item.canStack": "default"
  });

  if (!stackable || !optionUuid) return;
  const refreshed = buyer.items.get(item.id) ?? item;
  const existing = buyer.items.find(candidate => candidate.id !== refreshed.id
    && candidate.getFlag(MODULE_ID, "catalogOptionUuid") === optionUuid
    && candidate.name === refreshed.name
    && candidate.type === refreshed.type);
  if (!existing) return;

  const quantity = Number(foundry.utils.getProperty(refreshed, "system.quantity") ?? 1);
  const previous = Number(foundry.utils.getProperty(existing, "system.quantity") ?? 1);
  if (!(quantity > 0) || !(previous >= 0)) return;
  await existing.update({ "system.quantity": previous + quantity });
  try { await buyer.deleteEmbeddedDocuments("Item", [refreshed.id]); }
  catch (error) {
    await existing.update({ "system.quantity": previous });
    throw error;
  }
}

async function decrementCatalogStock(seller, purchase) {
  if (purchase.infiniteStock) return;
  const placeholder = seller.items.get(purchase.offerItemId);
  if (!placeholder) return;
  const current = Math.max(0, Number(foundry.utils.getProperty(placeholder, "system.quantity") ?? 0));
  const next = Math.max(0, current - purchase.amounts.quantityForPrice);
  await placeholder.update({ "system.quantity": next });
}

async function completePurchaseOnGm({ transactionId }, { requesterId } = {}) {
  const purchase = pendingPurchases.get(transactionId);
  if (!purchase) throw new Error("This catalog purchase is no longer active. Choose the item again.");
  if (purchase.requesterId && requesterId !== purchase.requesterId) throw new Error("This catalog purchase belongs to another user.");

  const [seller, buyer] = await Promise.all([fromUuid(purchase.sellerUuid), fromUuid(purchase.buyerUuid)]);
  if (!seller?.items || !buyer?.items) throw new Error("The merchant or buyer is no longer available.");
  if (!requesterMayBuyWith(requesterId, buyer)) throw new Error("The selected buyer is not owned by the requesting user.");
  const placeholder = seller.items.get(purchase.offerItemId);
  const offer = offerFlag(placeholder);
  if (!placeholder || !offer) throw new Error("The catalog offer is no longer available.");
  if (!placeholderStockAvailable(placeholder, offer, purchase.amounts)) throw new Error(`${placeholder.name} is out of stock.`);

  const staged = await waitForStagedItem(seller, transactionId, purchase.itemId);
  if (!staged) throw new Error("The prepared catalog item is no longer available on the merchant.");

  // Recalculate on the GM immediately before charging to avoid trusting stale
  // or client-supplied price data.
  const prices = itemPileApi().getPricesForItem(staged, {
    seller,
    buyer,
    quantity: purchase.amounts.tradeQuantity
  });
  const quote = prices?.[purchase.paymentIndex];
  if (!quote || Number(quote.maxQuantity ?? 0) < purchase.amounts.tradeQuantity) {
    throw new Error(`${buyer.name} can no longer afford this purchase.`);
  }

  const result = await itemPileApi().tradeItems(seller, buyer, [{
    item: staged,
    quantity: purchase.amounts.tradeQuantity,
    paymentIndex: purchase.paymentIndex
  }], { interactionId: catalogTradeInteractionId(transactionId) });
  if (result === false) throw new Error("Item Piles rejected the purchase.");

  await decrementCatalogStock(seller, purchase);
  await normalizePurchasedItem(buyer, transactionId);
  pendingPurchases.delete(transactionId);
  await cleanupStagedOnActor(seller, transactionId);

  return { buyerName: buyer.name, optionName: purchase.optionName };
}

async function cancelPurchaseOnGm({ sellerUuid, transactionId }, { requesterId } = {}) {
  const purchase = pendingPurchases.get(transactionId);
  if (purchase?.requesterId && requesterId !== purchase.requesterId) throw new Error("This catalog purchase belongs to another user.");
  pendingPurchases.delete(transactionId);
  const uuid = purchase?.sellerUuid ?? sellerUuid;
  if (uuid) {
    const seller = await fromUuid(uuid);
    if (seller?.items) await cleanupStagedOnActor(seller, transactionId);
  }
  return { cleaned: true };
}

async function handleGmAction(action, payload, context = {}) {
  if (action === "preview") return previewOfferOnGm(payload);
  if (action === "stage") return stageOfferOnGm(payload, context);
  if (action === "purchase") return completePurchaseOnGm(payload, context);
  if (action === "cleanup") return cancelPurchaseOnGm(payload, context);
  throw new Error(`Unsupported EasyShops socket action: ${action}`);
}

function emitSocket(message) {
  game.socket.emit(SOCKET_CHANNEL, message);
}

export async function requestCatalogGm(action, payload) {
  const gm = responsibleGm();
  if (!gm) throw new Error("A GM must be connected to complete this catalog purchase.");
  if (game.user.id === gm.id) return handleGmAction(action, payload, { requesterId: game.user.id });

  const requestId = foundry.utils.randomID(20);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingRequests.delete(requestId);
      reject(new Error("The GM did not answer the EasyShops catalog request."));
    }, SOCKET_TIMEOUT_MS);
    pendingRequests.set(requestId, { resolve, reject, timer });
    emitSocket({ type: "request", requestId, action, payload, requesterId: game.user.id, gmId: gm.id });
  });
}

export function registerCatalogRuntimeSocket() {
  game.socket.on(SOCKET_CHANNEL, async message => {
    if (!message || typeof message !== "object") return;

    if (message.type === "response" && message.requesterId === game.user.id) {
      const pending = pendingRequests.get(message.requestId);
      if (!pending) return;
      clearTimeout(pending.timer);
      pendingRequests.delete(message.requestId);
      if (message.ok) pending.resolve(message.result);
      else pending.reject(new Error(message.error || "EasyShops GM request failed."));
      return;
    }

    if (message.type !== "request" || !game.user.isGM || message.gmId !== game.user.id) return;
    if (responsibleGm()?.id !== game.user.id) return;

    try {
      const result = await handleGmAction(message.action, message.payload ?? {}, { requesterId: message.requesterId });
      emitSocket({
        type: "response",
        requestId: message.requestId,
        requesterId: message.requesterId,
        ok: true,
        result
      });
    } catch (error) {
      console.error(`${MODULE_ID} | GM catalog socket request failed`, error);
      emitSocket({
        type: "response",
        requestId: message.requestId,
        requesterId: message.requesterId,
        ok: false,
        error: error?.message ?? String(error)
      });
    }
  });
}

export function catalogTradeInteractionId(transactionId) {
  return `${MODULE_ID}:catalog-trade:${transactionId}`;
}

export function isCatalogTradeInteractionId(interactionId) {
  return String(interactionId ?? "").startsWith(`${MODULE_ID}:catalog-trade:`);
}
