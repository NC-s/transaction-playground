# Design decisions and assumptions

## Start with a broken sale

The first screen shows the completed **Last ticket** run with **No guard**. Both buyers have a receipt and the counter reads zero. Select **Inspect turning point** to examine B’s stale write, then use **Compare outcomes** to try another strategy.

Every checkout starts with one unit of lot 7 at version zero. Each committed receipt represents one unit. At each step, committed stock plus committed receipts should equal one. The unsafe schedule deliberately violates this rule. A stock check for negative values alone would miss the oversale.

## Compare the same two writers

Normal checkouts assume PostgreSQL-style Read Committed semantics. An update can wait even when a previous read took no row lock. One fixed order makes it possible to replay precisely where each strategy makes a different decision.

| Strategy | Decision in the last-ticket run |
| --- | --- |
| No guard | Both clients calculate zero from their earlier reads. After A commits, B writes that same zero with no availability condition and issues another receipt. |
| Row lock | B’s locking read waits. When it resumes, B reads zero and stops. |
| Version check | B’s update checks the previously observed version and available quantity. The changed row fails the conditions. The buyer can retry with a fresh read. |
| Atomic update | A conditional decrement skips the separate inventory read. B’s update returns no row, so B receives no receipt. |

The version is an application counter incremented on a committed stock update. It is independent of PostgreSQL’s internal transaction identifiers. A different schedule can produce a different winner. The exercise measures neither throughput nor starvation.

## Separate rollback from an uncertain outcome

A write failure aborts A after the receipt is staged. The payment example models a local decline before commit. Neither leaves a receipt, decrements stock or changes the version. A real external charge would require separate coordination and recovery.

In **Lost response**, the database has already committed. A retries the same key to look up the receipt. On a completed checkout the **Retry** buttons append serial attempts. This exercise assumes a unique receipt key and distinct buyers. It does not test overlapping requests for the same key.

## Reconcile a captured payment

**Payment compensation** assumes an order intent survives a database error and a worker can save a separate refund job after rollback. The service records one full refund for the key RF-42 and the fixed charge CH-42. A timeout hides a successful refund from the worker. A service error leaves the money with the provider. The same retry handles both outcomes because the provider remembers the result for this key.

The audit distinguishes the charge, the provider’s refund, the worker’s confirmation and reconciliation. The job closes only after the original amount and charge match the saved refund, the net charge is zero, no ticket was issued and stock is unchanged. This deterministic model omits key expiry, partial refunds and crashes between rollback and queueing. No payment service receives a request.

## Compare overlapping retries

**Concurrent retries** fixes the account at 42 and the lot at 7. Fare is the only variable order field. The first writer claims a unique pair of account and key before updating stock. A competing insert for the same pair waits.

- After a commit, B’s insert returns no row. At Read Committed a new statement can fetch the saved fare and receipt. A match reuses that receipt. A mismatch returns an application-level HTTP 409.
- After a rollback, B can acquire the key and process the purchase.
- A new key identifies a separate order. Its inventory update still waits for A and rechecks availability.

The exercise assumes the claim, inventory change and receipt share one database transaction. It leaves key expiry, other order fields and external side effects outside the model.

## Distinguish waiting, deadlocks and snapshot conflicts

The audit owns no tickets. It locks two rows in opposite order or ascending order. The cycle chooses B as the victim for reproducibility. Real PostgreSQL may choose either transaction. A deadlock error (`40P01`) releases the victim’s locks and the victim restarts the entire audit after the survivor finishes. The display distinguishes a broken cycle, a retry in progress and recovery after both commits. Consistent ordering avoids this cycle while still allowing a wait.

In **Isolation levels**, B reads before and after A commits. Read Committed gives the second read a fresh snapshot. Repeatable Read and Serializable both preserve B’s old observation in this schedule. B’s conflicting update fails with `40001` and the transaction restarts. The separate **Write skew** experiment distinguishes these two levels.

In that schedule each session counts two people on duty, then updates its own row. Under Repeatable Read, both departures commit. Under Serializable, B’s commit fails with `40001` in this order. B repeats the count in a new transaction and skips the update because only one person remains. The database test verifies both schedules using separate sessions. Different timings can change where an error appears or which session must retry.

## Keep sharing reproducible

The language, scenario and strategy identify the setup. Last ticket also accepts a different valid strategy for paired replay. Unsupported scenarios and incompatible strategies fall back to safe predefined choices for display. Web links use the current origin and pathname. Local file sharing emits only settings so recipients never receive the sender’s filesystem path. The UI keeps playback, appended attempts and speed in memory.

The [verification guide](architecture.md) explains the independent browser and database checks.
