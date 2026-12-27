# Transaction Playground

A customer paid $40 but received no ticket. The worker crashed before it could queue a refund. Can you recover the money if the provider also loses its reply?

[Resume the failed checkout](https://nc-s.github.io/transaction-playground/?scenario=compensation&strategy=refund-lost&recovery=crashed&step=5) · [繁體中文](https://nc-s.github.io/transaction-playground/?lang=zh-Hant&scenario=compensation&strategy=refund-lost&recovery=crashed&step=5) · [All experiments](https://nc-s.github.io/transaction-playground/)

[Recovery logic](src/scenarios/compensation.mjs) · [PostgreSQL tests](tests/postgres.py) · [Browser tests](tests/browser.test.mjs) · [Design decisions](docs/design-decisions.md) · [Run the suite](#build-and-verify)

![Reconciliation after two refund requests with the same key. The provider recorded one refund and the net charge is zero.](docs/refund.webp)

**Two requests, one refund, $0 net charge.** The order retains the original charge and refund key. The worker checks the provider’s saved result before closing the job. The browser simulates payments. A separate [PostgreSQL 17.12 test report](docs/postgres-17.txt) records 25 passing checks, including nine payment recovery checks across independent database sessions. Select **PostgreSQL · 25 passed** in the demo to inspect the saved output.

Open **index.html** directly in a modern browser. The page runs offline with fictional data and needs no installation, server or database. Switch between English and 繁體中文 at any step.

Choose **30s tour** to follow the rollback, crash, recovery scan, lost response and reconciliation. **Engineering notes** explains the design and its limits. Press **?** for keyboard help. Outside form controls, use **Space** to play or pause, **←** and **→** to step, **D** to inspect the turning point and **R** to reset.

Press **T** to start the tour, **N** for engineering notes or **L** to copy the current setup. During the tour, use **Space** to pause or resume, **←** and **→** to move between steps and **Esc** to exit. Select **Keyboard shortcuts** to disable page shortcuts. The tour runs on the actual controls and leaves the example open for editing.

## Explore the default last-ticket example

1. The page opens on the completed **Last ticket** run with **No guard**. Check the two receipt IDs. With one ticket at the start, remaining stock plus committed receipts should equal one.
2. Select **Inspect turning point**. Both buyers read one, then B waits for A to commit. B still writes the zero calculated from the old read.
3. Choose **Row lock**, **Version check** or **Atomic update** under **Compare outcomes**. Each protects the last ticket at a different point. Use **Replay**, **Step** or the event log to see where B stops.
4. Try **Retry** on either buyer after a checkout finishes. The log grows with each attempt. **Reset** removes these extra attempts.

## Replay two strategies together

Select **Side by side** in **Last ticket**. The strategy buttons set the left run. The right selector offers the other three choices. Press **Replay** and watch A’s commit bring both stocks to zero. Only **No guard** issues a second receipt. Check the per-run counters to see when a shorter schedule holds its current step.

**Inspect turning point** follows the left strategy. Switch from **No guard** to **Row lock** and back to return to step 09 of 11. Use **Jump to outcome** to follow final results instead. On phones, the inspection button sits beside the playback slider.

[Compare both strategies at the same event](https://nc-s.github.io/transaction-playground/?scenario=overselling&strategy=unsafe&compare=atomic&step=9).

![Two receipts for the last ticket under an unguarded write compared with one receipt after an atomic update](docs/pair.webp)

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

Start from [Payment compensation](https://nc-s.github.io/transaction-playground/?scenario=compensation&strategy=refund-lost&step=0) with **Reply lost** selected. The caption describes the current event. **Compare outcomes** lists the final results for the selected schedules.

1. Select **Crash after rollback**. The worker stops before saving a refund job. Check the $40 net charge, zero receipts, empty queue and saved order O-42.
2. Select **Restart worker**. The queue is still empty. **Run recovery worker** finds the cancelled order with a charge but no matching receipt or job and queues a refund. Select **SCAN** in the audit timeline to inspect the lookup. **Queue refund** advances one step from the scan. A queued job still shows zero requests.
3. Select **Send refund**. The provider has returned $40, but the order has no confirmation. **Retry with RF-42** retrieves RFND-1. **Reconcile** closes the verified job.
4. Select **Retry refund** twice. Both the order and the selected comparison row now count four requests. The provider still has one refund. **Replay** follows the recorded branch, including the crash. **Reset** clears it.

If the timeline stops at **Halted** or **Scan due**, press **Restart** or **Scan** in the playback bar. Both controls perform the same actions as the larger worker buttons. Replay alone cannot resolve the incident.

[Before save](https://nc-s.github.io/transaction-playground/?scenario=compensation&strategy=capture-gap&step=2) covers an earlier crash. CH-42 exists at the provider but the order still has no charge reference. Choose **Look up charge**, then **Save charge ID** to link the matching charge in a separate transaction. This model requires one matching USD capture. A missing or ambiguous match cannot be linked automatically. Only a later cancellation qualifies the order for a refund.

Try **Service error** to see a first attempt that moves no money. Switch to **Short refund** and inspect the $30 return against a $40 charge. **Check amount** leaves a $10 balance and sends the job to manual review. Automatic retries stay disabled. Without a crash, the normal schedule queues the refund immediately after rollback. All charges, jobs and worker actions are simulated in memory.

## What if the worker crashed before saving the cancellation?

Open [Crash before cancellation](https://nc-s.github.io/transaction-playground/?lang=en&scenario=compensation&strategy=refund-lost&recovery=before-cancel&step=5) and choose **Restart and check order**. The $40 charge survived the rollback. The order is still pending. A missing receipt alone cannot justify a refund, so the worker waits with zero jobs and zero requests.

The two buttons simulate final replies from the order service. Try both outcomes for the same starting state.

1. Choose **Sale confirmed**. A second worker issued ticket R-101 against the original charge. Stock is zero and no refund is due.
2. Choose **Try the other outcome**, then **Cancellation confirmed**. The worker verifies the decision against O-42, CH-42 and $40, checks that the order is still pending with no receipt, then records the cancellation and queues RF-42 together. Select **Send refund** to see the first request.

## Share a setup

Use **Copy link** on the website or **Copy setup** in the offline file. Both capture the current event, language, scenario, strategy, playback speed, paired strategy if active, ordered extra retries and recovery history. The website includes the origin and page path. A local file copies only the query string. Paste it into **Load setup** on another local copy or append it to your own file URL, replacing any existing query. If clipboard access fails, copy the selected text manually.

- `?lang=zh-Hant&scenario=overselling&strategy=unsafe&compare=atomic&step=9` opens paired playback at step 9.
- `?lang=en&scenario=compensation&strategy=refund-lost&recovery=crashed&step=5` opens the halted worker before restart.
- `?lang=en&scenario=compensation&strategy=refund-lost&recovery=recovered&retries=AA&step=17` restores four refund requests and one transfer.

Shared runs open paused. Up to 32 extra retries are supported per run. Reset to start a new run. Fragments, unrelated parameters and local paths stay out of the shared settings.

## 繁體中文

按「繁中」後選「30 秒導覽」，跟隨已扣款卻未能出票的訂單。工作程序當機後，按「重啟」及「掃描」找回退款工作。第一次退款回應遺失，沿用相同識別碼重試及對帳後，兩次請求只產生一次退款，淨扣款為零。按「PostgreSQL · 25 組通過」可查看測試紀錄。瀏覽器模擬流程，獨立資料庫測試使用模擬支付帳簿。改選「退款不足」時，40 美元只退回 30 美元，餘額 10 美元需人工跟進。

試試[保存取消紀錄前當機](https://nc-s.github.io/transaction-playground/?lang=zh-Hant&scenario=compensation&strategy=refund-lost&recovery=before-cancel&step=5)。按「重啟並查詢訂單」，即使找不到收據，尚未定案的訂單仍需等候。按「確認已售票」模擬訂單服務的回應，檢查收據 R-101 及零筆退款請求。再按「試另一個結果」及「確認已取消」。工作程序會核對訂單、扣款編號及金額，再於同一筆交易保存取消紀錄及排入退款工作。

上方提示會跟隨時間線步驟更新。排入退款工作後，向服務商送出的請求仍為零。回應遺失時，沿用 RF-42 重試。取回原有退款紀錄 RFND-1 後，下一步是對帳。

離線時按「複製設定」，在另一份相同示範按「載入設定」並貼上字串，即可從相同的事件繼續。

## Build and verify

Run `npm test` to check the generated page, transaction engine, browser UI and guided tour. The browser tests use the local file and intercept a simulated web host in memory. For the complete suite, including PostgreSQL, use `npm run test:all` after the prerequisites below.

### Browser setup

Use Node.js 20 or newer. The tested environment used Node.js 24.24.0, Playwright 1.62.1 and Chromium 158.0.8127.0. The version in [package.json](package.json) pins Playwright for testing. Chromium can also come from an existing installation via the `CHROME` environment variable.

```sh
npm install
npx playwright install chromium
npm test
```

The build and engine checks have no external dependencies. After editing `src`, run `node build.mjs`. Verify the generated page with `node build.mjs --check`. To run only the engine checks, use `node --test tests/engine.test.mjs`.

### PostgreSQL setup

Use a non-root Unix account with Python 3.9+ and matching PostgreSQL tools `initdb`, `pg_ctl` and `psql` on PATH. The script creates a disposable cluster in a temporary directory and ignores inherited PostgreSQL connection settings. The default uses a Unix socket. The npm command uses a password-protected random IPv4 loopback port.

```sh
npm run test:postgres
```

The script prints 25 PASS lines. The bundled report comes from a completed loopback run. Compare your output with [the saved run](docs/postgres-17.txt). Nine payment checks cover recovery eligibility, competing scans, a lost response, inconsistent records and competing reconciliation attempts. They also test a crash before cancellation, conflicting evidence, a sale winning the order lock and a cancellation winning the same lock. The provider is a test ledger in the disposable cluster.

See [architecture](docs/architecture.md) for the model and verification scope and [design decisions](docs/design-decisions.md) for assumptions and limitations.
