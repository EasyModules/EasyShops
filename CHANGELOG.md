# Changelog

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
