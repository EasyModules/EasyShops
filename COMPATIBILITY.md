# EasyShops Compatibility Notes

Release target: **EasyShops 1.0.2**

## Supported environment

- Foundry Virtual Tabletop: **v13 through v14**
- Verified Foundry build: **14.364**
- D&D 5e system: **5.3.0+**
- Verified D&D 5e system: **5.3.3**
- EasyModules Hub: **1.0.6+** (required)
- Item Piles: **3.3.0+** (required)
- Item Piles: D&D 5e (required)

## Foundry application layer

The Merchant Builder continues to use the legacy `Application` class, which remains available in the supported Foundry v13/v14 range. The new EasyShops configuration window also uses a dedicated `Application` subclass so the same interface can be opened from both the EasyModules Hub and Foundry's registered Module Settings menu.

This release does not monkey-patch Foundry application classes. It uses registered settings, public rendering APIs, hooks, compendium APIs, and documented module APIs.

## Settings

EasyShops stores two world-scoped objects:

- `sourcePacks` — the default compendium selection used by new Merchant Builders.
- `lastConfiguration` — the most recently persisted builder configuration used as a starting point for later sessions.

Both remain hidden as raw settings. A registered **EasyShops Configuration** menu provides direct access under Game Settings → Configure Settings → Module Settings. The EasyModules Hub opens the same configuration application.

## Compendium sources

EasyShops indexes installed Item and Spell compendiums at runtime. Official SRD packs are preferred as defaults when available, but third-party system/module packs can be enabled by the GM. The configuration window can rebuild the catalog cache without restarting the world.

No D&D item or spell documents are bundled by EasyShops.

## Item Piles boundary

EasyShops checks the required Item Piles modules before opening the Merchant Builder and resolves a replacement inventory before changing an existing merchant. Generated stock is flagged so refresh operations can remove EasyShops-generated Items while preserving actor features, spells, and manually added Items.

Because Item Piles is an external dependency, updates to its merchant or pricing APIs should be regression-tested before the verified dependency range is increased.

## Regression checklist

Before increasing verified compatibility, test at minimum:

1. Open EasyShops Configuration from the EasyModules Hub.
2. Open the same configuration from Foundry Module Settings.
3. Search, select, clear, restore defaults, save sources, and reopen the window.
4. Rebuild the source index after enabling an additional compendium.
5. Open a Merchant Builder from a selected NPC token.
6. Generate stock in No Magic, Mixed Stock, and Magic Only modes.
7. Preview, lock, reroll, remove, and edit generated entries.
8. Create a new Item Piles merchant.
9. Refresh an existing EasyShops merchant and verify manual Items/features remain intact.
10. Generate a spell scroll from an enabled Spell compendium.
11. Verify the managed EasyShops macro and `game.easyShops` public API.

## Known compatibility risk

The largest major-version risk is the legacy `Application` base class used by the Merchant Builder and configuration window. It is intentionally retained for this release to avoid unnecessary UI migration risk. If a future Foundry major removes that compatibility path, these windows should migrate to `ApplicationV2` while preserving their current data and event contracts.
