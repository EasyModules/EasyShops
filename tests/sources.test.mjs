import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  isDmg2024Pack,
  isPhb2024Pack,
  packEdition,
  packPriority,
  recommendedPackIds,
  sourceDescriptor
} from "../scripts/sources.mjs";
import { detectResolutionKind } from "../scripts/item-resolution.mjs";

function withGame({ rulesVersion = "modern", packConfig = {} } = {}, fn) {
  const prev = globalThis.game;
  globalThis.game = {
    system: { version: "6.1.1" },
    settings: {
      get(_ns, key) {
        if (key === "rulesVersion") return rulesVersion;
        if (key === "packSourceConfiguration") return packConfig;
        return undefined;
      }
    }
  };
  try { return fn(); }
  finally { globalThis.game = prev; }
}

test("recognizes DMG 2024 and PHB 2024 packs with 2024 edition and labels", () => {
  const dmg = { collection: "dnd-dungeon-masters-guide.equipment", metadata: { packageName: "dnd-dungeon-masters-guide", packageType: "module" } };
  const phb = { collection: "dnd-players-handbook.equipment", metadata: { packageName: "dnd-players-handbook", packageType: "module" } };
  assert.equal(isDmg2024Pack(dmg), true);
  assert.equal(isPhb2024Pack(phb), true);
  assert.equal(packEdition(dmg), "2024");
  assert.equal(packEdition(phb), "2024");
  withGame({ rulesVersion: "modern" }, () => {
    assert.equal(sourceDescriptor(dmg).editionLabel, "DMG 2024");
    assert.equal(sourceDescriptor(phb).editionLabel, "PHB 2024");
  });
});

test("priority order in modern mode: World > DMG 2024 > PHB 2024 > SRD 2024 > SRD 2014", () => {
  const world = { collection: "world.custom", metadata: { packageType: "world" } };
  const dmg = { collection: "dnd-dungeon-masters-guide.equipment", metadata: { packageName: "dnd-dungeon-masters-guide", packageType: "module" } };
  const phb = { collection: "dnd-players-handbook.equipment", metadata: { packageName: "dnd-players-handbook", packageType: "module" } };
  const srd24 = { collection: "dnd5e.equipment24", metadata: { packageType: "system" } };
  const srd14 = { collection: "dnd5e.items", metadata: { packageType: "system" } };

  withGame({ rulesVersion: "modern" }, () => {
    assert.ok(packPriority(world) > packPriority(dmg));
    assert.ok(packPriority(dmg) > packPriority(phb));
    assert.ok(packPriority(phb) > packPriority(srd24));
    assert.ok(packPriority(srd24) > packPriority(srd14));
  });

  withGame({ rulesVersion: "legacy" }, () => {
    assert.ok(packPriority(srd14) > packPriority(dmg));
    assert.ok(packPriority(srd14) > packPriority(phb));
  });
});

test("recommendedPackIds includes DMG 2024 + PHB 2024 when present, and keeps SRD 2024 equipment when DMG is absent", () => {
  const withDmg = {
    packs: [
      { id: "dnd-dungeon-masters-guide.equipment", sourceKind: "dmg2024", compatibleCount: 407, spellCount: 0, sourceEnabled: true },
      { id: "dnd-players-handbook.equipment", sourceKind: "phb2024", compatibleCount: 112, spellCount: 0, sourceEnabled: true },
      { id: "dnd-players-handbook.spells", sourceKind: "phb2024", compatibleCount: 0, spellCount: 390, sourceEnabled: true },
      { id: "dnd5e.equipment24", sourceKind: "srd2024", compatibleCount: 319, spellCount: 0, sourceEnabled: true },
      { id: "dnd5e.tradegoods", sourceKind: "srdShared", compatibleCount: 20, spellCount: 0, sourceEnabled: true }
    ]
  };
  withGame({ rulesVersion: "modern" }, () => {
    const ids = recommendedPackIds(withDmg);
    assert.ok(ids.includes("dnd-dungeon-masters-guide.equipment"));
    assert.ok(ids.includes("dnd-players-handbook.equipment"));
    assert.ok(ids.includes("dnd-players-handbook.spells"));
    assert.ok(ids.includes("dnd5e.tradegoods"));
  });

  const phbOnly = {
    packs: withDmg.packs.filter(p => p.id !== "dnd-dungeon-masters-guide.equipment")
  };
  withGame({ rulesVersion: "modern" }, () => {
    const ids = recommendedPackIds(phbOnly);
    assert.ok(ids.includes("dnd-players-handbook.equipment"));
    assert.ok(ids.includes("dnd5e.equipment24"));
  });
});

test("detectResolutionKind recognizes 2024 special resolutions for DMG 2024 items", () => {
  const prevFoundry = globalThis.foundry;
  globalThis.foundry = {
    utils: {
      getProperty(obj, path) {
        return String(path).split(".").reduce((acc, part) => acc?.[part], obj);
      }
    }
  };
  try {
    assert.equal(detectResolutionKind({ name: "Carpet of Flying", system: { identifier: "carpet-of-flying" } }, "dnd-dungeon-masters-guide.equipment"), "activity-size");
    assert.equal(detectResolutionKind({ name: "Manual of Golems", system: { identifier: "manual-of-golems" } }, "dnd-dungeon-masters-guide.equipment"), "activity-golem");
    assert.equal(detectResolutionKind({ name: "Universal Solvent", system: { identifier: "universal-solvent" } }, "dnd-dungeon-masters-guide.equipment"), "initial-d6-plus-1");
  } finally {
    globalThis.foundry = prevFoundry;
  }
});

test("en.json and pt-BR.json have matching localization keys", async () => {
  const en = JSON.parse(await readFile(new URL("../lang/en.json", import.meta.url), "utf8"));
  const pt = JSON.parse(await readFile(new URL("../lang/pt-BR.json", import.meta.url), "utf8"));
  const flatten = (obj, prefix = "") => Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === "object" ? flatten(v, `${prefix}${k}.`) : [`${prefix}${k}`]
  );
  assert.deepEqual(flatten(en).sort(), flatten(pt).sort());
});
