# Architecture

## From a selection to an event

The page has a deterministic JavaScript model and a separate browser view. No database or network connection participates in playback. Open `index.html`, choose **Concurrent retries**, then select **Inspect turning point** to see the result of two overlapping requests.

| Source | Responsibility |
| --- | --- |
| `src/engine/lab.mjs` | Registers nine scenarios and their allowed strategies. Resolves URL settings, runs the selected schedule and finds the turning point. |
| `src/engine/compare.mjs` | Aligns two independent Last ticket schedules around A’s write, receipt and commit. Each side retains its own step counter. |
| `src/engine/events.mjs` | Creates a fresh experiment, two connection records and a journal. Each emission captures a deep copy of the current state. |
| `src/scenarios/checkout.mjs` | Runs the four checkout stories, including staged receipts, failed attempts and serial retries. |
| `src/scenarios/compensation.mjs` | Separates the local reservation, refund intent and provider ledger. Checks the refund before closing the job. |
| `src/scenarios/skew.mjs` | Tracks two roster snapshots, pending departures, commit conflicts and the retry decision. |
| `src/scenarios/retries.mjs` | Models two connections claiming a unique account and request key while competing for inventory. |
| `src/scenarios/deadlock.mjs` | Tracks holders, requested lots, cycles, aborts and transaction attempts. |
| `src/scenarios/isolation.mjs` | Compares B’s reads and conditional write across three isolation levels. |
| `src/ui/view.mjs` and `labels.mjs` | Render the selected snapshot, playback controls, comparative results and translated labels. |
| `src/ui/template.html` and `theme.css` | Define page structure, focus styles and responsive layouts. |

A schedule returns an ordered array. Each event contains an actor, operation, bilingual title and explanation, illustrative SQL, a turning point flag and a snapshot. SQL snippets describe the event. A wait and its resolution may show the same statement twice because a single blocked statement resumed.

## What a snapshot means

- The shared stock, version and receipt map hold committed values. A reservation changes only the connection’s pending value until commit. An abort drops the pending changes and releases locks.
- A connection keeps its last observation separately. This lets the view show an old snapshot alongside a newer committed value.
- In the overlapping request exercise, claims represent uncommitted key ownership. A committed request stores the receipt and fare together. A rollback frees the key.
- In the audit, the centre card shows row locks for lots 7 and 8. A wait points from the blocked connection to the holder. Two opposite waits form the cycle.

The view precomputes a run. Playback, seeking and language switching select snapshots without executing SQL. A completed checkout can append another request by rebuilding the schedule with the retry list. Switching scenarios or strategies clears those attempts. Each comparison row uses a fresh run with its own strategy.

## Offline bundle

Run `node build.mjs` after changes and `node build.mjs --check` before distributing the single page. The build concatenates local modules in dependency order inside one strict function and inlines CSS. Keep named imports on one line, use declaration exports and avoid duplicate top-level names. Register new source modules in the build list. The build has no package dependencies.

## Verification layers

| Command | Scope |
| --- | --- |
| `node --test tests/engine.test.mjs` | Checks all 30 configurations and 12 ordered strategy pairs, independent snapshots, bilingual event content, stock conservation, exception paths and released locks. |
| `node --test tests/browser.test.mjs` | Uses Playwright and Chromium for the built page, both languages, time controls, sharing, clipboard denial and phone layouts. |
| `python3 tests/postgres.py` | Uses two independent sessions in a disposable PostgreSQL cluster. Confirms real blocking through `pg_blocking_pids`, then checks committed results, conflicts and recovery. |

The PostgreSQL script runs representative SQL schedules independently of the browser. It checks the four stock strategies, rollback after an SQL error or a local decline, four overlapping request cases, three isolation levels, both lock orders and two write-skew schedules. The request checks compare every saved row, including incomplete claims, and try to reclaim the rolled-back key. The roster checks verify each row after both transactions finish. It does not simulate network loss, test a payment provider or compare every browser frame to a database trace. See the [quickstart](../README.md) for prerequisites.
