import { parsePatientId } from "./parsing";
import { assessPatient } from "./scoring";
import type { Alerts, PatientAssessment, RawPatient } from "./types";

const HIGH_RISK_MIN_TOTAL = 4;

/** Scores every record that has an ID, and warns about those that do not. */
export function assessPatients(patients: RawPatient[]): {
  assessments: PatientAssessment[];
  warnings: string[];
} {
  const assessments: PatientAssessment[] = [];
  const warnings: string[] = [];

  patients.forEach((patient, index) => {
    const patientId = parsePatientId(patient.patient_id);
    if (patientId === undefined) {
      warnings.push(`Record ${index + 1} has no usable patient_id and cannot be listed`);
      return;
    }
    const assessment = assessPatient(patientId, patient);
    assessments.push(assessment);
    warnings.push(...assessment.warnings.map((warning) => `${patientId}: ${warning}`));
  });

  return { assessments, warnings };
}

export function buildAlerts(assessments: PatientAssessment[]): Alerts {
  return {
    high_risk_patients: idsWhere(assessments, (a) => a.total >= HIGH_RISK_MIN_TOTAL),
    fever_patients: idsWhere(assessments, (a) => a.hasFever),
    data_quality_issues: idsWhere(assessments, (a) => a.invalidFields.length > 0),
  };
}

/** Unique and sorted, so that repeated runs produce identical output. */
function idsWhere(
  assessments: PatientAssessment[],
  matches: (assessment: PatientAssessment) => boolean,
): string[] {
  return [...new Set(assessments.filter(matches).map((a) => a.patientId))].sort();
}
