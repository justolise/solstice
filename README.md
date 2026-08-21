# Solstice Events Co. — Badge Check-in Kiosk

**Assignment 2** — The Meridian Pivot (PLP Evaluation Track, Week 2)
**Type:** Team / Pair Submission

---

## What This Is

A fully working TypeScript/Express check-in kiosk service for **Solstice Events Co.**,
implementing the **post-pivot async model**:

> Synchronous REST print API deprecated → switch to message queue + webhook callbacks.

The live interactive dashboard lets you simulate QR scans, see attendees transition through
`NOT STARTED → PENDING → CHECKED IN`, and manually trigger vendor webhook confirmations.

---

## Quick Start

```bash
cd prototype-2-kiosk
npm install
npm run dev          # Dev server with hot reload — http://localhost:3001
```

### Run the automated scenario test (all assertions must pass)
```bash
npm run test:scenario
```

---

## API Endpoints

| Method | Path | Description |
|---|---|---|
| `GET` | `/` | Interactive kiosk dashboard |
| `POST` | `/scan/:attendeeId` | Staff scans an attendee's QR code |
| `POST` | `/webhook/print-complete` | Vendor posts print-job completion callback |
| `GET` | `/status/:attendeeId` | Get one attendee's current status |
| `GET` | `/status` | Get all attendees' statuses (used by dashboard) |
| `POST` | `/demo/reset/:attendeeId` | Reset one attendee to NOT_STARTED (demo only) |
| `POST` | `/demo/reset-all` | Reset all attendees (demo only) |

### Example: Scan, then confirm via webhook
```bash
# 1. Scan QR code
curl -X POST http://localhost:3001/scan/attendee-A
# → { "status": "PENDING", "jobId": "uuid..." }

# 2. Vendor posts webhook when print completes
curl -X POST http://localhost:3001/webhook/print-complete \
  -H 'Content-Type: application/json' \
  -d '{ "attendeeId": "attendee-A", "jobId": "<jobId>", "status": "succeeded" }'
# → { "applied": true, "record": { "status": "CHECKED_IN", ... } }

# 3. Check status
curl http://localhost:3001/status/attendee-A
# → { "status": "CHECKED_IN", "confirmedAt": 1234567890 }
```

---

## Architecture

```
                          QR Scan
  Staff device ──────→  POST /scan/:attendeeId
                              │
                    CheckInStore.tryStartCheckIn()
                    (rejects duplicates — PENDING/CHECKED_IN)
                              │
                    QueueAdapter.publishPrintRequest()
                    ┌─────────────────────────────────┐
                    │ InMemoryQueueAdapter (default)  │
                    │   random 200-900ms delay        │
                    │   deliberate out-of-order       │
                    └──────────────┬──────────────────┘
                                   │  or swap for:
                    ┌──────────────┴──────────────────┐
                    │ NatsQueueAdapter (production)   │
                    │   publishes to NATS subject     │
                    └──────────────┬──────────────────┘
                                   │
                    Vendor confirms via:
                    a) onPrintComplete callback (NATS subscription)
                    b) POST /webhook/print-complete (HTTP)
                              │
                    CheckInStore.confirmPrintComplete()
                    (idempotent — replayed webhooks are no-ops)
                              │
                          CHECKED_IN ✓
```

---

## File Structure

```
prototype-2-kiosk/
├── src/
│   ├── queue/
│   │   ├── QueueAdapter.ts          ← Interface (swap adapters here)
│   │   ├── InMemoryQueueAdapter.ts  ← Default: simulates async with random delay
│   │   └── NatsQueueAdapter.ts      ← Production: real NATS broker
│   ├── checkin/
│   │   └── CheckInStore.ts          ← State machine + duplicate protection
│   ├── printer/
│   │   └── PrinterService.ts        ← Orchestrates scan → queue → confirm flow
│   └── server.ts                    ← Express routes + interactive dashboard UI
├── test/
│   └── scenario.ts                  ← 8-step scenario covering all edge cases
├── SCOPE_DELTA_ANALYSIS.md          ← Required by Assignment 2: dropped/modified/added
├── package.json
└── tsconfig.json
```

---

## Switching to a Real NATS Broker

In `src/server.ts`, change one line:

```ts
// Before (default, no broker needed):
const queue = new InMemoryQueueAdapter();

// After (real NATS broker):
import { NatsQueueAdapter } from "./queue/NatsQueueAdapter.js";
const queue = new NatsQueueAdapter("localhost:4222");
```

Nothing else changes.

---

## Scenario Test Coverage

The `test/scenario.ts` script (run with `npm run test:scenario`) verifies:

1. First scan → returns `PENDING` immediately (no sync wait)
2. Second attendee → also `PENDING`
3. Attendee C: first scan accepted, **immediate duplicate scan rejected** (`DUPLICATE_IGNORED`)
4. Out-of-order webhook delivery: B's confirmation arrives before A's — both correct
5. **Replayed webhook** for already-confirmed attendee is a no-op (idempotent)
6. C confirmed → `CHECKED_IN`
7. Post-confirmation re-scan → `CHECKED_IN` (no new job published)
8. Final state: all 3 `CHECKED_IN`, exactly 3 print jobs total

---

## Assignment 2 Deliverables

| Deliverable | File/Location |
|---|---|
| Refactored deliverable (new spec) | `src/` — all async/webhook code |
| Scope Delta Analysis | [`SCOPE_DELTA_ANALYSIS.md`](./SCOPE_DELTA_ANALYSIS.md) |
| Regression check | `test/scenario.ts` — all original requirements still met |
