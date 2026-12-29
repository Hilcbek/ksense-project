import { expect, test } from "bun:test";
import { assessPatients, buildAlerts } from "../src/alerts";
import type { RawPatient } from "../src/types";

const alertsFor = (...patients: RawPatient[]) => buildAlerts(assessPatients(patients).assessments);

test.each([
  { age: 45, bp: "120/80", temp: 98.6, total: 3, highRisk: false, fever: false, quality: false },
  { age: 67, bp: "140/90", temp: 99.2, total: 5, highRisk: true, fever: false, quality: false },
  { age: 70, bp: "150/", temp: 101.5, total: 4, highRisk: true, fever: true, quality: true },
  { age: 40, bp: "118/92", temp: 99.6, total: 5, highRisk: true, fever: true, quality: false },
])("age $age, BP $bp, temperature $temp", ({ age, bp, temp, total, highRisk, fever, quality }) => {
  const patient = { patient_id: "P1", age, blood_pressure: bp, temperature: temp };
  expect(assessPatients([patient]).assessments[0]?.total).toBe(total);
  expect(alertsFor(patient)).toEqual({
    high_risk_patients: highRisk ? ["P1"] : [],
    fever_patients: fever ? ["P1"] : [],
    data_quality_issues: quality ? ["P1"] : [],
  });
});

test("IDs are unique and sorted", () => {
  const feverish = { age: 30, blood_pressure: "110/70", temperature: 100 };
  const alerts = alertsFor(
    { ...feverish, patient_id: "P3" },
    { ...feverish, patient_id: "P1" },
    { ...feverish, patient_id: "P3" },
  );
  expect(alerts.fever_patients).toEqual(["P1", "P3"]);
});

test("missing unscored fields are not data quality issues", () => {
  const patient = { patient_id: "P1", name: null, age: 30, blood_pressure: "110/70", temperature: 98.6 };
  expect(alertsFor(patient).data_quality_issues).toEqual([]);
});

test("a record without a usable ID is reported, not dropped silently", () => {
  const { assessments, warnings } = assessPatients([{ age: 80, blood_pressure: "150/95", temperature: 102 }]);
  expect(assessments).toEqual([]);
  expect(warnings).toEqual(["Record 1 has no usable patient_id and cannot be listed"]);
});

test("unlikely values are passed on as warnings that name the patient", () => {
  const { warnings } = assessPatients([
    { patient_id: "P1", age: 130, blood_pressure: "110/70", temperature: 98.6 },
  ]);
  expect(warnings).toEqual(["P1: unlikely age 130"]);
});
