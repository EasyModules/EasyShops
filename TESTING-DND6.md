# EasyShops — D&D 5e 6 Item Resolution Test Gate

Target regression environment for 1.0.4:

- Foundry VTT 14.367
- D&D 5e 6.0.3
- Item Piles 3.3.4
- Item Piles: D&D 5e

## Read-only probe

After installing the test build, run this from a temporary Script macro as GM:

```js
await import(`/modules/easy-shops/tools/dnd6-resolution-probe.mjs?${Date.now()}`);
```

The probe rebuilds the EasyShops source index and materializes temporary in-memory item data only. It does not add, delete, or update Actor Items.

Expected on a world with both `dnd5e.items` and `dnd5e.equipment24` available:

- the overall result is `PASS`;
- legacy Armor of Resistance detection is `12/12`;
- Armor of Resistance resolves to a concrete resistance effect;
- Carpet of Flying keeps exactly one size activity;
- Manual of Golems keeps exactly one golem activity;
- Potion of Resistance keeps exactly one resistance effect;
- Ring of Spell Storing and Ioun Stone of Reserve are reported as fail-closed / blocked.

## Catalog Shop regression

1. Build a Catalog Shop with the 2014 Items pack selected and Magic Items enabled.
2. Confirm the old Armor of Resistance documents are not sold as raw unresolved items. They should be represented as resolved variant choices.
3. If the 2024 equipment pack is selected, confirm Armor of Resistance still uses the existing native 2024 base-item/profile picker.
4. Check Carpet of Flying and Manual of Golems: their permanent variants must be explicit before purchase.
5. Purchase one resolved legacy Armor of Resistance and confirm the received Item name and `system.traits.dr` effect match the chosen damage type.
6. Cancel a purchase after staging, retry it, and confirm the same stock/choice does not silently change permanent variant.
7. Confirm Ring of Spell Storing and Ioun Stone of Reserve are not automatically offered.

## Merchant Builder regression

1. Generate a magic-capable merchant using the 2014 Items source.
2. If an Armor of Resistance, Armor of Vulnerability, Dragon Scale Mail, Manual of Golems, Candle of Invocation, Prayer Beads, Robe of Useful Items, Bag of Beans, Deck of Illusions, Sovereign Glue, or legacy Deck of Many Things appears, create/refresh the merchant.
3. Open the actual embedded Item on the merchant. The permanent variant/initial state must already be resolved.
4. Reopen the builder and preview the same locked stock entry. Its resolved preview must remain stable for the same stock row.
5. Refresh the merchant without rerolling that row and confirm the resolved identity does not change.

## Release gate

Do not publish 1.0.4 stable if any known required-resolution item reaches a merchant or buyer with `flags.easy-shops.itemResolution.required === true` and `complete !== true`, or if a known unresolved source bypasses the resolution layer entirely.


## Physical base-price regression (test5)

After the read-only probe, verify the reported physical-base pricing checks are PASS. In particular, when the relevant SRD entries are installed:

- Chain Shirt Armor of Resistance should be 4,050 gp (4,000 + 50).
- Adamantine Breastplate should be 800 gp (400 + 400).
- Flame Tongue Greatsword should be 4,050 gp (4,000 + 50).

In Merchant Builder, these final prices must already be visible before **Refresh Merchant** is pressed. Price caps and generated-stock selection must use the same final value. Opening the embedded merchant Item after refresh must show the identical price.

## Stock-weight / encumbrance regression

1. Select an existing EasyShops curated merchant with enough stock to exceed the NPC's normal carrying capacity.
2. Run `await import(`/modules/easy-shops/tools/dnd6-resolution-probe.mjs?${Date.now()}`);` and confirm **Merchant stock weight exemption** is PASS.
3. Click **Refresh Merchant** and confirm no `ActiveEffect "dnd5eencumbered..." does not exist` notifications appear.
4. Open the merchant Actor and confirm the EasyShops stock-weight exemption effect has no status icon and that stock Items retain their normal weight values.
5. Buy/remove a heavy generated stock Item, wait briefly, rerun the probe, and confirm exemption weight decreases with remaining stock.
6. Add a manual heavy Item that is not EasyShops-generated and confirm it still contributes to encumbrance.
7. Switch the merchant to a Catalog Shop and confirm the previous stock-weight exemption is recalculated/removed when the lightweight catalog stock has no weight.
## Item Piles merchant UI regression (test7)

1. Open one EasyShops curated merchant and one EasyShops Catalog Shop as GM and as a player.
2. Confirm item rarities display as clean uppercase labels (COMMON, UNCOMMON, RARE, VERY RARE, LEGENDARY / ARTIFACT) rather than legacy localization keys.
3. Confirm the rarity text color matches the EasyShops rarity palette. Test at least one dnd5e 6 item that uses `system.rarities` and one legacy item using `system.rarity`.
4. Confirm EasyShops does not inject any attunement icon or attunement column into the Item Piles merchant UI.
5. Confirm the new **All Rarities** dropdown appears between the normal Item Piles controls and Sort By. Filter by at least Common, Rare, and Very Rare and verify only matching rendered rows remain visible.
6. While a rarity filter is active, use the native Item Piles text/type filters and then clear them. The EasyShops rarity filter must remain effective and must not change stock.
7. Buy an item while filtered and confirm price, quantity, inventory transfer, and Catalog Shop Choose & Buy behavior are unchanged.
8. Open a manually-created Item Piles merchant that is not managed by EasyShops and confirm none of the EasyShops rarity/filter UI is injected.


## Item Piles merchant UI regression (test8)

1. Open a narrow EasyShops merchant and confirm the native Item Piles grid remains aligned; EasyShops must not add an attunement column or rewrite the merchant grid.
2. Confirm nonmagical items display **MUNDANE** in neutral gray in the Rarity column rather than an empty cell.
3. Confirm **Mundane** appears in the rarity dropdown and filters to nonmagical stock only.
4. Confirm the rarity dropdown visually matches the native Item Piles controls (no bright browser-white field).
5. Confirm Common / Uncommon / Rare / Very Rare / Legendary / Artifact colors remain unchanged.
6. Confirm category headers and item rows remain aligned using the native Item Piles grid.
7. Buy a magic item and a mundane item and confirm the EasyShops rarity UI does not alter price, quantity, transfer, or Item Piles controls.


## Merchant inline attunement — test12

- Open an EasyShops Item Piles merchant containing items that require attunement.
- Confirm a small link icon appears immediately after the item name.
- Confirm Quantity, Rarity, Price, category headers, and sidebar controls do not move or overlap.
- Hover the icon and confirm the Foundry tooltip appears once.
- Confirm a non-attunement item has no icon.
