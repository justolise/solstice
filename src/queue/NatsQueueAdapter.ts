import { connect, type NatsConnection, StringCodec } from "nats";
import type {
  QueueAdapter,
  PrintJobRequest,
  PrintJobResult,
} from "./QueueAdapter.js";

const PRINT_REQUEST_SUBJECT  = "solstice.print.request";
const PRINT_COMPLETE_SUBJECT = "solstice.print.complete";
const sc = StringCodec();

/**
 * Real NATS-backed queue adapter. Same QueueAdapter interface as
 * InMemoryQueueAdapter — this is the drop-in replacement when a NATS
 * broker is reachable.
 *
 * Integration shapes:
 *  A) Vendor subscribes to PRINT_REQUEST_SUBJECT, publishes results to
 *     PRINT_COMPLETE_SUBJECT — this adapter covers that shape.
 *  B) Vendor POSTs a callback to our webhook endpoint — that arrives via
 *     the Express route in server.ts and is routed the same way.
 */
export class NatsQueueAdapter implements QueueAdapter {
  private conn: NatsConnection | null = null;

  constructor(private servers: string = "localhost:4222") {}

  private async ensureConnected(): Promise<NatsConnection> {
    if (!this.conn) {
      this.conn = await connect({ servers: this.servers });
      console.log(`[NatsQueueAdapter] connected to ${this.servers}`);
    }
    return this.conn;
  }

  async publishPrintRequest(job: PrintJobRequest): Promise<void> {
    const nc = await this.ensureConnected();
    nc.publish(PRINT_REQUEST_SUBJECT, sc.encode(JSON.stringify(job)));
    console.log(`[NatsQueueAdapter] published print request: ${job.jobId}`);
  }

  onPrintComplete(handler: (result: PrintJobResult) => void): void {
    this.ensureConnected().then((nc) => {
      const sub = nc.subscribe(PRINT_COMPLETE_SUBJECT);
      console.log(`[NatsQueueAdapter] subscribed to ${PRINT_COMPLETE_SUBJECT}`);
      (async () => {
        for await (const msg of sub) {
          const result = JSON.parse(sc.decode(msg.data)) as PrintJobResult;
          console.log(`[NatsQueueAdapter] received completion: ${result.jobId} → ${result.status}`);
          handler(result);
        }
      })();
    });
  }

  async close(): Promise<void> {
    await this.conn?.drain();
    this.conn = null;
  }
}
