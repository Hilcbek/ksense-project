import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { FetchLike } from "../src/api";
import { API_BASE_URL, loadApiKey } from "../src/config";
import type { Alerts } from "../src/types";

const CONFIRM_FLAG = "--confirm";
const TIMEOUT_MS = 30_000;

export interface SubmitOptions {
  args: string[];
  outputDir?: string;
  env?: Record<string, string | undefined>;
  fetch?: FetchLike;
  log?: (message: string) => void;
}

/** Shows the saved results and, only with --confirm, sends them once. */
export async function submit({
  args,
  outputDir = "output",
  env = process.env,
  fetch: send = (url, init) => fetch(url, init),
  log = console.log,
}: SubmitOptions): Promise<void> {
  const alerts = await readAlerts(join(outputDir, "alerts.json"));
  const payload = JSON.stringify(alerts, null, 2);
  log(payload);

  if (!args.includes(CONFIRM_FLAG)) {
    log(`\nDry run: nothing was sent. To submit, run: bun run submit ${CONFIRM_FLAG}`);
    return;
  }

  const apiKey = loadApiKey(env);
  log("\nSubmitting...");

  // Deliberately no retry: a request that looks failed may still use an attempt.
  let response: Response;
  let body: string;
  try {
    response = await send(`${API_BASE_URL}/submit-assessment`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": apiKey },
      body: payload,
      // Following a redirect could send the results a second time.
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    body = await response.text();
  } catch (error) {
    const reason = error instanceof Error ? error.message : "network error";
    throw new Error(`No complete response (${reason}). This may still have used an attempt.`);
  }

  // Printed before saving, so the score is visible even if the file cannot be written.
  log(`\nHTTP ${response.status}\n${formatBody(body)}`);
  log(`\nSaved ${await saveResponse(outputDir, response.status, body)}`);

  if (!response.ok) {
    throw new Error(`The API answered HTTP ${response.status}. This may still have used an attempt.`);
  }
}

async function readAlerts(path: string): Promise<Alerts> {
  const file = Bun.file(path);
  if (!(await file.exists())) throw new Error(`${path} does not exist. Run "bun start" first.`);

  let data: unknown;
  try {
    data = await file.json();
  } catch {
    throw new Error(`${path} is not valid JSON.`);
  }
  if (typeof data !== "object" || data === null) throw new Error(`${path} must contain an object.`);

  const lists = new Map<string, unknown>(Object.entries(data));
  const readList = (name: keyof Alerts): string[] => {
    const list = lists.get(name);
    if (!isUniqueIdList(list)) {
      throw new Error(`${path}: ${name} must be an array of unique, non-empty strings.`);
    }
    return list;
  };
  return {
    high_risk_patients: readList("high_risk_patients"),
    fever_patients: readList("fever_patients"),
    data_quality_issues: readList("data_quality_issues"),
  };
}

function isUniqueIdList(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every((id) => typeof id === "string" && id.trim() !== "") &&
    new Set(value).size === value.length
  );
}

async function saveResponse(outputDir: string, status: number, body: string): Promise<string> {
  const submittedAt = new Date().toISOString();
  const path = join(outputDir, `submission-${submittedAt.replaceAll(":", "-")}.json`);
  await mkdir(outputDir, { recursive: true });
  // "wx" fails instead of overwriting an earlier response.
  await writeFile(path, JSON.stringify({ submittedAt, status, body: parseBody(body) }, null, 2) + "\n", {
    flag: "wx",
  });
  return path;
}

function formatBody(body: string): string {
  const parsed = parseBody(body);
  return typeof parsed === "string" ? parsed : JSON.stringify(parsed, null, 2);
}

/** Falls back to the plain text, so an unexpected response is never lost. */
function parseBody(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return body;
  }
}

if (import.meta.main) {
  try {
    await submit({ args: process.argv.slice(2) });
  } catch (error) {
    console.error(`\nFailed: ${error instanceof Error ? error.message : error}`);
    process.exitCode = 1;
  }
}
