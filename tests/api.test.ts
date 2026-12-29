import { describe, expect, test } from "bun:test";
import { fetchAllPatients, type FetchPatientsOptions } from "../src/api";
import { loadApiKey } from "../src/config";

const patient = (n: number) => ({ patient_id: `P${n}`, age: 30 + n });
const json = (body: unknown, status = 200, headers = {}) => Response.json(body, { status, headers });

/** The API's main format. */
const page = (patients: object[], total: number, hasNext: boolean) =>
  json({ data: patients, pagination: { total, hasNext } });

type Step = Response | Error;

/** Replays the steps in order and records every request and delay. */
function setup(steps: Step[], options: Partial<FetchPatientsOptions> = {}) {
  const urls: string[] = [];
  const delays: number[] = [];
  const run = () =>
    fetchAllPatients({
      apiKey: "test-key",
      pageDelayMs: 1,
      random: () => 1,
      sleep: async (ms) => void delays.push(ms),
      fetch: async (url) => {
        urls.push(url);
        const step = steps[urls.length - 1];
        if (!step) throw new Error("the test made more requests than expected");
        if (step instanceof Error) throw step;
        return step;
      },
      ...options,
    });
  return { run, urls, delays };
}

const pageNumbers = (urls: string[]) => urls.map((url) => new URL(url).searchParams.get("page"));
const ids = (patients: Record<string, unknown>[]) => patients.map((p) => p.patient_id);

describe("pagination", () => {
  test("collects several pages in order", async () => {
    const { run, urls } = setup([
      page([patient(1), patient(2)], 3, true),
      page([patient(3)], 3, false),
    ]);
    const { patients, warnings } = await run();
    expect(ids(patients)).toEqual(["P1", "P2", "P3"]);
    expect(warnings).toEqual([]);
    expect(pageNumbers(urls)).toEqual(["1", "2"]);
    expect(urls[0]).toEndWith("/patients?page=1&limit=20");
  });

  test("handles the alternative format, mixed with the main one", async () => {
    const { run, urls } = setup([
      json({ patients: [patient(1), patient(2)], total_records: 5, current_page: 1, per_page: 2 }),
      page([patient(3), patient(4)], 5, true),
      json({ patients: [patient(5)], total_records: 5, current_page: 3, per_page: 2 }),
    ]);
    expect(ids((await run()).patients)).toEqual(["P1", "P2", "P3", "P4", "P5"]);
    expect(urls).toHaveLength(3);
  });

  test("without pagination fields, continues until an empty page and warns", async () => {
    const { run, urls } = setup([json({ data: [patient(1)] }), json({ data: [patient(2)] }), json({ data: [] })]);
    const { patients, warnings } = await run();
    expect(ids(patients)).toEqual(["P1", "P2"]);
    expect(urls).toHaveLength(3);
    expect(warnings).toHaveLength(1);
  });

  test("stops at the page limit instead of looping forever", async () => {
    const { run } = setup([page([patient(1)], 9, true), page([patient(2)], 9, true)], { maxPages: 2 });
    await expect(run()).rejects.toThrow("Stopped after 2 pages");
  });
});

describe("retries", () => {
  const success = () => page([patient(1)], 1, false);

  test("429 waits for the Retry-After header", async () => {
    const { run, delays } = setup([json({}, 429, { "Retry-After": "7" }), success()]);
    await run();
    expect(delays).toEqual([7000]);
  });

  test("429 waits for retry_after in the body, as the real API sends it", async () => {
    const { run, delays } = setup([json({ error: "Rate limit exceeded", retry_after: 12 }, 429), success()]);
    await run();
    expect(delays).toEqual([12_000]);
  });

  test("429 without a usable wait falls back to backoff", async () => {
    const { run, delays } = setup([json({}, 429), success()]);
    await run();
    expect(delays).toEqual([500]);
  });

  test("an extreme Retry-After fails instead of hanging", async () => {
    const { run, delays } = setup([json({}, 429, { "Retry-After": "86400" })]);
    await expect(run()).rejects.toThrow("86400s");
    expect(delays).toEqual([]);
  });

  test.each([
    ["500", () => json({}, 500)],
    ["503", () => json({ error: "Service temporarily unavailable" }, 503)],
    ["a network error", () => new Error("connection reset")],
    ["invalid JSON", () => new Response("<html>")],
    ["a 200 without a patient list", () => json({ message: "ok" })],
    ["a patient list with non-objects", () => json({ data: [null] })],
  ])("retries after %s", async (_name, failure) => {
    const { run, urls } = setup([failure(), success()]);
    expect(ids((await run()).patients)).toEqual(["P1"]);
    expect(pageNumbers(urls)).toEqual(["1", "1"]);
  });

  test("a request that hangs is timed out and retried", async () => {
    let calls = 0;
    const { run } = setup([], {
      timeoutMs: 5,
      fetch: (_url, init) => {
        if (++calls > 1) return Promise.resolve(success());
        return new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new Error("timed out")));
        });
      },
    });
    expect(ids((await run()).patients)).toEqual(["P1"]);
    expect(calls).toBe(2);
  });

  test("gives up after the maximum attempts, with growing but limited delays", async () => {
    const failures = Array.from({ length: 6 }, () => json({}, 500));
    const { run, urls, delays } = setup(failures, { maxDelayMs: 3000 });
    await expect(run()).rejects.toThrow("Page 1 failed after 6 attempts. Last problem: HTTP 500");
    expect(urls).toHaveLength(6);
    expect(delays).toEqual([500, 1000, 2000, 3000, 3000]);
  });

  test.each([400, 401, 404])("does not retry %i or reveal the key", async (status) => {
    const { run, urls } = setup([json({}, status)]);
    const error = await run().catch((e: unknown) => String(e));
    expect(error).toContain(`HTTP ${status}`);
    expect(error).not.toContain("test-key");
    expect(urls).toHaveLength(1);
  });
});

describe("completeness", () => {
  test("removes duplicates and warns only when their data differs", async () => {
    const { run } = setup([
      page([patient(1), patient(2)], 2, true),
      page([patient(1), { ...patient(2), age: 99 }], 2, false),
    ]);
    const { patients, warnings } = await run();
    expect(patients).toEqual([patient(1), patient(2)]);
    expect(warnings).toEqual(["P2 was received twice with different data; the first copy was used"]);
  });

  test("fails when the reported total does not match", async () => {
    const { run } = setup([page([patient(1)], 2, false)]);
    await expect(run()).rejects.toThrow("reported 2 patients but 1 were received");
  });

  test("records without an ID are kept and counted", async () => {
    const { run } = setup([page([patient(1), { age: 50 }], 2, false)]);
    expect((await run()).patients).toHaveLength(2);
  });
});

test("loadApiKey rejects missing, placeholder and malformed keys without printing them", () => {
  expect(loadApiKey({ KSENSE_API_KEY: "abc" })).toBe("abc");
  for (const key of [undefined, "", "your_key_here"]) {
    expect(() => loadApiKey({ KSENSE_API_KEY: key })).toThrow("not set");
  }
  expect(() => loadApiKey({ KSENSE_API_KEY: "sec ret" })).toThrow(/^(?!.*sec ret)/);
});
