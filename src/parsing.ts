import type { BloodPressure, Parsed } from "./types";

const INVALID = { valid: false } as const;

// Matching the whole string rejects "" (which Number() turns into 0) and
// "53abc" (which parseInt() turns into 53). It also rejects negative numbers.
const NUMERIC_TEXT = /^\d+(\.\d+)?$/;

/** Accepts non-negative finite numbers, and strings that are entirely numeric. */
function parseNonNegativeNumber(raw: unknown): Parsed<number> {
  let value: number;
  if (typeof raw === "number") {
    value = raw;
  } else if (typeof raw === "string" && NUMERIC_TEXT.test(raw.trim())) {
    value = Number(raw.trim());
  } else {
    return INVALID;
  }
  return Number.isFinite(value) && value >= 0 ? { valid: true, value } : INVALID;
}

export function parseAge(raw: unknown): Parsed<number> {
  return parseNonNegativeNumber(raw);
}

export function parseTemperature(raw: unknown): Parsed<number> {
  return parseNonNegativeNumber(raw);
}

/** Parses "systolic/diastolic". If either half is unusable, so is the reading. */
export function parseBloodPressure(raw: unknown): Parsed<BloodPressure> {
  if (typeof raw !== "string") return INVALID;

  const parts = raw.split("/");
  if (parts.length !== 2) return INVALID;

  const systolic = parseNonNegativeNumber(parts[0]);
  const diastolic = parseNonNegativeNumber(parts[1]);
  if (!systolic.valid || !diastolic.valid) return INVALID;
  if (systolic.value === 0 || diastolic.value === 0) return INVALID;

  return { valid: true, value: { systolic: systolic.value, diastolic: diastolic.value } };
}

/** Returns undefined when the record has no ID that could be reported. */
export function parsePatientId(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  return raw.trim() || undefined;
}
