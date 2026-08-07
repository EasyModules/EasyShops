# Changelog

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
- Creates themed, level-aware merchants from installed Item and Spell compendiums.
- Includes twelve optional and combinable vendor specialties plus fully custom stock generation.
- Supports No Magic, Mixed Stock, and Magic Only inventories.
- Generates usable spell scrolls and concrete supported +1, +2, and +3 equipment variants.
- Includes package-aware ammunition prices and quantities, item previews, editable stock, and safe merchant refresh.
- Integrates with Item Piles and the EasyModules Hub.
