// QueueAdapter.ts — shared interface for the print-job queue
// Both InMemoryQueueAdapter and NatsQueueAdapter implement this.
// Swap implementations in server.ts without changing any other file.

export interface PrintJobRequest {
  jobId: string;
  attendeeId: string;
  requestedAt: number;
}

export interface PrintJobResult {
  jobId: string;
  attendeeId: string;
  status: "succeeded" | "failed";
  completedAt: number;
}

export interface QueueAdapter {
  /** Publish a print-job request to the vendor's queue. */
  publishPrintRequest(job: PrintJobRequest): Promise<void>;

  /**
   * Register a handler that is called when the vendor confirms a
   * print job has completed (via queue subscription or webhook delivery).
   * May be called multiple times with results in any order.
   */
  onPrintComplete(handler: (result: PrintJobResult) => void): void;
}
