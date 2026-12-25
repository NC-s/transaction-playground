# Transaction Playground

Two buyers each have a receipt for the last ticket. Inventory says zero. Which statement let the second sale through?

Open **index.html** directly in a modern browser. The page runs offline with fictional data and needs no installation, server or database. Switch between English and 繁體中文 at any step.

## First run

1. The page opens on the completed **Last ticket** run with **No guard**. Check the two receipt IDs. With one ticket at the start, remaining stock plus committed receipts should equal one.
2. Select **Inspect turning point**. Both buyers read one, then B waits for A to commit. B still writes the zero calculated from the old read.
3. Choose **Row lock**, **Version check** or **Atomic update** under **Compare outcomes**. Each protects the last ticket at a different point. Use **Replay**, **Step** or the event log to see where B stops.
4. Try **Retry** on either buyer after a checkout finishes. The log grows with each attempt. **Reset** removes these extra attempts.

## Seven experiments

| Scenario | What to inspect |
| --- | --- |
| Last ticket | Two committed receipts with No guard, one with any of the other three strategies |
| Write failure | A rolls back its pending stock change and receipt. B can still buy the ticket. |
| Payment declined | A local authorisation fails before commit. No money moves. |
| Lost response | A commits but misses the reply. Reusing the same key retrieves the original receipt. |
| Concurrent retries | Two connections overlap. Compare matching keys, a changed fare, rollback and a new key. |
| Deadlock recovery | Compare opposite lock order with consistent lock order on lots 7 and 8. |
| Isolation levels | B reads before and after A commits, then attempts a conditional update. |

## Share a setup

On a web host, **Copy link** includes the page address and three settings. When opened as a file, **Copy setup** copies only the query string. Append it to your own copy of the file URL, replacing any existing query. For example, use `?lang=zh-Hant&scenario=concurrent&strategy=mismatch`. If clipboard access fails, copy the selected text manually. Playback position, extra retries and unrelated query parameters are omitted.

## Build and verify

Run these commands from this directory with Node.js 20 or newer. Rebuild after editing files under `src`. The check fails if the bundled page differs from the source.

```sh
node build.mjs
node build.mjs --check
node --test tests/engine.test.mjs
```

For browser checks, provide the `playwright` package and Chromium. Use Playwright’s installed Chromium or set `CHROME` to an existing executable path. The tests load the local file and intercept a simulated web host in memory.

```sh
node --test tests/browser.test.mjs
```

For optional two-session checks, use a non-root Unix account with Python 3.9+ and matching PostgreSQL tools `initdb`, `pg_ctl` and `psql` on PATH. The script creates a disposable cluster in a private temporary directory. It ignores inherited PostgreSQL connection settings. The default uses a Unix socket. Pass `--loopback` to use a password-protected random IPv4 loopback port instead.

```sh
python3 tests/postgres.py
```

See [architecture](docs/architecture.md) for the model and verification scope and [design decisions](docs/design-decisions.md) for assumptions and limitations.
