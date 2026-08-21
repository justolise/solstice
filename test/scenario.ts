import { CheckInStore } from "../src/checkin/CheckInStore.js";
import { PrinterService } from "../src/printer/PrinterService.js";
import type {
  QueueAdapter,
  PrintJobRequest,
  PrintJobResult,
} from "../src/queue/QueueAdapter.js";

// ─── Controllable fake queue ──────────────────────────────────────────────────
// Lets the scenario decide exactly WHEN and in WHAT ORDER webhook
// confirmations "arrive", so we can deliberately prove the out-of-order case
// the pivot brief calls out explicitly.
class ControllableQueue implements QueueAdapter {
  published: PrintJobRequest[] = [];
  private handler: ((r: PrintJobResult) => void) | null = null;

  async publishPrintRequest(job: PrintJobRequest): Promise<void> {
    this.published.push(job);
  }
  onPrintComplete(handler: (result: PrintJobResult) => void): void {
    this.handler = handler;
  }
  // Test helper: simulate a webhook/queue callback arriving right now.
  deliver(result: PrintJobResult) {
    this.handler?.(result);
  }
}

// ─── Assertion helper ─────────────────────────────────────────────────────────
function assert(cond: boolean, msg: string) {
  if (!cond) throw new Error("FAILED: " + msg);
  console.log("  ✓ " + msg);
}

// ─── Scenario ─────────────────────────────────────────────────────────────────
async function main() {
  console.log("=== Solstice Events Co. — Check-in Kiosk Scenario ===");
  console.log("=== 3 attendees, one duplicate scan, out-of-order webhooks ===\n");

  const queue   = new ControllableQueue();
  const store   = new CheckInStore();
  const service = new PrinterService(queue, store);

  // ── Attendee A: normal happy path ────────────────────────────────────────────
  console.log("Step 1: Attendee A — first scan");
  const scanA = await service.handleScan("attendee-A");
  assert(scanA.status === "PENDING",
    "First scan returns PENDING immediately (no synchronous wait for printer)");
  assert(store.getStatus("attendee-A").status === "PENDING",
    "Store shows PENDING before webhook confirmation arrives");
  assert(queue.published.length === 1,
    "Exactly one print job was published for attendee A");

  // ── Attendee B: normal happy path ────────────────────────────────────────────
  console.log("\nStep 2: Attendee B — first scan");
  const scanB = await service.handleScan("attendee-B");
  assert(scanB.status === "PENDING", "Scan B returns PENDING immediately");
  assert(queue.published.length === 2, "Two total print jobs published so far");

  // ── Attendee C: first scan, then DUPLICATE SCAN before print completes ───────
  console.log("\nStep 3: Attendee C — first scan, then immediate duplicate scan while PENDING");
  const scanC1 = await service.handleScan("attendee-C");
  assert(scanC1.status === "PENDING", "First scan of C accepted → PENDING");

  const scanC2 = await service.handleScan("attendee-C");
  assert(scanC2.status === "DUPLICATE_IGNORED",
    "Second scan of C (while PENDING) is rejected — DUPLICATE_IGNORED");
  assert(
    queue.published.filter((j) => j.attendeeId === "attendee-C").length === 1,
    "Only ONE print job was ever published for attendee C (duplicate scan did not publish a second)"
  );

  // ── Out-of-order webhook delivery for A and B ─────────────────────────────
  // B's job was published after A's, but its webhook confirmation arrives FIRST.
  // This is the explicit out-of-order case from the pivot brief.
  console.log("\nStep 4: Webhook confirmations arrive OUT OF ORDER (B before A)");
  const jobB = queue.published.find((j) => j.attendeeId === "attendee-B")!;
  const jobA = queue.published.find((j) => j.attendeeId === "attendee-A")!;

  queue.deliver({
    jobId: jobB.jobId,
    attendeeId: "attendee-B",
    status: "succeeded",
    completedAt: Date.now(),
  });
  assert(store.getStatus("attendee-B").status === "CHECKED_IN",
    "B is CHECKED_IN after its (early) confirmation");
  assert(store.getStatus("attendee-A").status === "PENDING",
    "A is still PENDING — B's confirmation did not affect A's state");

  queue.deliver({
    jobId: jobA.jobId,
    attendeeId: "attendee-A",
    status: "succeeded",
    completedAt: Date.now(),
  });
  assert(store.getStatus("attendee-A").status === "CHECKED_IN",
    "A is CHECKED_IN once its OWN confirmation arrives");

  // ── Replayed / duplicate webhook for an already-confirmed attendee ──────────
  console.log("\nStep 5: Replay B's webhook confirmation a second time (idempotency check)");
  const beforeConfirmedAt = store.getStatus("attendee-B").confirmedAt;
  queue.deliver({
    jobId: jobB.jobId,
    attendeeId: "attendee-B",
    status: "succeeded",
    completedAt: Date.now(),
  });
  assert(
    store.getStatus("attendee-B").confirmedAt === beforeConfirmedAt,
    "Replayed webhook for already-confirmed attendee is a no-op (idempotent — confirmedAt unchanged)"
  );
  assert(store.getStatus("attendee-B").status === "CHECKED_IN",
    "B's status remains CHECKED_IN (not regressed)"
  );

  // ── Complete the third attendee (C) ──────────────────────────────────────────
  console.log("\nStep 6: Deliver webhook confirmation for attendee C");
  const jobC = queue.published.find((j) => j.attendeeId === "attendee-C")!;
  queue.deliver({
    jobId: jobC.jobId,
    attendeeId: "attendee-C",
    status: "succeeded",
    completedAt: Date.now(),
  });
  assert(store.getStatus("attendee-C").status === "CHECKED_IN",
    "C is CHECKED_IN after confirmation");

  // ── Post-CHECKED_IN duplicate scan ───────────────────────────────────────────
  console.log("\nStep 7: Attendee A scans again AFTER already being checked in");
  const scanAAgain = await service.handleScan("attendee-A");
  assert(scanAAgain.status === "CHECKED_IN",
    "Post-confirmation scan returns CHECKED_IN status (not a new PENDING)");
  assert(
    queue.published.filter((j) => j.attendeeId === "attendee-A").length === 1,
    "Still only ONE job ever published for A — no second badge printed"
  );

  // ── Final state check ────────────────────────────────────────────────────────
  console.log("\nStep 8: Final state verification");
  assert(store.getStatus("attendee-A").status === "CHECKED_IN", "A → CHECKED_IN ✓");
  assert(store.getStatus("attendee-B").status === "CHECKED_IN", "B → CHECKED_IN ✓");
  assert(store.getStatus("attendee-C").status === "CHECKED_IN", "C → CHECKED_IN ✓");
  assert(queue.published.length === 3, "Total print jobs published = 3 (one per attendee, none duplicated)");

  console.log("\n╔══════════════════════════════════════════════════════════╗");
  console.log("║  ✅  All scenario assertions passed!                      ║");
  console.log("╚══════════════════════════════════════════════════════════╝\n");
}

main().catch((err) => {
  console.error("\n╔══════════════════════════════════╗");
  console.error("║  ❌  Scenario FAILED              ║");
  console.error("╚══════════════════════════════════╝");
  console.error(err.message);
  process.exit(1);
});
