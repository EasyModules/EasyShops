export const MODULE_ID = "easy-shops";
export const TEMPLATE = `modules/${MODULE_ID}/templates/shop-builder.hbs`;
export const SETTINGS_TEMPLATE = `modules/${MODULE_ID}/templates/settings.hbs`;
export const ITEM_PILES_ID = "item-piles";

export const ALLOWED_ITEM_TYPES = new Set(["weapon", "equipment", "consumable", "tool", "loot", "container", "backpack"]);
export const CURRENCY_TO_GP = Object.freeze({ cp: 0.01, sp: 0.1, ep: 0.5, gp: 1, pp: 10 });
export const RARITY_RANK = Object.freeze({ "": 0, common: 1, uncommon: 2, rare: 3, veryRare: 4, legendary: 5, artifact: 6 });
export const RARITY_LABEL = Object.freeze({ "": "Mundane", common: "Common", uncommon: "Uncommon", rare: "Rare", veryRare: "Very Rare", legendary: "Legendary", artifact: "Artifact" });

export const MAGIC_MODES = Object.freeze({
  none: { id: "none", label: "No Magic", icon: "fa-ban", description: "Exclude every magical item and generated spell scroll." },
  mixed: { id: "mixed", label: "Mixed Stock", icon: "fa-wand-sparkles", description: "Blend mundane and magical stock according to specialty, party level, and market." },
  only: { id: "only", label: "Magic Only", icon: "fa-sparkles", description: "Generate only magical stock, including weapons, armor, jewelry, potions, and scrolls." }
});

export const MAGIC_FALLBACK_PRICE = Object.freeze({ common: 100, uncommon: 500, rare: 5000, veryRare: 50000, legendary: 200000, artifact: 500000 });
export const SCROLL_META = Object.freeze({
  0: { price: 30, rarity: "common", icon: "icons/sundries/scrolls/scroll-plain-tan.webp" },
  1: { price: 50, rarity: "common", icon: "icons/sundries/scrolls/scroll-bound-black-tan.webp" },
  2: { price: 200, rarity: "uncommon", icon: "icons/sundries/scrolls/scroll-bound-blue-tan.webp" },
  3: { price: 300, rarity: "uncommon", icon: "icons/sundries/scrolls/scroll-bound-orange-tan.webp" },
  4: { price: 2000, rarity: "rare", icon: "icons/sundries/scrolls/scroll-bound-sealed-brown-grey.webp" },
  5: { price: 3000, rarity: "rare", icon: "icons/sundries/scrolls/scroll-bound-sealed-black-red.webp" },
  6: { price: 20000, rarity: "veryRare", icon: "icons/sundries/scrolls/scroll-bound-sealed-orange.webp" },
  7: { price: 25000, rarity: "veryRare", icon: "icons/sundries/scrolls/scroll-bound-sealed-black-orange.webp" },
  8: { price: 30000, rarity: "veryRare", icon: "icons/sundries/scrolls/scroll-bound-gold.webp" },
  9: { price: 100000, rarity: "legendary", icon: "icons/sundries/scrolls/scroll-bound-ruby-red.webp" }
});

export const SETTINGS = Object.freeze({ SOURCE_PACKS: "sourcePacks", LAST_CONFIGURATION: "lastConfiguration" });
export const SOURCE_DEFAULT_VERSION = 3;
export const SHOP_CONFIGURATION_VERSION = 5;
export const OFFICIAL_SRD_PACKS = Object.freeze([
  "dnd5e.equipment24",
  "dnd5e.spells24",
  "dnd5e.items",
  "dnd5e.tradegoods",
  "dnd5e.spells"
]);

