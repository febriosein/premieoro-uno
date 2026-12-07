export interface QueuedTask {
  jobId: string;
  run: () => Promise<void>;
  onQueuePosition?: (position: number) => void;
}

/**
 * Concurrency-bounded FIFO queue so batch conversions never overwhelm local CPU/GPU.
 */
export class JobQueue {
  private readonly maxConcurrency: number;
  private running = 0;
  private pending: QueuedTask[] = [];

  constructor(maxConcurrency = 1) {
    this.maxConcurrency = Math.max(1, maxConcurrency);
  }

  enqueue(task: QueuedTask): number {
    this.pending.push(task);
    const position = this.pending.length;
    this.notifyPositions();
    this.drain();
    return position;
  }

  remove(jobId: string): boolean {
    const idx = this.pending.findIndex((t) => t.jobId === jobId);
    if (idx === -1) return false;
    this.pending.splice(idx, 1);
    this.notifyPositions();
    return true;
  }

  getPendingJobIds(): string[] {
    return this.pending.map((t) => t.jobId);
  }

  private notifyPositions(): void {
    this.pending.forEach((task, idx) => {
      task.onQueuePosition?.(idx + 1);
    });
  }

  private drain(): void {
    while (this.running < this.maxConcurrency && this.pending.length > 0) {
      const next = this.pending.shift();
      if (!next) break;
      this.notifyPositions();
      this.running += 1;

      void next
        .run()
        .catch(() => undefined)
        .finally(() => {
          this.running = Math.max(0, this.running - 1);
          this.drain();
        });
    }
  }
}

export const conversionQueue = new JobQueue(
  Math.max(1, Number(process.env.MAX_CONCURRENT_JOBS) || 1)
);
