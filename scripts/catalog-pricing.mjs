/**
 * Resolve the raw GP price for one catalog offer option.
 *
 * Keep this calculation shared between the builder UI and the GM-side runtime
 * so the price displayed before purchase cannot drift from the price staged for
 * Item Piles. Merchant / buyer modifiers are applied later by Item Piles.
 */
export function resolveCatalogOptionPrice(choice, option) {
  if (choice?.choiceType === "scroll") {
    return choice?.priceMode === "fixed"
      ? Math.max(0, Number(choice?.fixedPriceGp ?? option?.priceGp ?? 0))
      : Math.max(0, Number(option?.priceGp ?? 0));
  }

  const base = Number(option?.basePriceGp ?? option?.sourcePriceGp ?? 0);
  switch (choice?.priceMode) {
    case "add": return Math.max(0, base + Number(choice?.surchargeGp ?? 0));
    case "fixed": return Math.max(0, Number(choice?.fixedPriceGp ?? option?.priceGp ?? 0));
    case "multiply": return Math.max(0, base * Number(choice?.multiplier ?? 1));
    case "upgrade": return Math.max(base, Number(choice?.floorGp ?? 0));
    default: return Math.max(0, Number(option?.priceGp ?? 0));
  }
}