export const MAGIC_RARITY_WEIGHTS = Object.freeze({
  1: { common: 0.35, uncommon: 0.65 },
  2: { common: 0.30, uncommon: 0.70 },
  3: { common: 0.22, uncommon: 0.58, rare: 0.20 },
  4: { common: 0.18, uncommon: 0.55, rare: 0.27 },
  5: { common: 0.16, uncommon: 0.51, rare: 0.30, veryRare: 0.03 },
  6: { common: 0.14, uncommon: 0.48, rare: 0.33, veryRare: 0.05 },
  7: { common: 0.12, uncommon: 0.45, rare: 0.36, veryRare: 0.07 },
  8: { common: 0.10, uncommon: 0.42, rare: 0.39, veryRare: 0.09 },
  9: { common: 0.08, uncommon: 0.38, rare: 0.42, veryRare: 0.12 },
  10: { common: 0.07, uncommon: 0.34, rare: 0.43, veryRare: 0.16 },
  11: { common: 0.06, uncommon: 0.30, rare: 0.43, veryRare: 0.20, legendary: 0.01 },
  12: { common: 0.05, uncommon: 0.27, rare: 0.42, veryRare: 0.24, legendary: 0.02 },
  13: { common: 0.04, uncommon: 0.24, rare: 0.40, veryRare: 0.28, legendary: 0.04 },
  14: { common: 0.03, uncommon: 0.21, rare: 0.38, veryRare: 0.32, legendary: 0.06 },
  15: { common: 0.03, uncommon: 0.18, rare: 0.35, veryRare: 0.36, legendary: 0.08 },
  16: { common: 0.02, uncommon: 0.15, rare: 0.32, veryRare: 0.40, legendary: 0.11 },
  17: { common: 0.02, uncommon: 0.12, rare: 0.29, veryRare: 0.42, legendary: 0.15 },
  18: { common: 0.01, uncommon: 0.10, rare: 0.26, veryRare: 0.44, legendary: 0.19 },
  19: { common: 0.01, uncommon: 0.08, rare: 0.23, veryRare: 0.45, legendary: 0.23 },
  20: { common: 0.01, uncommon: 0.06, rare: 0.20, veryRare: 0.46, legendary: 0.27 }
});

export const STOCK_CATEGORIES = Object.freeze({
  potions: { id: "potions", label: "Potions & Remedies", icon: "fa-flask", description: "Potions, healing supplies, remedies, and antitoxins." },
  scrolls: { id: "scrolls", label: "Spell Scrolls", icon: "fa-scroll", description: "Ready-to-use scrolls created from random installed spells.", requiresMagic: true },
  simpleWeapons: { id: "simpleWeapons", label: "Simple Weapons", icon: "fa-dagger", description: "Simple melee and ranged weapons." },
  martialWeapons: { id: "martialWeapons", label: "Martial Weapons", icon: "fa-swords", description: "Martial melee and ranged weapons." },
  armor: { id: "armor", label: "Armor & Shields", icon: "fa-shield-halved", description: "Light, medium, heavy armor, and shields." },
  magicMisc: { id: "magicMisc", label: "Other Magic Items", icon: "fa-wand-sparkles", description: "Wands, rods, staves, wondrous items, and magical equipment not covered by another stock category.", requiresMagic: true },
  tools: { id: "tools", label: "Tools & Utility", icon: "fa-screwdriver-wrench", description: "Artisan tools, kits, tactical devices, restraints, climbing gear, and other reusable utility equipment." },
  ammunition: { id: "ammunition", label: "Ammunition", icon: "fa-bullseye", description: "Arrows, bolts, bullets, and other ammunition." },
  poisons: { id: "poisons", label: "Poisons & Venoms", icon: "fa-skull-crossbones", description: "Poisons, venoms, toxins, and poisoner supplies." },
  jewelryGems: { id: "jewelryGems", label: "Jewelry & Gems", icon: "fa-gem", description: "Gems, rings, amulets, necklaces, and fine jewelry." },
  adventuring: { id: "adventuring", label: "Adventuring Gear", icon: "fa-backpack", description: "Travel gear, survival equipment, and general supplies." },
  provisions: { id: "provisions", label: "Food & Drink", icon: "fa-utensils", description: "Meals, beverages, water, rations, and other edible provisions." },
  containers: { id: "containers", label: "Containers", icon: "fa-box-open", description: "Pouches, packs, cases, chests, bottles, and similar containers." },
  sacred: { id: "sacred", label: "Sacred Goods", icon: "fa-hands-praying", description: "Holy implements, protective remedies, healing scrolls, ritual supplies, and faith-themed magic." },
  other: { id: "other", label: "Other Goods", icon: "fa-ellipsis", description: "Valid merchant goods that do not fit a more specific stock category." }
});

