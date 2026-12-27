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

**Payment compensation** saves an order intent with a stable refund key RF-42. After the provider captures $40, a separate commit links charge CH-42 to the order. The subsequent inventory rollback therefore releases the ticket and leaves enough information to recover the payment.

After rollback, a separate commit records a terminal cancellation. A crash between that commit and queue insertion loses the worker’s volatile task. Restart alone leaves the queue empty. The recovery worker searches for a paid, cancelled order with neither a receipt nor a job. It skips an in-flight checkout even if a receipt is missing. It restores the charge, amount and key from the saved intent. A unique charge constraint protects the job insert. The model assumes cancellation is final. The [earlier crash](../README.md#what-if-the-worker-crashed-before-saving-the-cancellation) leaves a paid order pending without a final decision.

### Wait for a final order decision

The refund worker has no authority to cancel an order. After the earlier crash, it waits for the order service even when the inventory transaction rolled back and there is no receipt. Replaying a pending run keeps the order pending. The simulation has no time limit for this wait. In practice, an unavailable decision would need investigation.

**Sale confirmed** models a competing checkout that completed the sale against the original charge. Its receipt excludes a refund. **Try the other outcome** returns to the earlier snapshot to explore a different sequence of events. The committed sale remains final in its own run.

**Cancellation confirmed** models a trusted final decision for the same order, charge and amount. The browser accepts it only while the order is still pending and the inventory write has ended, with no receipt, job or refund. Cancellation and queue insertion become visible together. Sending the refund is a separate step.

The PostgreSQL tests supply simulated order-service decisions in a `decisions` table. Both writers must claim the same pending order row before issuing a ticket or recording cancellation. A waiting writer rechecks the status when the lock becomes available. Each test waits for actual contention and verifies the result after commit. This depends on all checkout writers following that protocol. The exercise assumes a trusted service and covers neither authentication nor message delivery guarantees.

### Verify the refund

The service stores one result per refund key. Each request asks for the full $40. A timeout hides a successful refund from the worker. A service error leaves the money with the provider. Retrying with the same key handles either result. The job closes only after the amount and charge match the saved refund, the net charge is zero, no receipt exists and stock is unchanged. In **Short refund**, a $30 provider result leaves $10 outstanding. The worker routes the mismatch to manual review without retrying or closing the job.

Durability here describes which simulated records survive the worker crash. The browser reconstructs a run from its settings. It stores no real payment data and contacts no payment service. The exercise omits key expiry, resolving a partial refund and concurrent recovery workers in browser playback.

**Before save** simulates losing the charge reference between provider capture and local commit. The provider must support a lookup by a unique order reference. After restart, a single matching capture for the expected currency and amount can be linked to an active order. Missing, ambiguous or already refunded records require investigation. The engine tests cover these rejected inputs. The PostgreSQL transcript covers recovery on either side of the cancellation commit. Provider lookup is tested in the JavaScript model only.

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

The language, scenario and strategy identify the base schedule. Last ticket also accepts a different valid `compare` strategy. A paired run has one shared cursor. The `step` field is a nonnegative decimal of up to three digits, clamped to the available events. Compact URLs omit the cursor at a default starting position.

The `retries` field records up to 32 ordered A/B actions for a single checkout or A actions for refunds. Incompatible, malformed and overlong sequences are ignored. Compensation accepts `recovery=crashed`, `restarted` or `recovered` after cancellation. The earlier crash uses `before-cancel`, `pending`, `sold` or `cancelled`. Only the cancelled branch can proceed to a refund in that experiment. The cursor can point to an earlier frame in that branch. A stopped run cannot acquire extra retries from the URL.

The browser emits approved settings only. Hosted links use the current origin and pathname. A local file shares just the query to keep filesystem paths private. Playback pauses for copying. The optional playback speed accepts only 0.5× or 2×, with 1× as the default. When the turning point and final event coincide, `focus=turn` keeps strategy changes focused on the turning point.

The [verification guide](architecture.md) explains the independent browser and database checks.
