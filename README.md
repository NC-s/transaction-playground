# Transaction Playground

Two buyers try to purchase the last ticket. Follow each request from the first read to the final receipt and see why a stock count of zero can hide an oversale.

Open **index.html** in a modern browser. The entire simulation runs locally, with no build, database, network requests or persistent storage. Switch between English and 繁體中文 at any step.

## Try it

1. Choose **Last ticket** and **No guard**. Press **Play** or **Step**. Both buyers read one ticket and write zero. Two receipts survive.
2. Select **Row lock** under **Compare outcomes**. Jump back in the event log to see the second locking read wait. With **Version check**, both buyers read immediately, then the second update fails its version check.
3. Choose **Write failure**. A rolls back both pending changes, letting B claim the ticket.
4. Choose **Lost response**. A recovers the original receipt with the same request key. After a run, select **Retry** on either card and inspect the appended events. **Reset** clears those attempts.

## Model boundaries

The centre card shows committed inventory. Buyer cards show private writes. Available tickets plus committed receipts should always equal one. A new row version appears only when an update commits.

A deterministic JavaScript model illustrates a single row under PostgreSQL-style READ COMMITTED semantics. SQL snippets are explanatory. All data is fictional. Each scenario uses a fixed order of events and serial retries. It omits concurrent retries of the same key, deadlocks, external payments and real network timing.
