# Changelog

## 1.1.0 (2026-12-20)

- **First-Class DMG 2024 Support (`dnd-dungeon-masters-guide`):** Added `isDmg2024Pack` to `scripts/sources.mjs` with top official priority (`175`, above PHB 2024 `170` and SRD 2024 `160`), `"DMG 2024"` edition badge, and automatic inclusion in `recommendedPackIds()`.
- **Fixed PHB 2024 + SRD Magic Item Default Gap:** `recommendedPackIds()` now retains `dnd5e.equipment24` whenever DMG 2024 is absent even if PHB 2024 is active, so default merchants never lose 2024 SRD magic items.
- **D&D5e 6.1.1 & DMG 2024 Resolution Hardening:** Extended `detectResolutionKind` in `scripts/item-resolution.mjs` so 2024 special item resolutions (`Carpet of Flying`, `Manual of Golems`, `Universal Solvent`, `Potion of Resistance`) also match `dnd-dungeon-masters-guide.*` and `dnd-players-handbook.*`.
- **Localization (`en` + `pt-BR`):** Added `lang/en.json` and `lang/pt-BR.json` and wired localization into the Settings and Merchant Builder templates.
- **Automated Unit Tests:** Added `tests/sources.test.mjs` covering DMG/PHB/SRD/World priority, `recommendedPackIds`, DMG 2024 item resolution, and i18n key parity.
- Updated manifest verified compatibility to Foundry VTT `14.371` and D&D5e `6.1.1`, validated live alongside Item Piles, PHB/DMG 3.0.0, and DAS (`darsh-loot` + `dnd5e-combat`).

## 1.0.4

- Promoted the completed 1.0.4 work to a stable release after Foundry testing with D&D 5e 6.x.
- Made EasyModules Hub an optional recommended integration. EasyShops remains available through its managed macros, native settings, and `game.easyShops` API without the Hub.
- Restored merchant attunement as a small inline link icon placed inside the existing item-name text element.
- Attunement no longer creates a column, adds grid cells, changes grid spans, or rewrites Item Piles `grid-template-columns`.
- The icon reads `system.attunement` from the original EasyShops `sourceUuid`, avoiding the invalid `NaN` value produced by the current Item Piles D&D5e bridge on D&D 5e 6.
- Uses Foundry `data-tooltip` only (`Requires Attunement` / `Optional Attunement`) to avoid duplicate browser tooltips.
- Rarity labels/filter and all pricing, stock, purchase, item-resolution, and trade mechanics remain unchanged.

### Development history: test build 11

- Removed the EasyShops attunement UI from Item Piles merchants for now.
- Removed the injected attunement header/cells and all EasyShops grid rewriting associated with that column.
- Merchant rarity labels and the rarity filter remain unchanged.
- No pricing, stock, purchase, item-resolution, or Item Piles trade mechanics changed.

### Development history: test build 10

- Removed native browser `title` attributes from the EasyShops attunement header and item icons, preventing duplicate white browser tooltips alongside Foundry's dark `data-tooltip` UI.
- Kept `data-tooltip` and `aria-label` for Foundry tooltip behavior and accessibility.
- No grid, rarity, filter, pricing, stock, purchase, or resolution logic changed.

### Development history: test build 9

- Fixed the Item Piles merchant grid desynchronization introduced by the dedicated attunement column. Every category header now receives the same structural attunement cell as item rows; only the first header displays the icon, while later headers use invisible placeholders.
- No pricing, stock, purchase, rarity, or resolution logic changed.

### Development history: test build 8 — Merchant UI Alignment Polish

- Moved attunement out of the item-name area into a dedicated fixed-width column between **Quantity** and **Rarity**, preventing overlaps on long names and narrow merchant windows.
- Added a compact attunement header icon and preserved required/optional tooltips without changing item mechanics.
- Added **MUNDANE** as a neutral gray rarity label so nonmagical goods no longer leave the Rarity column blank; Mundane is also available in the rarity filter.
- Restyled the rarity filter to use Item Piles input colors, borders, and background variables instead of the browser-default white select.
- Kept category headers spanning the full merchant grid after the EasyShops attunement column is injected.
- UI-only update: no changes to stock generation, pricing, item resolution, purchases, or encumbrance behavior.

