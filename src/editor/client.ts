/**
 * Runs editor analysis off the main thread (module Worker), falling back to
 * the main thread when workers are unavailable. Quick checks are debounced
 * and only the latest result is delivered; a proof is time-boxed (the worker
 * is terminated and restarted if it runs too long).
 */
import { handle, type AnalysisRequest, type AnalysisResponse, type ProofReport, type QuickReport } from './analysis';
import type { EditorDoc } from './doc';

export const PROVE_TIMEOUT_MS = 25_000;

export class AnalysisClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, (r: AnalysisResponse) => void>();
  private quickTimer = 0;
  private latestQuick = 0;

  constructor() {
    this.spawn();
  }

  private spawn(): void {
    try {
      const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent<AnalysisResponse>) => {
        const cb = this.pending.get(e.data.id);
        this.pending.delete(e.data.id);
        cb?.(e.data);
      };
      w.onerror = () => { this.fail('analysis worker failed'); this.worker = null; };
      this.worker = w;
    } catch {
      this.worker = null;
    }
  }

  private fail(message: string): void {
    for (const [id, cb] of this.pending) cb({ id, type: 'error', message });
    this.pending.clear();
  }

  private send(type: AnalysisRequest['type'], doc: EditorDoc, timeoutMs = 0): Promise<AnalysisResponse> {
    const id = this.nextId++;
    const req: AnalysisRequest = { id, type, doc };
    if (!this.worker) {
      return new Promise((res) => setTimeout(() => res(handle(req)), 0));
    }
    return new Promise((res) => {
      let timer = 0;
      this.pending.set(id, (r) => { clearTimeout(timer); res(r); });
      if (timeoutMs > 0) {
        timer = window.setTimeout(() => {
          // a runaway proof: restart the worker (quick checks in flight are re-asked by the editor)
          this.worker?.terminate();
          this.fail('The check took too long and was stopped. Try a shorter level or fewer objects.');
          this.spawn();
        }, timeoutMs);
      }
      this.worker!.postMessage(req);
    });
  }

  /** Debounced quick check; `cb` only sees the newest document's report. */
  quick(doc: EditorDoc, cb: (r: QuickReport | null, err?: string) => void, delayMs = 160): void {
    clearTimeout(this.quickTimer);
    this.quickTimer = window.setTimeout(() => {
      const mine = ++this.latestQuick;
      void this.send('quick', doc).then((r) => {
        if (mine !== this.latestQuick) return;
        if (r.type === 'quick') cb(r.report);
        else cb(null, r.type === 'error' ? r.message : 'unexpected reply');
      });
    }, delayMs);
  }

  async prove(doc: EditorDoc): Promise<ProofReport> {
    const r = await this.send('prove', doc, PROVE_TIMEOUT_MS);
    if (r.type === 'prove') return r.report;
    throw new Error(r.type === 'error' ? r.message : 'unexpected reply');
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
  }
}