export const DEFAULT_CONFIGURATION = Object.freeze({
  profiles: ["general"],
  market: "town",
  partyLevel: 5,
  stockCount: 18,
  magicMode: "mixed",
  randomSpellScrolls: true,
  enabledCategories: ["potions", "simpleWeapons", "tools", "ammunition", "adventuring", "containers", "other"],
  categoriesCustomized: false,
  customerPrice: 1,
  buybackPrice: 0.5,
  tokenShopName: true
});

export const MARKET_PROFILES = Object.freeze({
  village: { id: "village", label: "Village", icon: "fa-house-chimney", stock: 11, priceMultiplier: 0.8, rarityCap: 3, magicMultiplier: 0.78, description: "Essentials, low quantities, and very limited magical stock." },
  town: { id: "town", label: "Town", icon: "fa-building", stock: 18, priceMultiplier: 1, rarityCap: 4, magicMultiplier: 1, description: "A reliable regional market with useful variety." },
  city: { id: "city", label: "City", icon: "fa-city", stock: 25, priceMultiplier: 1.7, rarityCap: 5, magicMultiplier: 1.24, description: "Broad selection, specialists, and stronger magical availability." },
  capital: { id: "capital", label: "Capital", icon: "fa-landmark", stock: 34, priceMultiplier: 3, rarityCap: 5, magicMultiplier: 1.62, description: "Elite suppliers, deep stock, and access to exceptional goods." }
});

