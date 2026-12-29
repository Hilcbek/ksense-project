# Ksense Healthcare API Assessment

## What the project does

This command-line program fetches all patients from the Ksense assessment API, gives each one a risk score, and builds three lists of patient IDs:

- **High risk:** total score of 4 or more
- **Fever:** temperature of 99.6 °F or more
- **Data quality issues:** blood pressure, temperature or age is missing or invalid

The API is unreliable on purpose. It limits requests, fails at random and changes its response format. The program either collects every patient or stops with an error. It never saves a partial result.

## Setup and commands

1. Install [Bun](https://bun.com/docs/installation):

   ```bash
   curl -fsSL https://bun.sh/install | bash
   ```

2. Install the dependencies and create the `.env` file:

   ```bash
   bun install
   cp .env.example .env
   ```

3. Put your API key in `.env`.

| Command | Action |
| --- | --- |
| `bun start` | Fetch, score, print and save the results in `output/` |
| `bun test` | Run all tests (they never call the real API) |
| `bun run typecheck` | Check the types |
| `bun run submit` | Dry run: show what would be sent, without sending it |
| `bun run submit --confirm` | Send the saved results once |

A run usually takes a few seconds. It can take longer when the API asks the program to wait.

## How it works

| File | Purpose |
| --- | --- |
| `src/config.ts` | Reads and checks the API key |
| `src/api.ts` | Requests pages, retries failures, removes duplicates, checks the total |
| `src/parsing.ts` | Turns raw values into valid numbers, or marks them invalid |
| `src/scoring.ts` | Scores one patient |
| `src/alerts.ts` | Scores all patients and builds the three lists |
| `src/index.ts` | Runs the steps above, then prints and saves the results |
| `scripts/submit.ts` | Sends the saved results |

**API behavior.** These points come from real responses:

- There are two formats. One has `data` and `pagination`. The other has `patients`, `total_records`, `current_page` and `per_page`. The program reads both.
- A `429` response gives the wait time as `retry_after` in the JSON body, not in a `Retry-After` header. The program supports both.

**Retries.** Rate limits, server errors, timeouts and unreadable responses are retried up to 6 times per page. Other errors, such as a wrong API key, stop the program at once.

**Completeness.** The number of patients received must match the total that the API reports. If it does not, the program exits with an error and saves nothing.

**Submitting.** The submit script sends the saved file, so what was reviewed is what gets sent. It never retries, because a failed request may still use one of the three attempts.

## Scoring rules

The total is the sum of three scores.

| Blood pressure (first match wins) | Points |
| --- | --- |
| Systolic ≥ 140 or diastolic ≥ 90 | 3 |
| Systolic ≥ 130 or diastolic ≥ 80 | 2 |
| Systolic ≥ 120 and diastolic < 80 | 1 |
| Lower than all of the above | 0 |

| Temperature (°F) | Points |
| --- | --- |
| ≥ 101.0 | 2 |
| ≥ 99.6 and < 101.0 | 1 |
| < 99.6 | 0 |

| Age | Points |
| --- | --- |
| Over 65 | 2 |
| 40 to 65 | 1 |
| Under 40 | 0 |

A missing or invalid value scores 0 for its own category only. If one half of a blood pressure reading is missing, the whole reading is invalid.

## Assumptions

The instructions do not cover these cases:

- Text that is fully numeric, such as `"98.6"`, is valid. Partly numeric text, such as `"98.6F"`, is invalid.
- Negative and non-finite numbers are invalid. A blood pressure value of 0 is also invalid.
- Unlikely numbers, such as age 130, are scored normally and printed as a warning.
- Only the three scored fields count as data quality issues. A missing name does not.
- If the same patient is received twice with different data, the first copy is used and a warning is printed.

None of these cases appeared in the data when the project was built, so they did not affect the results.

## How I verified this

### Checked against the real API

- Real responses were inspected before the API client was written.
- `bun start` ran five times. All five runs returned 47 patients, which matches the API's total, and saved identical files. Two of the runs were rate limited and recovered.
- A run with a wrong key stopped at the first `401` and did not change the saved results.
- The submit script was run as a dry run. Its payload matched `output/alerts.json`.

### Checked in other ways

- The scores and lists were calculated again by a separate Python script, written by Claude Code. All 47 totals and all three lists matched.
- Seven bugs were added on purpose to temporary copies of the code, such as changing a threshold or ignoring the total. The tests failed for every one.

### Edge cases tried in the tests

- Values on each side of every scoring threshold, and blood pressure readings where the two numbers are in different stages
- Missing, empty, partly numeric and non-numeric values
- Both response formats, missing pagination fields, duplicate patients and a wrong total
- Rate limits, server errors, network errors, timeouts and invalid JSON

### Checked by hand

TODO (me): Which patients did you score by hand from their raw values, and did your scores match the program's?

### What to test next with more time

- `bun start` as a whole against a local fake server, including its exit code and saved files
- Randomly generated inputs for the parsers
- Data that changes while the pages are being fetched

## AI usage

- **Claude** helped plan the project.
- **Claude Code** helped write the code, the tests and this README, and ran the automated checks described above.

**Something the AI got wrong.** Some of its first parser tests did not test what they claimed to. Bun's `test.each` splits an array into separate arguments, so a test for the invalid value `[45]` passed the valid number `45` to the parser instead. Two tests failed, which revealed the problem. A similar blood pressure test had been passing for the wrong reason. The parser was correct, and the tests were fixed.

TODO (me): Is this the example you want to use, or did you notice something else yourself while reviewing the code? What did you change or question?
