export type CheckInStatus = "NOT_STARTED" | "PENDING" | "CHECKED_IN";

export interface CheckInRecord {
  attendeeId: string;
  status: CheckInStatus;
  jobId: string | null;      // the ONE print job ever issued for this attendee
  requestedAt: number | null;
  confirmedAt: number | null;
}

/**
 * Source of truth for attendee check-in state.
 *
 * Duplicate-scan protection under the async model:
 *  - a scan only publishes a print job if the attendee is NOT_STARTED
 *  - once PENDING or CHECKED_IN, further scans are rejected as duplicates
 *    and no second job is ever published
 *  - each attendee has at most one jobId ever assigned, so a webhook
 *    confirmation is only accepted if its jobId matches the one on record —
 *    this makes confirmation handling idempotent regardless of delivery
 *    order (a replayed or late-arriving webhook is a no-op, not a double check-in)
 */
export class CheckInStore {
  private records = new Map<string, CheckInRecord>();

  private getOrCreate(attendeeId: string): CheckInRecord {
    let rec = this.records.get(attendeeId);
    if (!rec) {
      rec = {
        attendeeId,
        status: "NOT_STARTED",
        jobId: null,
        requestedAt: null,
        confirmedAt: null,
      };
      this.records.set(attendeeId, rec);
    }
    return rec;
  }

  getStatus(attendeeId: string): CheckInRecord {
    return { ...this.getOrCreate(attendeeId) };
  }

  getAllStatuses(): CheckInRecord[] {
    return [...this.records.values()].map((r) => ({ ...r }));
  }

  /**
   * Attempt to start a check-in (i.e. a badge scan).
   * Returns { accepted: true, record } when a print job should be published,
   * or { accepted: false, record } when it's a duplicate that must be rejected
   * without publishing.
   */
  tryStartCheckIn(
    attendeeId: string,
    jobId: string
  ): { accepted: boolean; record: CheckInRecord } {
    const rec = this.getOrCreate(attendeeId);
    if (rec.status !== "NOT_STARTED") {
      // Duplicate scan — attendee already has a job in-flight or is checked in.
      return { accepted: false, record: { ...rec } };
    }
    rec.status = "PENDING";
    rec.jobId = jobId;
    rec.requestedAt = Date.now();
    return { accepted: true, record: { ...rec } };
  }

  /**
   * Apply a webhook completion callback. Idempotent:
   *  - only the record whose jobId matches the one we issued is updated
   *  - stale/duplicate/unknown jobs are silently ignored
   *  - already-CHECKED_IN attendees are not double-confirmed
   */
  confirmPrintComplete(
    attendeeId: string,
    jobId: string
  ): { applied: boolean; record: CheckInRecord } {
    const rec = this.getOrCreate(attendeeId);
    if (rec.jobId !== jobId) {
      // Doesn't match the one job we ever issued for this attendee — ignore.
      return { applied: false, record: { ...rec } };
    }
    if (rec.status === "CHECKED_IN") {
      // Already confirmed (replayed webhook) — no-op.
      return { applied: false, record: { ...rec } };
    }
    rec.status = "CHECKED_IN";
    rec.confirmedAt = Date.now();
    return { applied: true, record: { ...rec } };
  }

  /** Reset an attendee back to NOT_STARTED (for demo/testing only). */
  reset(attendeeId: string): void {
    this.records.delete(attendeeId);
  }

  resetAll(): void {
    this.records.clear();
  }
}