### Development history: test build 7 — Merchant Readability UI
- Added EasyShops-only Item Piles merchant UI enhancements without changing stock, pricing, purchase, or resolution logic.
- Replaced legacy/broken D&D 5e rarity localization output with compact uppercase rarity labels and EasyShops rarity colors.
- Supports D&D 5e 6 `system.rarities` and legacy `system.rarity`; when the current Item Piles D&D5e bridge leaves the rarity column blank, EasyShops fills the column by header index and falls back to an inline badge if needed.
- Added a compact attunement link icon beside item names with tooltip text; modern string and legacy numeric attunement values are supported.
- Added a client-side **Rarity** dropdown to the Item Piles merchant toolbar: All Rarities, Common, Uncommon, Rare, Very Rare, Legendary, and Artifact.
- The rarity filter only hides/shows rendered rows and never mutates Actor Items, stock quantities, prices, or Item Piles trade state.
- UI enhancements are restricted to merchants carrying EasyShops merchant flags, leaving ordinary manually-created Item Piles merchants untouched.

### Development history: test build 6 — Merchant Stock Weight Exemption
- Prevented EasyShops-generated merchant inventory from counting against the merchant NPC's carrying capacity while preserving the real item weights on the items themselves.
- Added an EasyShops-managed Active Effect that increases all D&D 5e encumbrance thresholds by exactly the current weight of EasyShops stock; personal/manual inventory continues to count normally.
- The exemption is installed before curated/catalog bulk inventory replacement, preventing the dnd5e 6 `dnd5eencumbered` ActiveEffect create/delete race seen during Refresh Merchant.
- Existing automatic dnd5e encumbrance effects are reconciled once after the exemption is established instead of being repeatedly created/deleted during the item batch.
- Stock-weight exemption automatically resynchronizes after generated stock quantity changes or is removed through sales.
- Switching between curated and catalog merchants recalculates/removes the exemption as appropriate; lightweight catalog offers remain effectively weightless.
- Added rollback-safe exemption restoration so a failed merchant refresh does not leave an inflated carrying-capacity bonus behind.
- Existing managed merchants are synchronized when EasyShops loads for the active GM.
- Extended the D&D 6 resolution probe to report the selected merchant's generated-stock weight versus its EasyShops exemption.

### Development history: test build 5 — Physical Base-Item Pricing
- Fixed concrete magic weapons, armor, shields, staves, and ammunition with `system.type.baseItem` being priced only at the magic-item value and omitting the mundane physical base cost.
- Official D&D 5e items now resolve their shop price as **magic value + mundane base value** during catalog construction, before stock generation, price-cap filtering, weighting, preview, or merchant creation.
- Base prices are discovered from the installed mundane item catalog and prefer the same rules generation (2014/2024), avoiding hardcoded equipment prices.
- Legacy examples now price correctly: Chain Shirt Armor of Resistance = 4,000 gp + 50 gp; Adamantine Breastplate = 400 gp + 400 gp; Flame Tongue Greatsword = 4,000 gp + 50 gp.
- Ammunition uses the mundane base's per-unit price when the magical offer represents a package.
- Third-party items with an explicit authored price are left unchanged to avoid double-counting a base price the author may already have included; third-party items priced by EasyShops fallback logic still receive the physical-base addition.
- Added price-integrity checks to the D&D 5e resolution probe.

### Development history: test build 4
- Hardened compendium indexing against malformed third-party Item schemas by requesting parent `system.description` data instead of nested `system.description.value`.
- Hardened resolution collection parsing so primitive `effects`/`activities`/table values are ignored instead of promoted into invalid entries.
- Hardened initial-use materialization when `system.uses` is unexpectedly non-object.
- Robe of Useful Items now fails closed on empty/invalid patch labels instead of creating an `Unknown Patch` activity.
- No intended changes to item resolution probabilities or merchant generation behavior from test3.

### Development history: test build 3 — Robe Scroll Resolution Hotfix

- Fixed Merchant Builder refresh failing when **Robe of Useful Items** rolls a Spell Scroll patch.
- Removed unsafe `system.source.rules` nested indexing from the composite-item spell resolver; third-party packs that index `system.source` as a primitive can no longer trigger Foundry's `Cannot create property 'rules' on number '1'` error.
- D&D 5e 6 now uses the official Spell List Registry as the first source for level 1–3 spells, with a safe `system.level`-only compendium-index fallback for world and third-party spell packs.
- Preserved deterministic Robe patch resolution and the fail-closed merchant refresh transaction: an actual unresolved composite item still leaves the existing merchant unchanged.

### Development history: test build 2 — Resolved Magic-Item Stock Integrity

