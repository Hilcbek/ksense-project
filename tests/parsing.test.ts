import { describe, expect, test } from "bun:test";
import { parseAge, parseBloodPressure, parsePatientId, parseTemperature } from "../src/parsing";

const invalid = { valid: false } as const;

// test.each spreads array rows into arguments, so a value that is itself an
// array only reaches the test intact when it is wrapped in a row.
const asRow = (value: unknown): [unknown] => [value];

describe("parseBloodPressure", () => {
  test("reads both numbers", () => {
    expect(parseBloodPressure("120/80")).toEqual({ valid: true, value: { systolic: 120, diastolic: 80 } });
    expect(parseBloodPressure(" 120 / 80 ")).toEqual({ valid: true, value: { systolic: 120, diastolic: 80 } });
  });

  test.each([
    "150/", "/90", "/", "INVALID", "INVALID_BP_FORMAT", "N/A", null, undefined, "", " ",
    "120", 120, "120/80/70", "120/80mmHg", "0/80", "120/0", "-120/80", "NaN/80", ["120", "80"], {},
  ].map(asRow))("rejects %p", (raw) => {
    expect(parseBloodPressure(raw)).toEqual(invalid);
  });
});

describe.each([
  ["parseTemperature", parseTemperature],
  ["parseAge", parseAge],
] as const)("%s", (_name, parse) => {
  test("accepts numbers and fully numeric text", () => {
    expect(parse(98.6)).toEqual({ valid: true, value: 98.6 });
    expect(parse("98.6")).toEqual({ valid: true, value: 98.6 });
    expect(parse(" 45 ")).toEqual({ valid: true, value: 45 });
    expect(parse(0)).toEqual({ valid: true, value: 0 });
  });

  test.each([
    "TEMP_ERROR", "invalid", "fifty-three", "unknown", null, undefined, "", "  ",
    "98.6F", "53abc", -1, "-1", NaN, Infinity, "Infinity", "0x10", "1e2", true, [45], {},
  ].map(asRow))("rejects %p", (raw) => {
    expect(parse(raw)).toEqual(invalid);
  });
});

test("parsePatientId accepts only non-empty strings", () => {
  expect(parsePatientId("DEMO001")).toBe("DEMO001");
  for (const raw of ["", "  ", null, undefined, 7, {}]) expect(parsePatientId(raw)).toBeUndefined();
});
