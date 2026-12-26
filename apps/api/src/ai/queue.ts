import { RateLimitError } from './provider.js';

interface QueueTask<T> {
  run: () => Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
  retriesLeft: number;
  priority: 'high' | 'low';
}

export interface AIQueueStats {
  pending: number;
  running: number;
  processed: number;
  rateLimited: number;
  failed: number;
}

/**
 * Async AI request queue with:
 *  - Concurrency control
 *  - RPM (requests per minute) sliding window
 *  - Priority lanes (high for chat moderation/ask, low for background commentary)
 *  - Exponential backoff + jitter retries on HTTP 429 / transient failures
 *  - Bounded queue size so slow AI APIs never blow up memory or block live ball delivery
 */
export class AIRequestQueue {
  private highQueue: Array<QueueTask<unknown>> = [];
  private lowQueue: Array<QueueTask<unknown>> = [];
  private requestTimestamps: number[] = [];
  private running = 0;
  private timer: NodeJS.Timeout | null = null;
  private stats = { processed: 0, rateLimited: 0, failed: 0 };

  constructor(
    private readonly opts: {
      maxConcurrency: number;
      maxRpm: number;
      maxRetries: number;
      maxQueueSize?: number;
    },
  ) {}

  getStats(): AIQueueStats {
    return {
      pending: this.highQueue.length + this.lowQueue.length,
      running: this.running,
      ...this.stats,
    };
  }

  enqueue<T>(run: () => Promise<T>, priority: 'high' | 'low' = 'low'): Promise<T> {
    const maxSize = this.opts.maxQueueSize ?? 60;
    const lane = priority === 'high' ? this.highQueue : this.lowQueue;

    // For low-priority commentary, drop oldest stale item if queue overflows
    if (priority === 'low' && lane.length >= maxSize) {
      const dropped = lane.shift();
      dropped?.reject(new Error('AI queue saturated — falling back to template'));
    }

    return new Promise<T>((resolve, reject) => {
      lane.push({
        run: run as () => Promise<unknown>,
        resolve: resolve as (v: unknown) => void,
        reject,
        retriesLeft: this.opts.maxRetries,
        priority,
      });
      this.drain();
    });
  }

  private pruneWindow(now: number): void {
    const cutoff = now - 60_000;
    while (this.requestTimestamps.length > 0 && this.requestTimestamps[0] <= cutoff) {
      this.requestTimestamps.shift();
    }
  }

  private msUntilNextSlot(now: number): number {
    this.pruneWindow(now);
    if (this.requestTimestamps.length < this.opts.maxRpm) return 0;
    return Math.max(100, this.requestTimestamps[0] + 60_000 - now);
  }

  private scheduleDrain(delayMs: number): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.drain();
    }, delayMs);
    this.timer.unref?.();
  }

  private drain(): void {
    while (this.running < this.opts.maxConcurrency) {
      const next = this.highQueue.shift() ?? this.lowQueue.shift();
      if (!next) return;

      const waitMs = this.msUntilNextSlot(Date.now());
      if (waitMs > 0) {
        // Requeue at front of its lane and wait for RPM slot
        if (next.priority === 'high') this.highQueue.unshift(next);
        else this.lowQueue.unshift(next);
        this.scheduleDrain(waitMs);
        return;
      }

      this.requestTimestamps.push(Date.now());
      this.running += 1;

      next
        .run()
        .then((res) => {
          this.stats.processed += 1;
          next.resolve(res);
        })
        .catch((err) => {
          const isRateLimit = err instanceof RateLimitError;
          if (isRateLimit) this.stats.rateLimited += 1;

          if (isRateLimit && next.retriesLeft > 0) {
            const attempt = this.opts.maxRetries - next.retriesLeft + 1;
            const backoffMs = Math.min(8000, 600 * 2 ** attempt) + Math.floor(Math.random() * 250);
            next.retriesLeft -= 1;
            setTimeout(() => {
              if (next.priority === 'high') this.highQueue.push(next);
              else this.lowQueue.push(next);
              this.drain();
            }, backoffMs).unref?.();
            return;
          }

          this.stats.failed += 1;
          next.reject(err);
        })
        .finally(() => {
          this.running -= 1;
          this.drain();
        });
    }
  }

  stop(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.highQueue = [];
    this.lowQueue = [];
  }
}
