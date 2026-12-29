export const API_BASE_URL = "https://assessment.ksensetech.com/api";

const PLACEHOLDER_KEY = "your_key_here";

/** Bun loads .env automatically. The error messages never include the key. */
export function loadApiKey(env: Record<string, string | undefined> = process.env): string {
  const key = env.KSENSE_API_KEY?.trim();
  if (!key || key === PLACEHOLDER_KEY) {
    throw new Error("KSENSE_API_KEY is not set. Copy .env.example to .env and add your key.");
  }
  // fetch may quote an illegal header value in its error, which would print the key.
  if (!/^[\x21-\x7e]+$/.test(key)) {
    throw new Error("KSENSE_API_KEY contains spaces or unsupported characters.");
  }
  return key;
}