- Added a centralized magic-item resolution gate so EasyShops does not place known incomplete treasure-state items into a merchant or purchase transaction.
- Added deterministic per-stock resolution seeds so a generated item keeps the same permanent variant across previews, retries, merchant refresh preparation, and catalog staging.
- Resolved all twelve legacy 2014 Armor of Resistance documents to a concrete damage resistance with a real transferable D&D 5e resistance effect before sale.
- Added concrete resolution for legacy Armor of Vulnerability, Dragon Scale Mail, Manual of Golems, and Candle of Invocation.
- Added 2024 resolution for Potion of Resistance, Carpet of Flying, and Manual of Golems when they are materialized outside the existing native enchantment-choice flow.
- Added treasure-state initialization for Necklace of Prayer Beads, Robe of Useful Items, Bag of Beans, Deck of Illusions, Sovereign Glue, 2024 Universal Solvent, and the legacy Deck of Many Things.
- Preserved official RollTable range weighting for randomly resolved variants instead of assigning equal probability to table outcomes.
- Added defensive normalization for malformed damage-type strings before resolved Active Effects are embedded.
- Catalog Shops now expose supported legacy permanent variants as concrete Choice Entry options instead of selling the unresolved parent item. Existing saved catalog rows are migrated to the new resolved-choice family when possible.
- Ring of Spell Storing and Ioun Stone of Reserve are temporarily excluded from automatic stock because a newly found instance requires GM-selected stored spells; EasyShops now fails closed rather than selling an incomplete item.
- Fixed curated-stock item previews so a resolved item's final name is not overwritten by the unresolved catalog name.
- Added a read-only D&D 5e 6 resolution probe and a focused regression checklist.

### Development history: test build 1 — D&D 5e 6.0 Compatibility & Source Resolution

- Added D&D 5e 6.0.3 compatibility for catalog indexing, rarity data, source prioritization, and 2024 enchantment handling while preserving D&D 5e 5.3.x fallbacks where safe.
- Rebuilt duplicate-source resolution around the active D&D 5e rules version and each item's `system.source.rules`. World compendiums remain explicit GM overrides; modern worlds prefer PHB 2024, then SRD 5.2/2024, then neutral sources, with 2014 as fallback. Legacy worlds prefer the corresponding 2014 sources.
- Added Player's Handbook 2024 recognition for the official `dnd-players-handbook` module and identifiable world-imported PHB 2024 packs.
- EasyShops defaults and the **Recommended for this world** action now respect D&D 5e `packSourceConfiguration`; packs disabled in the D&D 5e Compendium Browser remain manually selectable as an explicit EasyShops override.
- Preserved existing saved EasyShops source selections across the source-default migration instead of silently replacing a GM's configured packs.
- Updated catalog caching with an environment fingerprint covering D&D 5e version, rules version, Compendium Browser source configuration, and installed Item packs. The next catalog access rebuilds automatically when that environment changes.
- Added native D&D 5e 6 rarity support via `system.rarities`, retaining `system.rarity` only as a legacy fallback. This applies to catalog indexing, rarity caps, price fallbacks, and generated +1/+2/+3 variants.
- Indexed `system.activities` for installed Item packs so PHB 2024 enchantment templates remain detectable when premium PHB content is the preferred source.
- Kept native `EnchantActivity.applyEnchantment()` as the authoritative D&D 5e 6 path. The legacy manual Active Effect cloning fallback is now restricted to D&D 5e 5.x so a failed 6.x enchantment transaction rolls back instead of producing a partially-defined item.
- Added a short native-enchantment settle check for embedded Item / Item Piles timing before declaring a native application unsuccessful.
- Added Item Piles API sanity checks for the merchant/catalog transaction functions EasyShops requires.
- Updated source configuration labels to expose PHB/SRD edition and whether each pack is enabled by D&D 5e.
- Updated verified compatibility to Foundry VTT 14.367 and D&D 5e 6.0.3. Item Piles 3.3.4 remains the regression target.

## 1.0.3 — Catalog Shops, D&D 5e 2024 Item Choices & Performance Overhaul

