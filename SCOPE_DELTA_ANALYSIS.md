# Scope Delta Analysis — Solstice Events Co. Check-in Kiosk
**Meridian Pivot · Assignment 2 · Day 5 Submission**

---

## Summary

On Day 4, the client (Solstice Events Co.) announced — with no deadline extension and no
scope rollback — that the badge-printer vendor is deprecating their synchronous REST API.
The kiosk service must pivot to an **asynchronous message-queue + webhook model**.

This document records every feature that was dropped, modified, or added to accommodate
the pivot within the original deadline.

---

## What Changed

### ❌ DROPPED / Removed (obsolete code — not left running in parallel)

| Feature | Why Removed |
|---|---|
| `POST /print/sync` route — direct synchronous call to vendor REST API | Vendor deprecated the endpoint; calling it would fail after cutover |
| Blocking `await printerClient.printBadge(attendeeId)` in scan handler | Synchronous wait is no longer possible — the API does not respond before cutover |
| Immediate `"Checked In"` response on scan | The UI cannot confirm check-in until the async webhook arrives |
| `PrinterClient` class (direct HTTP client to vendor) | Replaced entirely by `QueueAdapter` abstraction |

---

### 🔄 MODIFIED (kept, but substantially changed)

| Feature | Before | After |
|---|---|---|
| **Scan handler** (`POST /scan/:attendeeId`) | Called printer synchronously; returned `"CHECKED_IN"` only when print succeeded | Publishes a print-job request to the queue; returns `"PENDING"` immediately |
| **UI status flow** | QR scan → (wait) → "Checked In" shown | QR scan → "Pending" shown → webhook arrives → "Checked In" shown |
| **Duplicate-scan protection** | Simple: "if attendee already CHECKED_IN, reject" | Expanded: reject if PENDING **or** CHECKED_IN — because confirmation is now delayed and a second scan could arrive before the first job completes |
| **State machine** | Two states: `NOT_STARTED → CHECKED_IN` | Three states: `NOT_STARTED → PENDING → CHECKED_IN` |

---

### ✅ ADDED (new to support the pivot)

| Feature | Purpose |
|---|---|
| `QueueAdapter` interface | Decouples business logic from the specific queue/webhook mechanism. Swap `InMemoryQueueAdapter` for `NatsQueueAdapter` with one line change. |
| `InMemoryQueueAdapter` | Simulates async vendor callbacks with random delay + out-of-order delivery — no real broker needed to run locally or in CI |
| `NatsQueueAdapter` | Real NATS-backed adapter for production when a broker is available |
| `POST /webhook/print-complete` route | Receives vendor HTTP callbacks when a print job actually completes |
| `CheckInStore.confirmPrintComplete()` | Idempotent webhook handler — safe to receive replayed or out-of-order callbacks without double-confirming |
| `GET /status/:attendeeId` and `GET /status` | Lets the UI poll for live status while waiting for webhook confirmation |
| Pending-state UI | Shows `⏳ PENDING` until webhook arrives, then transitions to `✓ CHECKED IN` |
| Out-of-order webhook safety | Each attendee's `jobId` is stored on create; webhook is only applied if `jobId` matches — stale/replayed webhooks from other jobs are silently ignored |
| `/demo/reset` endpoints | For local testing and demos without restarting the process |

---

## Backlog Reprioritization

| Item | Status | Notes |
|---|---|---|
| Synchronous print flow | **Removed from backlog** | Not just deprioritized — actively deleted to comply with the rule that obsolete code must not run in parallel |
| JetStream-backed durability | **Deferred** | If the NATS queue goes down, in-flight PENDING jobs have no persistence. Low risk for a conference day; can be added with `JetStream` in a follow-up sprint. |
| Webhook signature verification (HMAC) | **Deferred** | The `/webhook/print-complete` endpoint currently trusts any caller. Production should verify a shared secret header. Left out to meet the deadline. |
| SSE / WebSocket push to UI | **Deferred** | The UI currently polls `/status` every 1s. A push-based approach would be cleaner but was out of scope for the pivot window. |
| Print-job failure retry | **Deferred** | If the vendor sends `status: "failed"`, the attendee is stuck in PENDING. A retry mechanism was not in scope for Day 5. |

---

## Regression Check

| Original spec requirement | Still met after pivot? | How |
|---|---|---|
| At least 3 test attendees handled | ✅ Yes | `attendee-A`, `attendee-B`, `attendee-C` all pass in `test/scenario.ts` |
| Duplicate scan → no second badge | ✅ Yes | `CheckInStore.tryStartCheckIn()` rejects any scan for PENDING or CHECKED_IN attendees |
| "Checked In" shown only after print succeeds | ✅ Yes | UI transitions to CHECKED_IN only on webhook confirmation, not at scan time |
| Out-of-order confirmations handled correctly | ✅ Yes | Each confirmation is matched by `jobId`; B's early confirmation does not affect A's state |
| Replayed webhooks are no-ops | ✅ Yes | `confirmPrintComplete()` is idempotent — replayed webhook leaves `confirmedAt` unchanged |

---

## Architecture Integrity Note

The pivot introduced one new layer (`QueueAdapter`) but did **not** break the layering of the
original design. All existing routes still exist (scan, status). The only route removed is the
internal synchronous printer call, which was never a public endpoint. The `CheckInStore`
grew one new state and two new methods but is otherwise identical. The `PrinterService`
constructor now wires the completion handler once at boot — no polling, no timers.
