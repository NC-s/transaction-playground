# Transaction Playground

Two buyers each have a receipt for the last ticket. Inventory says zero. Which statement let the second sale through?

Open **index.html** directly in a modern browser. The page runs offline with fictional data and needs no installation, server or database. Switch between English and 繁體中文 at any step.

Choose **30s tour** to follow a paired sale and a recovered payment. **Engineering notes** explains the design and its limits. Press **?** for keyboard help. Outside form controls, use **Space** to play or pause, **←** and **→** to step, **D** to inspect the turning point and **R** to reset.

Press **T** to start the tour, **N** for engineering notes or **L** to copy the current setup. During the tour, use **Space** to pause or resume, **←** and **→** to move between steps and **Esc** to exit. Select **Keyboard shortcuts** to disable page shortcuts. The tour runs on the actual controls and leaves the example open for editing.

## First run

1. The page opens on the completed **Last ticket** run with **No guard**. Check the two receipt IDs. With one ticket at the start, remaining stock plus committed receipts should equal one.
2. Select **Inspect turning point**. Both buyers read one, then B waits for A to commit. B still writes the zero calculated from the old read.
3. Choose **Row lock**, **Version check** or **Atomic update** under **Compare outcomes**. Each protects the last ticket at a different point. Use **Replay**, **Step** or the event log to see where B stops.
4. Try **Retry** on either buyer after a checkout finishes. The log grows with each attempt. **Reset** removes these extra attempts.

## Replay two strategies together

Select **Side by side** in **Last ticket**. The strategy buttons set the left run. The right selector offers the other three choices. Press **Replay** and watch A’s commit bring both stocks to zero. Only **No guard** issues a second receipt. Check the per-run counters to see when a shorter schedule holds its current step.

**Inspect turning point** follows the left strategy. Switch from **No guard** to **Row lock** and back to return to step 09 of 11. Use **Jump to outcome** to follow final results instead. On phones, the inspection button sits beside the playback slider.

## Nine experiments

| Scenario | What to inspect |
| --- | --- |
| Last ticket | Two committed receipts with No guard, one with any of the other three strategies |
| Write failure | A rolls back its pending stock change and receipt. B can still buy the ticket. |
| Payment declined | A local authorisation fails before commit. No money moves. |
| Payment compensation | A $40 charge survives a failed inventory write. Stop the worker before a job exists, recover the missing refund and inspect every attempt. |
| Lost response | A commits but misses the reply. Reusing the same key retrieves the original receipt. |
| Concurrent retries | Two connections overlap. Compare matching keys, a changed fare, rollback and a new key. |
| Deadlock recovery | Compare opposite lock order with consistent lock order on lots 7 and 8. |
| Isolation levels | Compare B’s first and second reads, any serialization failure and the final quantity after a retry. |
| Write skew | Two people read the same count but leave different rows. Compare zero on duty under Repeatable Read with one after a Serializable retry. |

## Trace a refund

Choose **Payment compensation** and leave **Reply lost** selected.

1. Select **Crash after rollback**. The worker stops before saving a refund job. Check the $40 net charge, zero receipts, empty queue and saved order O-42.
2. Select **Restart worker**. The queue is still empty. **Run recovery worker** finds the cancelled order with a charge but no matching receipt or job and queues a refund. Select **SCAN** in the audit timeline to inspect the lookup.
3. Select **Send refund**. The provider has returned $40, but the order has no confirmation. **Retry with RF-42** retrieves RFND-1. **Reconcile** closes the verified job.
4. Select **Retry refund** twice. Both the order and the selected comparison row now count four requests. The provider still has one refund. **Replay** follows the recorded branch, including the crash. **Reset** clears it.

Try **Service error** to see a first attempt that moves no money. Switch to **Short refund** and inspect the $30 return against a $40 charge. **Check amount** leaves a $10 balance and sends the job to manual review. Automatic retries stay disabled. Without a crash, the normal schedule queues the refund immediately after rollback. All charges, jobs and worker actions are simulated in memory.

## Share a setup

**Copy setup** captures the current event, language, scenario, strategy, playback speed, paired strategy if active, ordered extra retries and recovery history. A hosted copy includes the origin and page path. A local file copies only the query string. Paste it into **Load setup** on another local copy or append it to your own file URL, replacing any existing query. If clipboard access fails, copy the selected text manually.

- `?lang=zh-Hant&scenario=overselling&strategy=unsafe&compare=atomic&step=9` opens paired playback at step 9.
- `?lang=en&scenario=compensation&strategy=refund-lost&recovery=crashed&step=5` opens the halted worker before restart.
- `?lang=en&scenario=compensation&strategy=refund-lost&recovery=recovered&retries=AA&step=17` restores four refund requests and one transfer.

Shared runs open paused. Up to 32 extra retries are supported per run. Reset to start a new run. Fragments, unrelated parameters and local paths stay out of the shared settings.

## 繁體中文

按「繁中」後選「30 秒導覽」。先比較兩個人搶最後一張票時，各種策略發出了多少張收據。再切換至「付款補償」，讓工作程序在回滾後當機，重新啟動並執行復原。檢查重試後的退款編號和淨扣款。改選「退款不足」時，40 美元只退回 30 美元，餘額 10 美元需人工跟進。

離線時按「複製設定」，在另一份相同示範按「載入設定」並貼上字串，即可從相同的事件繼續。

## Build and verify

Run these commands from this directory with Node.js 20 or newer. Rebuild after editing files under `src`. The check fails if the bundled page differs from the source.

```sh
node build.mjs
node build.mjs --check
node --test tests/engine.test.mjs
```

For browser checks, provide the `playwright` package and Chromium. Use Playwright’s installed Chromium or set `CHROME` to an existing executable path. The tests load the local file and intercept a simulated web host in memory.

```sh
node --test tests/browser.test.mjs tests/companion.test.cjs
```

For optional multi-session checks, use a non-root Unix account with Python 3.9+ and matching PostgreSQL tools `initdb`, `pg_ctl` and `psql` on PATH. The script creates a disposable cluster in a private temporary directory. It ignores inherited PostgreSQL connection settings. The default uses a Unix socket. Pass `--loopback` to use a password-protected random IPv4 loopback port instead.

```sh
python3 tests/postgres.py
```

The script prints 21 PASS lines. Five payment checks cover eligibility, competing scans after a worker disconnects, a lost response, inconsistent records and competing reconciliation attempts. The provider is a test ledger in the disposable cluster.

See [architecture](docs/architecture.md) for the model and verification scope and [design decisions](docs/design-decisions.md) for assumptions and limitations.

The **NC-s / Portfolio** link opens the existing public projects section in a new tab in the selected language. The link contains no local file path or scenario data. Running the demo itself needs no network access.
