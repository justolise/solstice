import type {
  QueueAdapter,
  PrintJobRequest,
  PrintJobResult,
} from "./QueueAdapter.js";

/**
 * In-process simulation of the vendor's async print pipeline.
 *
 * Behaviour intentionally matches the pivot brief's requirements:
 *  - each published job "completes" after a random delay (200-900ms),
 *    standing in for real printer / network latency
 *  - delivery order of completion callbacks is deliberately NOT guaranteed
 *    to match publish order — this exercises the out-of-order delivery case
 *    called out explicitly in the Solstice pivot brief
 *  - occasional simulated failures (10% chance) to verify the UI shows
 *    a non-"CHECKED_IN" terminal state
 *
 * Swap for NatsQueueAdapter (same interface) once a real NATS broker
 * is reachable — nothing else in the codebase changes.
 */
export class InMemoryQueueAdapter implements QueueAdapter {
  private handler: ((result: PrintJobResult) => void) | null = null;

  async publishPrintRequest(job: PrintJobRequest): Promise<void> {
    // Random delay: 200-900ms — deliberately out-of-order across concurrent jobs
    const delay = 200 + Math.random() * 700;
    setTimeout(() => {
      // Occasional simulated failure (10%)
      const succeeded = Math.random() > 0.1;
      const result: PrintJobResult = {
        jobId: job.jobId,
        attendeeId: job.attendeeId,
        status: succeeded ? "succeeded" : "failed",
        completedAt: Date.now(),
      };
      this.handler?.(result);
    }, delay);
  }

  onPrintComplete(handler: (result: PrintJobResult) => void): void {
    this.handler = handler;
  }
}
