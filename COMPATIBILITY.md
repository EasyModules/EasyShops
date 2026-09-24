# EasyShops Compatibility Notes

Release: **EasyShops 1.0.4**

## Supported environment

- Foundry VTT: **v13-v14**
- Verified Foundry build: **14.367**
- D&D 5e: **5.3.0+**
- Verified D&D 5e build: **6.0.3**
- EasyModules Hub: **1.0.8+** (optional)
- Item Piles: **3.3.0+**
- Regression target for merchant/catalog transactions: **Item Piles 3.3.4**
- Item Piles: D&D 5e: required

## D&D 5e 6.0 compatibility work

The 1.0.4 compatibility work covers:

- source hierarchy aware of the world's D&D 5e rules version;
- PHB 2024 preference over redundant SRD 2024 content when appropriate;
- D&D 5e Compendium Browser `packSourceConfiguration` in automatic recommendations;
- item-level `system.source.rules` for mixed-edition source packs;
- D&D 5e 6 `system.rarities` with 5.x `system.rarity` fallback;
- PHB 2024 `system.activities` indexing for enchantment-template detection;
- native D&D 5e 6 enchantment application without the legacy manual-effect fallback;
- automatic catalog-cache invalidation when the D&D 5e source environment changes;
- Item Piles API sanity checks against the transaction functions used by EasyShops.

Explicit EasyShops source selections remain valid even when a source is disabled in the D&D 5e Compendium Browser. This is intentional: `packSourceConfiguration` controls recommendations/defaults, while a GM can still opt into another installed source manually.

Major Foundry, D&D 5e, Item Piles, or Item Piles: D&D 5e updates should be regression-tested before the verified versions in `module.json` are increased.

## Magic-item resolution gate

EasyShops now resolves known permanent treasure choices before an Item is embedded into a curated merchant or staged for a catalog purchase. The resolver covers legacy 2014 resistance/vulnerability armor families, Dragon Scale Mail, Manual of Golems, Candle of Invocation, Prayer Beads, Robe of Useful Items, and supported starting quantities, plus the corresponding 2024 non-enchantment cases such as Potion of Resistance and Carpet of Flying.

Resolved stock uses a stable per-row seed. Failed purchases, previews, or merchant preparation therefore do not reroll the underlying treasure state. Catalog choice rows store explicit resolution values instead.

`Ring of Spell Storing` and `Ioun Stone of Reserve` are deliberately excluded from automatic stock until stored spells can be represented safely. This is fail-closed behavior, not a missing compendium source.

D&D 5e 2024 external enchantment templates continue to use the native `EnchantActivity.applyEnchantment()` catalog path. This resolution layer is complementary: it handles item families that are not fully defined solely by that native enchantment path and legacy documents that predate it.


## Physical base-item pricing

For official D&D 5e concrete magic items that declare `system.type.baseItem`, EasyShops treats the source/fallback magic price as the magic component and adds the mundane base item's catalog value before the item enters stock. This happens during catalog construction so price caps, random-stock weighting, previews, saved stock, and the embedded Item all share the same resolved price. Mundane bases are resolved from installed catalog data with same-rules-generation preference. Explicit third-party authored prices are preserved unless EasyShops itself supplied the fallback magic value.

## Merchant encumbrance / stock weight

On D&D 5e 6.x, every embedded Item change causes the system to recalculate encumbrance and manage its static `dnd5eencumbered` ActiveEffect. A merchant refresh can replace dozens of Items in quick succession, which can otherwise create a stale create/delete race for that effect.

EasyShops 1.0.4 keeps the real weight on every stock Item, but adds an Actor ActiveEffect flagged `flags.easy-shops.stockWeightExemption` whose `system.attributes.encumbrance.bonuses.overall` bonus equals the weight of EasyShops-managed stock. The bonus is established before bulk mutation and synchronized after sales. Manual/personal NPC inventory is not included in the exemption and therefore continues to affect encumbrance normally.
