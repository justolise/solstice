import { randomUUID } from "node:crypto";
import type { QueueAdapter } from "../queue/QueueAdapter.js";
import { CheckInStore } from "../checkin/CheckInStore.js";

export interface ScanResult {
  attendeeId: string;
  status: "PENDING" | "CHECKED_IN" | "DUPLICATE_IGNORED";
  jobId: string | null;
  message: string;
}

/**
 * Orchestrates the new async flow introduced by the Solstice pivot:
 *
 *   scan → publish print request → (later, via queue/webhook) confirm → CHECKED_IN
 *
 * This replaces the OLD synchronous flow that called the printer vendor
 * directly and blocked until it got a success response before returning
 * "Checked In". The old synchronous path has been removed — it is not
 * left running in parallel.
 *
 * Key invariants enforced here:
 *  - At most ONE print job is ever published per attendee.
 *  - Duplicate scans while PENDING or after CHECKED_IN are rejected
 *    without publishing any additional jobs.
 *  - The "Checked In" state is only set when a webhook/queue confirmation
 *    arrives — never at scan time.
 */
export class PrinterService {
  constructor(
    private queue: QueueAdapter,
    private store: CheckInStore
  ) {
    // Wire vendor completion callbacks straight into the check-in store.
    this.queue.onPrintComplete((result) => {
      const { applied, record } = this.store.confirmPrintComplete(
        result.attendeeId,
        result.jobId
      );
      if (applied) {
        console.log(
          `[PrinterService] ✓ ${result.attendeeId} → CHECKED_IN (job ${result.jobId})`
        );
      } else {
        console.log(
          `[PrinterService] ⊘ ignored completion for ${result.attendeeId} (status=${record.status}, jobId mismatch or already confirmed)`
        );
      }
    });
  }

  /** Called when staff scan an attendee's QR code. */
  async handleScan(attendeeId: string): Promise<ScanResult> {
    const jobId = randomUUID();
    const { accepted, record } = this.store.tryStartCheckIn(attendeeId, jobId);

    if (!accepted) {
      const msg =
        record.status === "CHECKED_IN"
          ? "Attendee already checked in — badge already printed."
          : "Print already in progress for this attendee — duplicate scan ignored.";
      console.log(`[PrinterService] ⊘ duplicate scan: ${attendeeId} (${record.status})`);
      return {
        attendeeId,
        status: record.status === "CHECKED_IN" ? "CHECKED_IN" : "DUPLICATE_IGNORED",
        jobId: record.jobId,
        message: msg,
      };
    }

    await this.queue.publishPrintRequest({
      jobId,
      attendeeId,
      requestedAt: Date.now(),
    });

    console.log(`[PrinterService] → queued print job ${jobId} for ${attendeeId}`);

    return {
      attendeeId,
      status: "PENDING",
      jobId,
      message: "Print request queued. UI will update once vendor confirms.",
    };
  }

  /**
   * Called by the HTTP webhook route when the vendor POSTs a print-complete
   * notification (the production delivery path when the vendor uses HTTP
   * callbacks rather than publishing to a NATS subject).
   */
  handleWebhookConfirmation(attendeeId: string, jobId: string) {
    return this.store.confirmPrintComplete(attendeeId, jobId);
  }

  getStatus(attendeeId: string) {
    return this.store.getStatus(attendeeId);
  }

  getAllStatuses() {
    return this.store.getAllStatuses();
  }
}
