import { z } from "zod";
import { digest } from "./manifest";
import type { FoundationBundle } from "./foundation-plan";
import { daySchema } from "../scheduling/calendar";
import { itemFields } from "../inventory/contract";
const source = z.strictObject({
  id: z.string(),
  url: z.url().refine((v) => new URL(v).protocol === "https:"),
  scope: z.string().min(5),
  checkedOn: daySchema,
});
const item = z.strictObject({
  key: z.string().regex(/^[a-z0-9.-]+$/),
  category: z.enum(["CONTACT_LENSES", "FRAMES", "SUPPLIES"]),
  manufacturer: z.string(),
  model: z.string(),
  displayModel: z.string().optional(),
  parameters: z.record(z.string(), z.union([z.string(), z.number(), z.null()])),
  sourceIds: z.array(z.string()),
  costMinor: z.number().int().min(0).max(1000000000),
  retailMinor: z.number().int().min(0).max(1000000000).nullable(),
  sku: z.string(),
});
export const catalogSchema = z.strictObject({
  schemaVersion: z.literal(1),
  packId: z.string().regex(/^[a-z][a-z0-9-]{1,80}$/),
  packVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
  phase: z.literal("16.1C"),
  market: z.literal("US"),
  verifiedOn: daySchema,
  pricing: z.literal("FICTIONAL_USD_ASSUMPTIONS"),
  sources: z.array(source),
  items: z.array(item).min(1).max(500),
});
export type Catalog = z.infer<typeof catalogSchema>;
const params: Record<string, [number, number, number, number]> = {
  "ACUVUE OASYS 1-Day with HydraLuxe": [8.5, 14.3, 90, 0],
  "1-DAY ACUVUE MOIST": [8.5, 14.2, 90, 0],
  "DAILIES TOTAL1": [8.5, 14.1, 90, 5],
  PRECISION1: [8.3, 14.2, 90, 5],
  TOTAL30: [8.4, 14.2, 6, 1],
  "MyDay daily disposable": [8.4, 14.2, 90, 5],
  "clariti 1 day sphere": [8.6, 14.1, 90, 10],
  Biofinity: [8.6, 14, 6, 1],
  "MyDay toric": [8.6, 14.5, 90, 0],
  "INFUSE One-Day": [8.6, 14.2, 90, 0],
  "Biotrue ONEday": [8.6, 14.2, 90, 0],
  "ULTRA Monthly": [8.5, 14.2, 6, 0],
};
export function validateCatalog(value: unknown) {
  const c = catalogSchema.parse(value),
    keys = new Set<string>(),
    skus = new Set<string>(),
    variants = new Set<string>(),
    sources = new Set(c.sources.map((s) => s.id));
  if (sources.size !== c.sources.length) throw new Error("Duplicate product source.");
  for (const i of c.items) {
    if (keys.has(i.key) || skus.has(i.sku)) throw new Error("Duplicate catalog identity or SKU.");
    keys.add(i.key);
    skus.add(i.sku);
    if (
      i.sourceIds.some((s) => !sources.has(s)) ||
      (i.category !== "SUPPLIES" && !i.sourceIds.length)
    )
      throw new Error("A verified product source is missing.");
    const p = i.parameters;
    if (i.category === "CONTACT_LENSES") {
      const f = params[i.model];
      if (
        !f ||
        p.baseCurve !== f[0] ||
        p.diameter !== f[1] ||
        !["RETAIL", "TRIAL"].includes(String(p.purpose)) ||
        p.lensesPerPack !== (p.purpose === "TRIAL" ? f[3] : f[2]) ||
        Number(p.lensesPerPack) < 1
      )
        throw new Error("Contact parameters or packaging do not match the selected source scope.");
      if (
        typeof p.sphere !== "number" ||
        p.sphere === 0 ||
        p.sphere < -6 ||
        p.sphere > 6 ||
        !Number.isInteger(p.sphere * 4)
      )
        throw new Error("Sphere is outside the curated verified range.");
      if (i.model === "MyDay toric") {
        if (![-0.75, -1.25].includes(Number(p.cylinder)) || ![90, 180].includes(Number(p.axis)))
          throw new Error("Unsupported curated toric combination.");
      } else if (p.cylinder !== null || p.axis !== null)
        throw new Error("Spherical products cannot acquire toric parameters.");
      if (p.purpose === "TRIAL" && i.retailMinor !== null)
        throw new Error("Trial packs must remain separate from retail pricing.");
    } else if (i.category === "FRAMES") {
      if (
        !/^(RX|OX)\d+[A-Z]?$/.test(i.model) ||
        typeof p.eyeSizeMm !== "number" ||
        p.eyeSizeMm < 40 ||
        p.eyeSizeMm > 65 ||
        !p.colorCode ||
        !p.color ||
        p.bridgeMm !== null ||
        p.templeMm !== null
      )
        throw new Error("Frame attributes exceed the verified source scope.");
    }
    const variant = digest({ manufacturer: i.manufacturer, model: i.model, parameters: p });
    if (variants.has(variant)) throw new Error("Duplicate physical variant.");
    variants.add(variant);
    catalogItem(c, i);
  }
  return c;
}
export function catalogItem(c: Catalog, i: Catalog["items"][number]) {
  const p = i.parameters,
    trial = p.purpose === "TRIAL";
  let name: string, variant: string, stockUnit: string;
  if (i.category === "CONTACT_LENSES") {
    const sphere = Number(p.sphere).toFixed(2),
      toric = p.cylinder === null ? "" : ` / ${Number(p.cylinder).toFixed(2)} × ${p.axis}°`;
    name = `${i.model} · ${sphere}${toric} · ${trial ? "trial " : ""}${p.lensesPerPack}-pack`;
    variant = `SPH ${sphere}${toric}; BC ${Number(p.baseCurve).toFixed(1)} / DIA ${Number(p.diameter).toFixed(1)} mm; ${trial ? "trial" : "retail"} ${p.lensesPerPack}-pack`;
    stockUnit = `${trial ? "trial pack" : "box"} (${p.lensesPerPack} lenses)`;
  } else if (i.category === "FRAMES") {
    name = `${i.manufacturer} ${i.displayModel || i.model} · ${p.colorCode} · ${p.eyeSizeMm} mm`;
    variant = `${p.color} (${p.colorCode}); eye ${p.eyeSizeMm} mm`;
    stockUnit = "frame";
  } else {
    name = i.model;
    variant = String(p.unit);
    stockUnit = String(p.unit);
  }
  const refs = i.sourceIds.map((id) => c.sources.find((s) => s.id === id)!.url).join(" ");
  return itemFields.parse({
    sku: i.sku,
    name,
    category: i.category,
    stockUnit,
    manufacturer: i.manufacturer,
    model: i.model,
    variant,
    active: true,
    notes:
      i.category === "SUPPLIES"
        ? "Fictional generic practice supply; unit, cost and retail are demo assumptions. Internal SKU; no manufacturer identifier."
        : `US product reference checked ${c.verifiedOn}. ${i.category === "FRAMES" ? "Color code and eye size verified; bridge/temple dimensions not supplied. " : ""}Costs, retail, stock, suppliers and lot/expiry data are fictional. Internal SKU, no manufacturer barcode. ${refs}`,
  });
}
export function catalogPlan(c: Catalog, b: FoundationBundle) {
  const dependency = (table: string, key: string) => {
    const r = b.records.find((r) => r.table === table && r.key === key);
    if (!r) throw new Error("Missing foundation dependency.");
    return String(r.data.id);
  };
  const fingerprint = digest(c),
    datasetId =
      "catalog-" +
      digest({
        foundation: b.plan.datasetId,
        pack: c.packId,
        version: c.packVersion,
        fingerprint,
      }).slice(0, 28);
  return {
    datasetId,
    packId: c.packId,
    packVersion: c.packVersion,
    foundationDatasetId: b.plan.datasetId,
    foundationFingerprint: b.plan.manifestFingerprint,
    manifestFingerprint: fingerprint,
    environmentFingerprint: b.plan.environmentFingerprint,
    snapshotId: b.plan.snapshotId,
    mode: b.plan.mode,
    anchorOn: b.plan.anchorOn,
    practiceId: dependency("Practice", "meadow-vision"),
    locations: [dependency("Location", "boise"), dependency("Location", "meridian")],
    target: b.plan.target,
    items: c.items.length,
    stocks: c.items.length * 2,
    contactVariants: c.items.filter((i) => i.category === "CONTACT_LENSES").length,
    frameVariants: c.items.filter((i) => i.category === "FRAMES").length,
    supplyVariants: c.items.filter((i) => i.category === "SUPPLIES").length,
    retailRates: c.items.filter((i) => i.retailMinor !== null).length,
    systemUserId: "catalog-importer-" + digest(datasetId).slice(0, 24),
    systemEmail: `catalog-importer.${digest(datasetId).slice(0, 16)}@iris.test`,
    willDelete: false,
    willOverwrite: false,
    externalDelivery: false,
  };
}
export type CatalogPlan = ReturnType<typeof catalogPlan>;