- Added the separate **EasyShops — Catalog Shop** workflow for deterministic full-catalog merchants alongside the existing themed Merchant Builder.
- Added complete catalog groups for **Weapons & Ammunition**, **Armor & Shields**, **Magic Items**, and **Mundane Goods**, with support for fully manual catalog shops that use only individually added items.
- Added compact purchase-time **Choice Entries** for scalable D&D 5e items instead of flooding merchants with every concrete variant. Supported families include +1/+2/+3 weapons, armor, shields and ammunition, spell scroll levels, and D&D 5e 2024 enchantment-based magic items such as Vorpal Sword, Flame Tongue, Demon Armor, Armor of Resistance, Elven Chain, Luck Blade, and similar templates.
- Added native D&D 5e 5.3.3 enchantment materialization so purchased choices become real base weapons/armor with the system's own activities, effects, riders, properties, and restrictions rather than placeholder items.
- Added purchase-time item inspection with base-item mechanics, magical-property descriptions, search, option previews, final Item Piles pricing, and recoverable cancel/reselect flow.
- Reworked Catalog Shop storage around lightweight virtual offers. Full D&D item documents are materialized only when purchased, dramatically reducing compendium resolution, merchant update time, memory growth, and Item Piles hook pressure for large catalogs.
- Added GM-side choice validation and transaction handling so players do not need direct read access to the source compendium and abandoned staged purchases are cleaned safely.
- Added generation-aware **2014/2024** pricing and ammunition rules, including 2024 rarity-price fallbacks, spell-scroll prices, package quantities, and additive base-item pricing for enchantment templates.
- Added catalog deduplication between legacy 2014 variants and their 2024 template families, including Luck Blade and other scalable magic-item families.
- Improved template classification so concrete items with internal utility/enchantment mechanics (for example Animated Shield, Sentinel Shield, Dagger of Venom, Sun Blade, and similar items) remain concrete merchandise instead of incorrect Choice Entries.
- Fixed multi-profile magic items such as Armor of Vulnerability so mechanically distinct variants are clearly named and selectable.
- Added real public descriptions to lightweight catalog offers and mechanical summaries for 2024 mundane equipment whose compendium description is empty.
- Added clearer Item Piles categories for mundane and magical catalog stock, correct SHOP identification, and generated merchandise that is for sale by default while original NPC inventory remains protected.
- Improved Catalog Shop persistence, safe rebuilds, manual-item preservation, Curated/Catalog mode separation, token-name restoration, rollback behavior, and stale-preview protection.
- Redesigned the Catalog Shop choice dialogs for stable sizing, compact lists, item previews, consistent scrolling, and cleaner price/status labels.
- Improved the **EasyShops Configuration** window: D&D 5e **2024 SRD** and **2014 SRD** sources are now visually separated, pack IDs are fully readable, source metadata no longer squeezes names, and source-selection controls scale cleanly with the window.
- Added the public `game.easyShops.openCatalog()` API and managed **EasyShops — Catalog Shop** macro while preserving the existing `game.easyShops.open()` Merchant Builder API.
- Performed a broad cleanup and regression pass covering dead code, duplicate pricing/description logic, malformed dialog HTML, import integrity, merchant-builder generation, mixed 2014/2024 sources, Choice Entry validity, and Item Piles transaction edge cases.
- Expanded third-party notices with the required Creative Commons attribution statements for SRD 5.1 and SRD 5.2.1 plus MIT notices for the D&D 5e system, Item Piles, and Item Piles: D&D 5e.
- Verified this release on **Foundry VTT 14.365**, **D&D 5e 5.3.3**, and **Item Piles 3.3.4**.

## 1.0.2 — Configuration Redesign & Release Standardization

- Rebuilt the EasyShops configuration as a dedicated themed window matching the current EasyModules visual language.
- Added grouped compendium-source cards, live source/goods/spell totals, source search, SRD/system shortcuts, and filtered select/clear controls.
- Added a non-destructive Restore defaults action; restored choices are only persisted after Save Settings.
- Added a Rebuild index action for re-scanning installed Item and Spell compendiums.
- Added direct access through Game Settings → Configure Settings → Module Settings while preserving EasyModules Hub access.
- Standardized the package under EasyModules Software License — Version 1.0.
- Standardized Foundry compatibility metadata to v13 through v14.364 and raised the required EasyModules Hub version to 1.0.6.
- Standardized GitHub release metadata and the release asset name to `easy-shops.zip`.
- Updated README and compatibility documentation for the new configuration workflow.
- Fixed newly created merchants incorrectly marking EasyShops-generated stock as **Not For Sale** after protecting the actor's original inventory. Generated merchandise is now purchasable by default, while pre-existing NPC equipment remains protected.
- Inventory balancing and safe refresh behavior are otherwise unchanged.

## 1.0.1 — Foundry v13/v14 Compatibility Update

- Lowered the minimum Foundry VTT version to the v13 generation while retaining verification against 14.364.
- Made EasyModules Hub a required dependency.
- Updated release metadata and README requirements for Foundry v13/v14 support.
- Preserved the existing Item Piles and D&D 5e integration behavior.

## 1.0.0 — First Public Release

- First official public release of EasyShops.
- Creates themed, level-aware merchants from installed dnd5e Item and Spell compendiums.
- Includes twelve optional and combinable vendor specialties plus fully custom stock generation.
- Supports No Magic, Mixed Stock, and Magic Only inventories.
- Generates usable spell scrolls and concrete supported +1, +2, and +3 equipment variants.
- Includes package-aware ammunition prices and quantities, item previews, editable stock, and safe merchant refresh.
- Integrates with Item Piles and the EasyModules Hub.
