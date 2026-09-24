import { MODULE_ID } from "./constants.mjs";

const EFFECT_FLAG = "stockWeightExemption";
const EFFECT_NAME = "EasyShops — Stock Weight Exemption";
const EFFECT_IMG = "systems/dnd5e/icons/svg/documents/active-effect.svg";
const CHANGE_KEY = "system.attributes.encumbrance.bonuses.overall";
const mutatingActors = new Set();
const syncTimers = new Map();

function actorKey(actor) {
  return actor?.uuid ?? actor?.id ?? null;
}

function roundWeight(value) {
  const number = Number(value ?? 0);
  if (!Number.isFinite(number) || number <= 0) return 0;
  return Math.ceil(number * 10) / 10;
}

function actorWeightUnits(actor) {
  const metric = Boolean(game.settings.get("dnd5e", "metricWeightUnits"));
  const units = CONFIG.DND5E?.encumbrance?.baseUnits?.[actor?.type]
    ?? CONFIG.DND5E?.encumbrance?.baseUnits?.default
    ?? { imperial: "lb", metric: "kg" };
  return metric ? (units.metric ?? "kg") : (units.imperial ?? "lb");
}

function fallbackConvertWeight(value, from, to) {
  if (!Number.isFinite(Number(value))) return 0;
  if (!from || !to || from === to) return Number(value);
  const config = CONFIG.DND5E?.weightUnits ?? {};
  const fromConversion = Number(config[from]?.conversion ?? 1);
  const toConversion = Number(config[to]?.conversion ?? 1);
  if (!(fromConversion > 0) || !(toConversion > 0)) return Number(value);
  return Number(value) * fromConversion / toConversion;
}

async function documentWeightIn(item, units) {
  // Mirror dnd5e's Actor encumbrance filter: contained items are represented
  // through their container weight, and mountable items are excluded.
  if (item?.container || item?.isMountable) return 0;
  try {
    const result = item?.system?.totalWeightIn?.(units);
    const weight = await Promise.resolve(result);
    if (Number.isFinite(Number(weight))) return Math.max(0, Number(weight));
  } catch (error) {
    console.debug(`${MODULE_ID} | Falling back to raw weight for ${item?.name ?? "item"}.`, error);
  }

  const rawWeight = foundry.utils.getProperty(item, "system.weight.value")
    ?? foundry.utils.getProperty(item, "system.weight")
    ?? 0;
  const fromUnits = String(foundry.utils.getProperty(item, "system.weight.units") ?? units);
  const quantity = Math.max(0, Number(foundry.utils.getProperty(item, "system.quantity") ?? 1) || 0);
  return Math.max(0, fallbackConvertWeight(Number(rawWeight) || 0, fromUnits, units) * quantity);
}

async function preparedItemWeightIn(actor, preparedEntry, units) {
  const itemData = foundry.utils.deepClone(preparedEntry?.item ?? {});
  const quantity = Math.max(0, Number(preparedEntry?.quantity ?? foundry.utils.getProperty(itemData, "system.quantity") ?? 1) || 0);
  foundry.utils.setProperty(itemData, "system.quantity", quantity);

  try {
    const ItemClass = CONFIG.Item?.documentClass;
    if (ItemClass) {
      const temporary = new ItemClass(itemData, { parent: actor });
      if (temporary?.container || temporary?.isMountable) return 0;
      const result = temporary?.system?.totalWeightIn?.(units);
      const weight = await Promise.resolve(result);
      if (Number.isFinite(Number(weight))) return Math.max(0, Number(weight));
    }
  } catch (error) {
    console.debug(`${MODULE_ID} | Falling back to prepared raw weight for ${itemData?.name ?? "item"}.`, error);
  }

  const rawWeight = foundry.utils.getProperty(itemData, "system.weight.value")
    ?? foundry.utils.getProperty(itemData, "system.weight")
    ?? 0;
  const fromUnits = String(foundry.utils.getProperty(itemData, "system.weight.units") ?? units);
  return Math.max(0, fallbackConvertWeight(Number(rawWeight) || 0, fromUnits, units) * quantity);
}

