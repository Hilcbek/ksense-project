import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { submit } from "../scripts/submit";

const alerts = {
  high_risk_patients: ["P1", "P2"],
  fever_patients: ["P2"],
  data_quality_issues: [],
};

let outputDir: string;
beforeEach(async () => {
  outputDir = await mkdtemp(join(tmpdir(), "submit-test-"));
});
afterEach(() => rm(outputDir, { recursive: true }));

const saveAlerts = (data: unknown) => Bun.write(join(outputDir, "alerts.json"), JSON.stringify(data));

/** Runs submit with a fake fetch, so no test can reach the real API. */
async function run(args: string[], respond: () => Response | Error = () => Response.json({})) {
  const requests: { url: string; init: RequestInit }[] = [];
  const logs: string[] = [];
  let error: string | undefined;
  try {
    await submit({
      args,
      outputDir,
      env: { KSENSE_API_KEY: "test-key" },
      log: (message) => logs.push(message),
      fetch: async (url, init) => {
        requests.push({ url, init });
        const response = respond();
        if (response instanceof Error) throw response;
        return response;
      },
    });
  } catch (e) {
    error = String(e);
  }
  return { requests, output: logs.join("\n"), error };
}

const savedResponses = async () =>
  (await readdir(outputDir)).filter((name) => name.startsWith("submission-"));

test("without --confirm, prints the payload and makes no request", async () => {
  await saveAlerts(alerts);
  const { requests, output, error } = await run([]);
  expect(error).toBeUndefined();
  expect(requests).toHaveLength(0);
  expect(output).toContain("P1");
  expect(output).toContain("Dry run");
  expect(await savedResponses()).toEqual([]);
});

test("with --confirm, sends the saved lists once and keeps the response", async () => {
  await saveAlerts(alerts);
  const { requests, output, error } = await run(["--confirm"], () =>
    Response.json({ score: 91, attempts_remaining: 2 }),
  );
  expect(error).toBeUndefined();
  expect(requests).toHaveLength(1);
  expect(requests[0]?.url).toEndWith("/submit-assessment");
  expect(requests[0]?.init.method).toBe("POST");
  expect(JSON.parse(String(requests[0]?.init.body))).toEqual(alerts);
  expect(output).toContain('"attempts_remaining": 2');
  expect(output).not.toContain("test-key");

  const [file] = await savedResponses();
  expect(await Bun.file(join(outputDir, file ?? "")).json()).toMatchObject({
    status: 200,
    body: { score: 91, attempts_remaining: 2 },
  });
});

test.each([
  ["HTTP 500", () => new Response("server error", { status: 500 }), 1],
  ["HTTP 429", () => Response.json({ retry_after: 1 }, { status: 429 }), 1],
  ["a network error", () => new Error("connection reset"), 0],
] as const)("does not retry after %s", async (_name, respond, savedCount) => {
  await saveAlerts(alerts);
  const { requests, error } = await run(["--confirm"], respond);
  expect(requests).toHaveLength(1);
  expect(error).toContain("may still have used an attempt");
  expect(await savedResponses()).toHaveLength(savedCount);
});

test("a second submission does not overwrite the first response", async () => {
  await saveAlerts(alerts);
  await run(["--confirm"]);
  await Bun.sleep(2); // the file name contains the time in milliseconds
  await run(["--confirm"]);
  expect(await savedResponses()).toHaveLength(2);
});

test.each([
  ["a missing list", { high_risk_patients: [], fever_patients: [] }],
  ["a list that is not an array", { ...alerts, fever_patients: "P2" }],
  ["a duplicate ID", { ...alerts, fever_patients: ["P2", "P2"] }],
  ["an empty ID", { ...alerts, fever_patients: [" "] }],
  ["a non-text ID", { ...alerts, fever_patients: [2] }],
  ["null", null],
])("rejects a results file with %s", async (_name, data) => {
  await saveAlerts(data);
  const { requests, error } = await run(["--confirm"]);
  expect(error).toBeDefined();
  expect(requests).toHaveLength(0);
});

test("rejects a missing or malformed results file", async () => {
  expect((await run(["--confirm"])).error).toContain("bun start");
  await Bun.write(join(outputDir, "alerts.json"), "{ not json");
  const { requests, error } = await run(["--confirm"]);
  expect(error).toContain("not valid JSON");
  expect(requests).toHaveLength(0);
});
