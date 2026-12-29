import { API_BASE_URL } from "./config";
import { parsePatientId } from "./parsing";
import type { RawPatient } from "./types";

const PAGE_SIZE = 20;
const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface FetchPatientsOptions {
  apiKey: string;
  fetch?: FetchLike;
  sleep?: (ms: number) => Promise<unknown>;
  random?: () => number;
  log?: (message: string) => void;
  maxAttempts?: number;
  timeoutMs?: number;
  pageDelayMs?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  maxRetryAfterMs?: number;
  maxPages?: number;
}

export interface FetchPatientsResult {
  patients: RawPatient[];
  warnings: string[];
}

interface Page {
  patients: RawPatient[];
  total?: number;
  /** Undefined when the response has no usable pagination fields. */
  hasNext?: boolean;
}

type Attempt = { ok: true; page: Page } | { ok: false; reason: string; retryAfterMs?: number };

/** Fetches every patient, or throws. It never returns a partial list. */
export async function fetchAllPatients(options: FetchPatientsOptions): Promise<FetchPatientsResult> {
  const settings = withDefaults(options);
  const received: RawPatient[] = [];
  let reportedTotal: number | undefined;

  for (let pageNumber = 1; ; pageNumber++) {
    if (pageNumber > settings.maxPages) {
      throw new Error(`Stopped after ${settings.maxPages} pages without reaching the last one.`);
    }
    if (pageNumber > 1) await settings.sleep(settings.pageDelayMs);

    const page = await fetchPageWithRetries(pageNumber, settings);
    received.push(...page.patients);
    reportedTotal = page.total ?? reportedTotal;
    settings.log(`Page ${pageNumber}: ${page.patients.length} patients`);

    if (!(page.hasNext ?? page.patients.length > 0)) break;
  }

  const { patients, warnings } = removeDuplicates(received);
  if (reportedTotal === undefined) {
    warnings.push("The API did not report a total, so completeness could not be checked");
  } else if (reportedTotal !== patients.length) {
    throw new Error(`The API reported ${reportedTotal} patients but ${patients.length} were received.`);
  }
  return { patients, warnings };
}

function withDefaults(options: FetchPatientsOptions): Required<FetchPatientsOptions> {
  return {
    fetch: (url, init) => fetch(url, init),
    sleep: Bun.sleep,
    random: Math.random,
    log: () => {},
    maxAttempts: 6,
    timeoutMs: 10_000,
    pageDelayMs: 1_000,
    baseDelayMs: 500,
    maxDelayMs: 10_000,
    maxRetryAfterMs: 120_000,
    maxPages: 100,
    ...options,
  };
}

async function fetchPageWithRetries(
  pageNumber: number,
  settings: Required<FetchPatientsOptions>,
): Promise<Page> {
  for (let attempt = 1; ; attempt++) {
    const result = await attemptPage(pageNumber, settings);
    if (result.ok) return result.page;

    const { reason, retryAfterMs } = result;
    if (attempt >= settings.maxAttempts) {
      throw new Error(`Page ${pageNumber} failed after ${attempt} attempts. Last problem: ${reason}`);
    }
    if (retryAfterMs !== undefined && retryAfterMs > settings.maxRetryAfterMs) {
      throw new Error(`Page ${pageNumber}: the API asked for a ${retryAfterMs / 1000}s wait. Try later.`);
    }

    const delayMs = retryAfterMs ?? backoffDelay(attempt, settings);
    settings.log(`Page ${pageNumber}: ${reason}, retrying in ${(delayMs / 1000).toFixed(1)}s`);
    await settings.sleep(delayMs);
  }
}

/** Makes one request. Throws only for failures that a retry cannot fix. */
async function attemptPage(
  pageNumber: number,
  { apiKey, fetch, timeoutMs }: Required<FetchPatientsOptions>,
): Promise<Attempt> {
  let response: Response;
  let text: string;
  try {
    response = await fetch(`${API_BASE_URL}/patients?page=${pageNumber}&limit=${PAGE_SIZE}`, {
      headers: { "x-api-key": apiKey },
      signal: AbortSignal.timeout(timeoutMs),
    });
    text = await response.text();
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : "network error" };
  }

  const body = parseJson(text);

  if (response.status !== 200) {
    const reason = `HTTP ${response.status}`;
    if (!RETRYABLE_STATUSES.has(response.status)) {
      const hint = response.status === 401 ? " Check KSENSE_API_KEY." : "";
      throw new Error(`Page ${pageNumber} failed with ${reason}, which is not retried.${hint}`);
    }
    const retryAfterMs = response.status === 429 ? readRetryAfter(response.headers, body) : undefined;
    return { ok: false, reason, retryAfterMs };
  }

  const page = parsePage(body);
  return page ? { ok: true, page } : { ok: false, reason: "HTTP 200 without a patient list" };
}

/**
 * The API uses two formats and switches between them at random:
 *   { data: [...], pagination: { total, totalPages, hasNext, ... } }
 *   { patients: [...], total_records, current_page, per_page }
 */
function parsePage(body: unknown): Page | undefined {
  if (!isRecord(body)) return undefined;

  const patients = body.data ?? body.patients;
  if (!Array.isArray(patients) || !patients.every(isRecord)) return undefined;

  if (isRecord(body.pagination)) {
    const { total, hasNext } = body.pagination;
    return {
      patients,
      total: asCount(total),
      hasNext: typeof hasNext === "boolean" ? hasNext : undefined,
    };
  }

  const total = asCount(body.total_records);
  const currentPage = asCount(body.current_page);
  const perPage = asCount(body.per_page);
  const canTellNext = total !== undefined && currentPage !== undefined && perPage !== undefined;
  return { patients, total, hasNext: canTellNext ? currentPage * perPage < total : undefined };
}

/** This API puts the wait in the JSON body, but the standard header is supported too. */
function readRetryAfter(headers: Headers, body: unknown): number | undefined {
  const header = headers.get("retry-after")?.trim();
  if (header) {
    if (/^\d+$/.test(header)) return Number(header) * 1000;
    const date = Date.parse(header);
    if (!Number.isNaN(date)) return Math.max(0, date - Date.now());
  }
  const seconds = isRecord(body) ? body.retry_after : undefined;
  return typeof seconds === "number" && seconds >= 0 ? seconds * 1000 : undefined;
}

/** Exponential backoff. Jitter picks a point in the upper half of the delay. */
function backoffDelay(
  attempt: number,
  { baseDelayMs, maxDelayMs, random }: Required<FetchPatientsOptions>,
): number {
  const ceiling = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1));
  return ceiling * (0.5 + random() / 2);
}

/** Keeps the first copy of each patient. Records without an ID are all kept. */
function removeDuplicates(received: RawPatient[]): FetchPatientsResult {
  const byId = new Map<string, RawPatient>();
  const patients: RawPatient[] = [];
  const warnings: string[] = [];

  for (const patient of received) {
    const id = parsePatientId(patient.patient_id);
    const existing = id === undefined ? undefined : byId.get(id);
    if (existing) {
      if (!Bun.deepEquals(existing, patient)) {
        warnings.push(`${id} was received twice with different data; the first copy was used`);
      }
      continue;
    }
    if (id !== undefined) byId.set(id, patient);
    patients.push(patient);
  }
  return { patients, warnings };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : undefined;
}
