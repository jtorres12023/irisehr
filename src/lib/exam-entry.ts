import { z } from "zod";
export const phraseTargets = {
  complaint: "Chief complaint",
  history: "History & review of systems",
  binocular: "Binocular vision",
  dilation: "Dilation",
  assessment: "Assessment",
  plan: "Plan & follow-up",
  trials: "Trial lenses",
  fit: "Fit assessment",
  overRefraction: "Over-refraction",
} as const;
export const phraseTargetSchema = z.enum([
  "complaint",
  "history",
  "binocular",
  "dilation",
  "assessment",
  "plan",
  "trials",
  "fit",
  "overRefraction",
]);
export type PhraseTarget = keyof typeof phraseTargets;
export const quickPhraseSchema = z
  .object({
    label: z.string().trim().min(1).max(80),
    target: phraseTargetSchema,
    text: z.string().trim().min(1).max(5000),
  })
  .strict();
export type QuickPhrase = z.infer<typeof quickPhraseSchema> & { id: string; version: number };
export const phraseEventSchema = z
  .object({
    id: z.uuid(),
    phraseId: z.string().min(1).max(100),
    target: phraseTargetSchema,
    kind: z.enum(["INSERT", "UNDO"]),
    undoOf: z.uuid().optional(),
  })
  .strict();
export type PhraseEvent = z.infer<typeof phraseEventSchema>;
export function appendQuickPhrase(before: string, phrase: string) {
  return before ? `${before}${before.endsWith("\n") ? "" : "\n"}${phrase}` : phrase;
}

// Decimal arithmetic preserves off-step readings; changing an increment never rounds a value.
function decimal(value: string) {
  const normalized = value.trim().replace("−", "-");
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)) return null;
  const [whole, fraction = ""] = normalized.replace(/^[+-]/, "").split(".");
  if (
    fraction.length > 12 ||
    whole.length + fraction.length > 24 ||
    !Number.isFinite(Number(normalized))
  )
    return null;
  const scaled = BigInt((whole || "0") + fraction) * (normalized.startsWith("-") ? -1n : 1n);
  return { scaled, scale: fraction.length, plus: normalized.startsWith("+") };
}
export function stepMeasurement(
  value: string,
  increment: string,
  direction: 1 | -1,
  min?: number,
  max?: number,
): string | null {
  const current = decimal(value),
    step = decimal(increment);
  if (!current || !step || step.scaled <= 0n) return null;
  const scale = Math.max(current.scale, step.scale),
    factor = 10n ** BigInt(scale);
  let result =
    current.scaled * 10n ** BigInt(scale - current.scale) +
    BigInt(direction) * step.scaled * 10n ** BigInt(scale - step.scale);
  if (min !== undefined && result < BigInt(min) * factor) result = BigInt(min) * factor;
  if (max !== undefined && result > BigInt(max) * factor) result = BigInt(max) * factor;
  // A pre-existing out-of-range value must be corrected explicitly, not silently clamped.
  const number = Number(value.trim().replace("−", "-"));
  if ((min !== undefined && number < min) || (max !== undefined && number > max)) return null;
  const absolute = result < 0n ? -result : result;
  const digits = absolute.toString().padStart(scale + 1, "0");
  return `${result < 0n ? "-" : current.plus ? "+" : ""}${scale ? `${digits.slice(0, -scale)}.${digits.slice(-scale)}` : digits}`;
}