export const SHOP_PROFILES = Object.freeze({
  general: {
    id: "general", label: "General Store", icon: "fa-basket-shopping",
    description: "Travel gear, provisions, tools, containers, and common supplies.",
    magicBias: 0.055,
    defaultCategories: ["potions", "simpleWeapons", "tools", "ammunition", "adventuring", "containers", "other"],
    weights: { adventuring: 11, food: 8, container: 7, tool: 6, trade: 5, ammunition: 4, healing: 3, potion: 2, weaponMelee: 1.5, weaponRanged: 1.5, armor: 0.7, shield: 0.5, general: 5 }
  },
  blacksmith: {
    id: "blacksmith", label: "Blacksmith", icon: "fa-hammer",
    description: "Weapons, armor, shields, ammunition, and metalworking tools.",
    magicBias: 0.18,
    defaultCategories: ["simpleWeapons", "martialWeapons", "armor", "ammunition", "tools"],
    weights: { weaponMelee: 13, weaponRanged: 9, armor: 12, shield: 10, ammunition: 9, smithing: 8 }
  },
  blackMarket: {
    id: "blackMarket", label: "Black Market", icon: "fa-user-secret",
    description: "Poisons, thieves' tools, concealable weapons, contraband, stolen valuables, and illicit magic.",
    magicBias: 0.26,
    defaultCategories: ["poisons", "simpleWeapons", "martialWeapons", "ammunition", "tools", "adventuring", "scrolls", "magicMisc", "jewelryGems", "other"],
    weights: { poison: 16, alchemy: 7, tool: 8, weaponMelee: 8, weaponRanged: 7, ammunition: 5, adventuring: 6, hunting: 3, scroll: 5, ring: 4, jewelry: 5, luxury: 5, general: 5, arcane: 4, wand: 3, rod: 3 }
  },
  herbalist: {
    id: "herbalist", label: "Herbalist", icon: "fa-leaf",
    description: "Herbal remedies, healing potions, venoms, ingredients, and field medicine.",
    magicBias: 0.2,
    defaultCategories: ["potions", "poisons", "tools", "containers"],
    weights: { healing: 15, potion: 13, poison: 10, alchemy: 9, food: 5, trade: 3, hunting: 2, container: 2 }
  },
  arcane: {
    id: "arcane", label: "Arcane Dealer", icon: "fa-wand-sparkles",
    description: "Spell scrolls, potions, focuses, wands, staves, rods, and arcane magic.",
    magicBias: 0.62,
    defaultCategories: ["scrolls", "potions", "magicMisc", "tools"],
    weights: { scroll: 20, potion: 13, healing: 5, arcane: 15, wand: 14, staff: 12, rod: 12, ring: 5, jewelry: 3, general: 4, tool: 1.5 }
  },
  artifacts: {
    id: "artifacts", label: "Magic Items", icon: "fa-sparkles",
    description: "A broad dealer in magical weapons, armor, consumables, jewelry, scrolls, and wondrous items.",
    magicBias: 0.82,
    requiresMagic: true,
    defaultCategories: ["scrolls", "potions", "simpleWeapons", "martialWeapons", "armor", "magicMisc", "ammunition", "jewelryGems", "sacred"],
    weights: { scroll: 11, potion: 8, healing: 5, arcane: 11, wand: 10, staff: 9, rod: 9, ring: 8, jewelry: 8, luxury: 6, weaponMelee: 7, weaponRanged: 7, armor: 7, shield: 6, ammunition: 5, general: 6, sacred: 5 }
  },
  jeweler: {
    id: "jeweler", label: "Jeweler", icon: "fa-ring",
    description: "Gems, jewelry, rings, necklaces, amulets, and magical adornments.",
    magicBias: 0.32,
    defaultCategories: ["jewelryGems"],
    weights: { jewelry: 18, ring: 16 }
  },
  temple: {
    id: "temple", label: "Temple Supplier", icon: "fa-hands-praying",
    description: "Holy implements, healing supplies, protective potions, restorative scrolls, and sacred magic.",
    magicBias: 0.28,
    defaultCategories: ["potions", "scrolls", "sacred", "tools", "magicMisc"],
    weights: { sacred: 18, healing: 15, potion: 9, scroll: 10, staff: 6, rod: 3, wand: 2, tool: 3, general: 2, jewelry: 3, ring: 3 }
  },
  hunter: {
    id: "hunter", label: "Hunter & Outfitter", icon: "fa-bow-arrow",
    description: "Ranged weapons, ammunition, survival gear, traps, hides, and provisions.",
    magicBias: 0.09,
    defaultCategories: ["simpleWeapons", "martialWeapons", "ammunition", "adventuring", "tools", "containers"],
    weights: { weaponRanged: 14, weaponMelee: 3, ammunition: 14, hunting: 12, adventuring: 7, food: 7, trade: 3, armor: 2.5, healing: 2, tool: 2, container: 2 }
  },
  luxury: {
    id: "luxury", label: "Magical Artifacts", icon: "fa-crystal-ball",
    description: "A focused collection of magical jewelry, wondrous objects, wands, rods, staves, and arcane curios.",
    magicBias: 0.72,
    requiresMagic: true,
    defaultCategories: ["magicMisc", "jewelryGems"],
    weights: { ring: 15, jewelry: 15, luxury: 12, arcane: 10, wand: 10, staff: 9, rod: 9, general: 8, sacred: 4 }
  },
  tavern: {
    id: "tavern", label: "Tavern & Inn", icon: "fa-martini-glass-citrus",
    description: "Ale, beer, wine, meals, water, and travel rations for an inn or tavern.",
    magicBias: 0,
    defaultCategories: ["provisions"],
    weights: { food: 18 }
  },
  caravan: {
    id: "caravan", label: "Traveling Caravan", icon: "fa-caravan",
    description: "Portable provisions, trade goods, tools, travel gear, remedies, curios, and a few unusual finds.",
    magicBias: 0.12,
    defaultCategories: ["potions", "simpleWeapons", "tools", "ammunition", "adventuring", "containers", "jewelryGems", "other"],
    weights: { food: 11, trade: 10, adventuring: 10, container: 8, tool: 7, healing: 5, potion: 4, weaponMelee: 3, weaponRanged: 2, ammunition: 3, jewelry: 4, luxury: 4, hunting: 4, general: 6 }
  }
});
