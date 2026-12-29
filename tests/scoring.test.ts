import { describe, expect, test } from "bun:test";
import { assessPatient } from "../src/scoring";

// These go through assessPatient so parsing and scoring are tested together.
const healthy = { age: 30, blood_pressure: "110/70", temperature: 98.6 };
const assess = (fields: object) => assessPatient("P1", { ...healthy, ...fields });

test.each([
  ["119/79", 0], ["120/79", 1], ["129/79", 1], ["130/79", 2],
  ["119/80", 2], ["120/80", 2], ["139/89", 2], ["140/79", 3],
  ["119/90", 3], ["118/92", 3], ["145/70", 3], ["125/85", 2],
] as const)("blood pressure %s scores %i", (blood_pressure, points) => {
  expect(assess({ blood_pressure }).scores.blood_pressure).toBe(points);
});

test.each([
  [98.6, 0, false], [99.5, 0, false], [99.6, 1, true], [100.9, 1, true], [101.0, 2, true],
] as const)("temperature %d scores %i, fever: %p", (temperature, points, fever) => {
  const result = assess({ temperature });
  expect(result.scores.temperature).toBe(points);
  expect(result.hasFever).toBe(fever);
});

test.each([[39, 0], [40, 1], [65, 1], [66, 2]] as const)("age %i scores %i", (age, points) => {
  expect(assess({ age }).scores.age).toBe(points);
});

describe("invalid data scores 0 for its own category and is reported", () => {
  // The other two categories score points here, to show that they still count.
  const scoring = { age: 70, blood_pressure: "150/95", temperature: 101.5 };
  const points = { age: 2, blood_pressure: 3, temperature: 2 };

  test.each([
    ...["150/", "/90", "INVALID", "N/A", null, undefined, ""].map((v) => ["blood_pressure", v] as const),
    ...["TEMP_ERROR", "invalid", null, undefined, ""].map((v) => ["temperature", v] as const),
    ...["fifty-three", "unknown", null, undefined, ""].map((v) => ["age", v] as const),
  ])("%s = %p", (field, value) => {
    const result = assessPatient("P1", { ...scoring, [field]: value });
    expect(result.scores).toEqual({ ...points, [field]: 0 });
    expect(result.total).toBe(7 - points[field]);
    expect(result.invalidFields).toEqual([field]);
  });

  test("an absent field is treated like an invalid one", () => {
    const result = assessPatient("P1", { age: 70, temperature: 101.5 });
    expect(result.invalidFields).toEqual(["blood_pressure"]);
    expect(result.total).toBe(4);
  });
});

test("unlikely values are scored but flagged", () => {
  const result = assess({ age: 130, temperature: 120, blood_pressure: "80/120" });
  expect(result.total).toBe(7);
  expect(result.invalidFields).toEqual([]);
  expect(result.warnings).toHaveLength(3);
  expect(assess({}).warnings).toEqual([]);
});