function isManagedStockItem(item) {
  return Boolean(
    item?.getFlag?.(MODULE_ID, "generated")
    || item?.getFlag?.(MODULE_ID, "catalogStaged")
  );
}

export function generatedStockItems(actor) {
  return actor?.items?.filter?.(item => isManagedStockItem(item)) ?? [];
}

export async function generatedStockWeight(actor, items = generatedStockItems(actor)) {
  if (!actor) return 0;
  const units = actorWeightUnits(actor);
  let total = 0;
  for (const item of items ?? []) total += await documentWeightIn(item, units);
  return roundWeight(total);
}

export async function preparedStockWeight(actor, prepared = []) {
  if (!actor) return 0;
  const units = actorWeightUnits(actor);
  let total = 0;
  for (const entry of prepared ?? []) total += await preparedItemWeightIn(actor, entry, units);
  return roundWeight(total);
}

function stockExemptionEffect(actor) {
  return actor?.effects?.find?.(effect => Boolean(effect.getFlag?.(MODULE_ID, EFFECT_FLAG))) ?? null;
}

function exemptionChange(weight) {
  return {
    _id: foundry.utils.randomID(),
    key: CHANGE_KEY,
    value: String(roundWeight(weight)),
    priority: null,
    type: "add",
    phase: "initial",
    conditions: "{}",
    replacement: ""
  };
}

function exemptionEffectData(weight) {
  return {
    name: EFFECT_NAME,
    img: EFFECT_IMG,
    type: "base",
    disabled: false,
    transfer: false,
    statuses: [],
    duration: { value: null, units: "seconds", expiry: null, expired: false },
    flags: {
      [MODULE_ID]: {
        [EFFECT_FLAG]: true,
        weight: roundWeight(weight),
        units: null,
        version: 1
      }
    },
    system: {
      changes: [exemptionChange(weight)]
    }
  };
}

async function setStockWeightExemption(actor, weight) {
  if (!actor || game.system.id !== "dnd5e") return;
  const next = roundWeight(weight);
  const effect = stockExemptionEffect(actor);

  if (!(next > 0)) {
    if (effect) await effect.delete({ easyShops: { stockWeightExemption: true } });
    return;
  }

  const units = actorWeightUnits(actor);
  if (effect) {
    const currentWeight = roundWeight(effect.getFlag(MODULE_ID, "weight"));
    const currentUnits = String(effect.getFlag(MODULE_ID, "units") ?? "");
    if (currentWeight === next && currentUnits === units && !effect.disabled) return;
    await effect.update({
      disabled: false,
      [`flags.${MODULE_ID}.${EFFECT_FLAG}`]: true,
      [`flags.${MODULE_ID}.weight`]: next,
      [`flags.${MODULE_ID}.units`]: units,
      [`flags.${MODULE_ID}.version`]: 1,
      "system.changes": [exemptionChange(next)]
    }, { easyShops: { stockWeightExemption: true } });
    return;
  }

  const data = exemptionEffectData(next);
  data.flags[MODULE_ID].units = units;
  await actor.createEmbeddedDocuments("ActiveEffect", [data], { easyShops: { stockWeightExemption: true } });
}

function systemEncumbranceEffect(actor) {
  const EffectClass = CONFIG.ActiveEffect?.documentClass;
  const systemId = EffectClass?.ID?.ENCUMBERED
    ?? globalThis.dnd5e?.documents?.ActiveEffect5e?.ID?.ENCUMBERED
    ?? null;
  if (systemId && actor?.effects?.get?.(systemId)) return actor.effects.get(systemId);
  return actor?.effects?.find?.(effect => String(effect.id ?? "").startsWith("dnd5eencumbered")) ?? null;
}

async function clearSystemEncumbranceEffect(actor) {
  const effect = systemEncumbranceEffect(actor);
  if (!effect) return;
  try {
    await effect.delete({ easyShops: { stockWeightExemption: true } });
  } catch (error) {
    // If another dnd5e encumbrance hook already removed it, the desired state is
    // already reached. Suppress only the known missing-document race.
    if (!/does not exist/i.test(String(error?.message ?? error))) throw error;
  }
}

