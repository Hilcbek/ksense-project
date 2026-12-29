import { parseAge, parseBloodPressure, parseTemperature } from "./parsing";
import type { BloodPressure, PatientAssessment, RawPatient, ScoredField } from "./types";

const STAGE_2 = { systolic: 140, diastolic: 90 };
const STAGE_1 = { systolic: 130, diastolic: 80 };
const ELEVATED_SYSTOLIC = 120;

const HIGH_FEVER_F = 101.0;
const FEVER_F = 99.6;

const SENIOR_ABOVE_AGE = 65;
const MIDDLE_AGE_FROM = 40;

// Values outside these ranges are scored normally but flagged for review.
// They are sanity limits chosen for this project, not medical definitions.
const LIKELY_AGE = { min: 0, max: 120 };
const LIKELY_TEMPERATURE_F = { min: 90, max: 110 };
const LIKELY_SYSTOLIC = { min: 60, max: 260 };
const LIKELY_DIASTOLIC = { min: 30, max: 160 };

/** Checks from the highest stage down, so mixed readings get the higher stage. */
export function scoreBloodPressure({ systolic, diastolic }: BloodPressure): number {
  if (systolic >= STAGE_2.systolic || diastolic >= STAGE_2.diastolic) return 3;
  if (systolic >= STAGE_1.systolic || diastolic >= STAGE_1.diastolic) return 2;
  if (systolic >= ELEVATED_SYSTOLIC) return 1;
  return 0;
}

export function scoreTemperature(fahrenheit: number): number {
  if (fahrenheit >= HIGH_FEVER_F) return 2;
  if (fahrenheit >= FEVER_F) return 1;
  return 0;
}

export function scoreAge(years: number): number {
  if (years > SENIOR_ABOVE_AGE) return 2;
  if (years >= MIDDLE_AGE_FROM) return 1;
  return 0;
}

/** Scores one patient. Invalid fields score 0 and are listed in invalidFields. */
export function assessPatient(patientId: string, patient: RawPatient): PatientAssessment {
  const raw = {
    blood_pressure: patient.blood_pressure,
    temperature: patient.temperature,
    age: patient.age,
  };
  const scores = { blood_pressure: 0, temperature: 0, age: 0 };
  const invalidFields: ScoredField[] = [];
  const warnings: string[] = [];
  let hasFever = false;

  const bloodPressure = parseBloodPressure(raw.blood_pressure);
  if (bloodPressure.valid) {
    const { systolic, diastolic } = bloodPressure.value;
    scores.blood_pressure = scoreBloodPressure(bloodPressure.value);
    if (
      !isWithin(systolic, LIKELY_SYSTOLIC) ||
      !isWithin(diastolic, LIKELY_DIASTOLIC) ||
      systolic <= diastolic
    ) {
      warnings.push(`unlikely blood pressure ${systolic}/${diastolic}`);
    }
  } else {
    invalidFields.push("blood_pressure");
  }

  const temperature = parseTemperature(raw.temperature);
  if (temperature.valid) {
    scores.temperature = scoreTemperature(temperature.value);
    hasFever = temperature.value >= FEVER_F;
    if (!isWithin(temperature.value, LIKELY_TEMPERATURE_F)) {
      warnings.push(`unlikely temperature ${temperature.value}`);
    }
  } else {
    invalidFields.push("temperature");
  }

  const age = parseAge(raw.age);
  if (age.valid) {
    scores.age = scoreAge(age.value);
    if (!isWithin(age.value, LIKELY_AGE)) warnings.push(`unlikely age ${age.value}`);
  } else {
    invalidFields.push("age");
  }

  const total = scores.blood_pressure + scores.temperature + scores.age;
  return { patientId, raw, scores, total, hasFever, invalidFields, warnings };
}

function isWithin(value: number, range: { min: number; max: number }): boolean {
  return value >= range.min && value <= range.max;
}
