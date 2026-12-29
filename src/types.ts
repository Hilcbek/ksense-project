/** A patient record as received. Nothing about its fields can be trusted yet. */
export type RawPatient = Record<string, unknown>;

export type Parsed<T> = { valid: true; value: T } | { valid: false };

export interface BloodPressure {
  systolic: number;
  diastolic: number;
}

export type ScoredField = "blood_pressure" | "temperature" | "age";

export interface PatientAssessment {
  patientId: string;
  /** The values exactly as received, kept so a person can check the scores. */
  raw: Record<ScoredField, unknown>;
  scores: Record<ScoredField, number>;
  total: number;
  hasFever: boolean;
  invalidFields: ScoredField[];
  /** Valid but unlikely values that a person should look at. */
  warnings: string[];
}

/** The request body of POST /submit-assessment. */
export interface Alerts {
  high_risk_patients: string[];
  fever_patients: string[];
  data_quality_issues: string[];
}
