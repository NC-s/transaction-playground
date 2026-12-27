# Architecture

## From a selection to an event

The page has a deterministic JavaScript model and a separate browser view. No database or network connection participates in playback. Open `index.html`, choose **Concurrent retries**, then select **Inspect turning point** to see the result of two overlapping requests.

| Source | Responsibility |
| --- | --- |
| `src/engine/lab.mjs` | Registers nine scenarios and their allowed strategies. Resolves URL settings, runs the selected schedule and finds the turning point. |
| `src/engine/compare.mjs` | Aligns two independent Last ticket schedules around A’s write, receipt and commit. Each side retains its own step counter. |
| `src/engine/events.mjs` | Creates a fresh experiment, two connection records and a journal. Each emission captures a deep copy of the current state. |
| `src/scenarios/checkout.mjs` | Runs the four checkout stories, including staged receipts, failed attempts and serial retries. |
| `src/scenarios/compensation.mjs` | Separates saved intent, volatile worker state, durable refund jobs and provider records. Stops at operator gates and verifies reconciliation. |
| `src/scenarios/skew.mjs` | Tracks two roster snapshots, pending departures, commit conflicts and the retry decision. |
| `src/scenarios/retries.mjs` | Models two connections claiming a unique account and request key while competing for inventory. |
| `src/scenarios/deadlock.mjs` | Tracks holders, requested lots, cycles, aborts and transaction attempts. |
| `src/scenarios/isolation.mjs` | Compares B’s reads and conditional write across three isolation levels. |
| `src/ui/view.mjs` and `labels.mjs` | Render the selected snapshot, playback controls, comparative results and translated labels. |
| `src/companion.js` and `src/companion.css` | Guide a bilingual tour through the same controls, present engineering notes and handle keyboard shortcuts. |
| `src/ui/template.html` and `theme.css` | Define page structure, focus styles and responsive layouts. |

A schedule returns an ordered array. Each event contains an actor, operation, bilingual title and explanation, illustrative SQL, a turning point flag and a snapshot. SQL snippets describe the event. A wait and its resolution may show the same statement twice because a single blocked statement resumed.

## What a snapshot means

- The shared stock, version and receipt map hold committed values. A reservation changes only the connection’s pending value until commit. An abort drops the pending changes and releases locks.
- A connection keeps its last observation separately. This lets the view show an old snapshot alongside a newer committed value.
- In the overlapping request exercise, claims represent uncommitted key ownership. A committed request stores the receipt and fare together. A rollback frees the key.
- In the audit, the centre card shows row locks for lots 7 and 8. A wait points from the blocked connection to the holder. Two opposite waits form the cycle.
- In the Before save variant, the worker first recovers an unlinked charge by looking up the provider record by order ID. The compensation exercise commits the order, amount, stable refund key and charge reference before attempting inventory changes. In the standard run a separate commit records the cancellation after rollback. A crash drops the in-memory task. Restart brings the worker online with an empty queue. The scan reconstructs the task only from a paid, cancelled order, checks for a receipt and a prior job, then inserts one job keyed by charge. The provider ledger is keyed independently by refund key.
- **Crash before cancellation** interrupts the worker immediately after inventory rollback. The order stays pending until the simulated service supplies a final decision. A sale consumes the ticket and creates one receipt. A matching cancellation records the outcome and inserts one refund job in a single snapshot. Neither step sends money.
- A crashed or restarted run ends at that event. Explicit recovery extends the schedule with the scan, queue, delivery and reconciliation. A completed recovery replay retains each of those steps.

The recovery caption follows the current event. A scan identifies an eligible order. Queueing creates a job without contacting the provider. Only the timeout frame describes a lost reply. A saved refund record prompts reconciliation, and a short refund can enter manual review. Rewinding the timeline restores that event’s prompt and action.

The view precomputes a run. Playback, seeking and language switching select snapshots without executing SQL. A completed checkout can append another request by rebuilding the schedule with the retry list. Switching scenarios or strategies clears those attempts. The active comparison row uses the end of the actual run, including appended attempts or a halted worker. Other rows show the default schedules for their strategies. The isolation comparison reads the first two SELECT events and the final observation separately, preserving an intervening SQLSTATE 40001.

Shared settings contain validated inputs to the scheduler and a bounded cursor. The browser rebuilds snapshots before clamping the cursor. It accepts no external SQL, ledger data or event descriptions.

## Offline bundle

Run `node build.mjs` after changes and `node build.mjs --check` before distributing the single page. The build concatenates local modules in dependency order inside one strict function, appends the tour script and inlines CSS. Keep named imports on one line, use declaration exports and avoid duplicate top-level names. Register new source modules in the build list. The build also bundles the plain text of the saved PostgreSQL run in `docs/postgres-17.txt`. The build has no package dependencies.

## Verification layers

| Command | Scope |
| --- | --- |
| `node --test tests/engine.test.mjs` | Checks all 32 configurations and 12 ordered strategy pairs, independent snapshots, bilingual event content, stock conservation, exception paths, worker recovery gates, conflicting cancellation evidence, bounded share inputs and released locks. |
| `node --test tests/browser.test.mjs` | Uses Playwright and Chromium for the built page, both languages, time controls, sharing, clipboard denial, stopped and completed refund replays, both final order decisions, isolation summaries and phone layouts. |
| `node --test tests/companion.test.cjs` | Checks the offline tour, keyboard controls, setup sharing and visible controls across screen sizes. |
| `python3 tests/postgres.py` | Uses independent sessions in a disposable PostgreSQL cluster. Confirms real blocking through `pg_blocking_pids`, then checks committed results, conflicts and recovery. |

The PostgreSQL script runs representative SQL schedules independently of the browser. It checks the four stock strategies, rollback after an SQL error or a local decline, four overlapping request cases, three isolation levels, both lock orders and two write-skew schedules. The request checks compare every saved row, including incomplete claims, and try to reclaim the rolled-back key. The roster checks verify each row after both transactions finish. The recovery check closes a database connection between rollback and enqueue, then races two independent scans. A local ledger simulates a lost reply by discarding a committed result. The scan excludes active purchases, unpaid orders and orders with receipts. Reconciliation rejects mismatched amounts, charge IDs, refund keys and original intents, plus unexpected receipts. Two workers race to close the matching job, with one successful update.

Four additional checks close a worker session before cancellation, reject mismatched decisions and race the sale and cancellation writers in both lock orders. The database script wraps the conditional update and queue scan in one transaction. It verifies that rolling back leaves the order pending and the queue empty. When cancellation commits first, a late sale cannot claim the order. When a sale commits first, a stale cancellation yields no job. The browser shows the same cancellation and queue insertion as a single illustrative SQL statement.

These checks do not contact a payment provider or interrupt a network. See the [quickstart](../README.md) for prerequisites.
