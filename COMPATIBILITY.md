# EasyShops Compatibility Notes

Release target: **EasyShops 1.0.3**

## Supported environment

- Foundry VTT: **v13-v14**
- Verified Foundry build: **14.365**
- D&D 5e: **5.3.0+**
- Verified D&D 5e build: **5.3.3**
- EasyModules Hub: **1.0.6+**
- Item Piles: **3.3.0+**
- Regression target for Catalog Shop transactions: **Item Piles 3.3.4**
- Item Piles: D&D 5e: required

## v1.0.3 regression coverage

The 1.0.3 release adds the Catalog Shop workflow and was regression-tested for:

- original Merchant Builder stock generation and safe refresh;
- deterministic Catalog Shop generation with 2014-only, 2024-only, mixed, and manual-only source configurations;
- lightweight catalog offers and purchase-time materialization;
- Item Piles merchant conversion, price lookup, trade flow, and merchant-row render hooks;
- D&D 5e 2024 external enchantment templates and concrete magic-item classification;
- +1/+2/+3 weapons, armor, shields, and ammunition;
- spell-scroll generation and 2014/2024 price separation;
- legacy/2024 catalog deduplication;
- cancel/reselect, abandoned purchase cleanup, buyer ownership validation, and rollback paths.

Major Foundry, D&D 5e, Item Piles, or Item Piles: D&D 5e updates should be regression-tested before the verified versions in `module.json` are increased.
