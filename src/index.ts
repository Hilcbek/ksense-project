import { assessPatients, buildAlerts } from "./alerts";
import { fetchAllPatients } from "./api";
import { loadApiKey } from "./config";
import type { Alerts, PatientAssessment } from "./types";

const ALERTS_PATH = "output/alerts.json";
const DETAILS_PATH = "output/details.json";

async function main(): Promise<void> {
  const fetched = await fetchAllPatients({ apiKey: loadApiKey(), log: console.log });
  const { assessments, warnings } = assessPatients(fetched.patients);
  const alerts = buildAlerts(assessments);

  printTable(assessments);
  printSummary(fetched.patients.length, alerts, [...fetched.warnings, ...warnings]);

  // Saved last, so a run that fails earlier never writes a partial result.
  await saveJson(ALERTS_PATH, alerts);
  await saveJson(DETAILS_PATH, assessments.map(toDetails));
  console.log(`\nSaved ${ALERTS_PATH} and ${DETAILS_PATH}`);
}

function printTable(assessments: PatientAssessment[]): void {
  console.table(
    assessments.map(({ patientId, raw, scores, total, invalidFields }) => ({
      ID: patientId,
      "Blood pressure": showRaw(raw.blood_pressure),
      Temperature: showRaw(raw.temperature),
      Age: showRaw(raw.age),
      "BP pts": scores.blood_pressure,
      "Temp pts": scores.temperature,
      "Age pts": scores.age,
      Total: total,
      Invalid: invalidFields.join(", "),
    })),
  );
}

function printSummary(patientCount: number, alerts: Alerts, warnings: string[]): void {
  console.log(`\nPatients: ${patientCount}`);
  for (const [name, ids] of Object.entries(alerts)) {
    console.log(`\n${name} (${ids.length}): ${ids.join(", ") || "none"}`);
  }
  console.log(`\nWarnings (${warnings.length})${warnings.length ? ":" : ""}`);
  for (const warning of warnings) console.log(`- ${warning}`);
}

/** Shows text in quotes, so that "45" and 45, or null and missing, look different. */
function showRaw(value: unknown): string {
  return value === undefined ? "(missing)" : JSON.stringify(value);
}

function toDetails({ patientId, raw, scores, total, invalidFields, warnings }: PatientAssessment) {
  return { patient_id: patientId, raw, scores, total, invalid_fields: invalidFields, warnings };
}

async function saveJson(path: string, data: unknown): Promise<void> {
  await Bun.write(path, JSON.stringify(data, null, 2) + "\n");
}

try {
  await main();
} catch (error) {
  console.error(`\nFailed: ${error instanceof Error ? error.message : error}`);
  console.error("No results were saved by this run.");
  process.exitCode = 1;
}