async function reconcileEncumbrance(actor) {
  if (typeof actor?.updateEncumbrance !== "function") return;
  try {
    await actor.updateEncumbrance({ easyShops: { stockWeightExemption: true } });
  } catch (error) {
    // dnd5e can report a stale static encumbrance effect if two document hooks
    // race. Retrying once after the document collection settles is safe.
    if (!/does not exist/i.test(String(error?.message ?? error))) throw error;
    await Promise.resolve();
    await actor.updateEncumbrance({ easyShops: { stockWeightExemption: true } });
  }
}

export async function beginStockWeightTransition(actor, { currentItems = null, nextPrepared = [] } = {}) {
  if (!actor || game.system.id !== "dnd5e") return 0;
  const key = actorKey(actor);
  if (key) mutatingActors.add(key);

  try {
    const currentWeight = await generatedStockWeight(actor, currentItems ?? generatedStockItems(actor));
    const nextWeight = await preparedStockWeight(actor, nextPrepared);
    const transitionWeight = roundWeight(Math.max(currentWeight, nextWeight));
    await setStockWeightExemption(actor, transitionWeight);
    await clearSystemEncumbranceEffect(actor);
    return transitionWeight;
  } catch (error) {
    if (key) mutatingActors.delete(key);
    throw error;
  }
}

export async function syncStockWeightExemption(actor) {
  if (!actor || game.system.id !== "dnd5e") return 0;
  const weight = await generatedStockWeight(actor);
  await setStockWeightExemption(actor, weight);
  await reconcileEncumbrance(actor);
  return weight;
}

export async function finishStockWeightTransition(actor) {
  const key = actorKey(actor);
  try {
    return await syncStockWeightExemption(actor);
  } finally {
    if (key) mutatingActors.delete(key);
  }
}

export async function abortStockWeightTransition(actor) {
  const key = actorKey(actor);
  try {
    return await syncStockWeightExemption(actor);
  } finally {
    if (key) mutatingActors.delete(key);
  }
}

function isManagedMerchant(actor) {
  if (!actor) return false;
  return Boolean(
    actor.getFlag?.(MODULE_ID, "merchantMode")
    || actor.getFlag?.(MODULE_ID, "shop")
    || actor.getFlag?.(MODULE_ID, "catalogShop")
  );
}

function scheduleStockWeightSync(actor) {
  if (!actor || !game.user?.isActiveGM || !isManagedMerchant(actor)) return;
  const key = actorKey(actor);
  if (!key || mutatingActors.has(key)) return;
  const prior = syncTimers.get(key);
  if (prior) clearTimeout(prior);
  syncTimers.set(key, setTimeout(async () => {
    syncTimers.delete(key);
    if (mutatingActors.has(key)) return;
    try {
      await syncStockWeightExemption(actor);
    } catch (error) {
      console.warn(`${MODULE_ID} | Could not synchronize merchant stock-weight exemption.`, error);
    }
  }, 150));
}

export function registerStockWeightHooks() {
  const onCreate = item => {
    if (!isManagedStockItem(item)) return;
    scheduleStockWeightSync(item.parent);
  };
  const onUpdate = item => {
    if (!isManagedStockItem(item)) return;
    scheduleStockWeightSync(item.parent);
  };
  const onDelete = item => {
    if (!isManagedStockItem(item)) return;
    scheduleStockWeightSync(item.parent);
  };
  Hooks.on("createItem", onCreate);
  Hooks.on("updateItem", onUpdate);
  Hooks.on("deleteItem", onDelete);
}

export async function initializeManagedMerchantWeightExemptions() {
  if (!game.user?.isActiveGM || game.system.id !== "dnd5e") return;
  for (const actor of game.actors ?? []) {
    const effect = stockExemptionEffect(actor);
    if (!isManagedMerchant(actor)) {
      if (effect) {
        try {
          await effect.delete({ easyShops: { stockWeightExemption: true } });
          await reconcileEncumbrance(actor);
        } catch (error) {
          console.warn(`${MODULE_ID} | Could not remove stale stock-weight exemption from ${actor.name}.`, error);
        }
      }
      continue;
    }
    try {
      await syncStockWeightExemption(actor);
    } catch (error) {
      console.warn(`${MODULE_ID} | Could not initialize stock-weight exemption for ${actor.name}.`, error);
    }
  }
}
