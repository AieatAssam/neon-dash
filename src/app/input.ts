/**
 * Unified one-button input: pointer (mouse/touch/pen), keyboard and gamepad.
 * Emits only edges of the combined "held" state, stamped with the event's
 * high-resolution timestamp (performance.now clock) so the game can map it
 * onto song time exactly.
 */
export type EdgeHandler = (down: boolean, perfMs: number) => void;

/**
 * True while at least one gamepad is connected. navigator.getGamepads() is
 * not free (it builds snapshot objects), so the per-frame pollers skip it
 * until a 'gamepadconnected' event arrives.
 */
let padCount = 0;
let padsKnown = false;
export function gamepadsConnected(): boolean {
  if (!padsKnown) {
    padsKnown = true;
    if (typeof window !== 'undefined') {
      addEventListener('gamepadconnected', () => { padCount++; });
      addEventListener('gamepaddisconnected', () => { padCount = Math.max(0, padCount - 1); });
    }
  }
  return padCount > 0;
}

const KEYS = new Set(['Space', 'ArrowUp', 'KeyW', 'KeyZ', 'KeyX', 'KeyJ', 'KeyK', 'Enter', 'NumpadEnter']);

function stamp(e: Event): number {
  const now = performance.now();
  const ts = e.timeStamp;
  return ts > 0 && ts <= now + 2 && ts > now - 1000 ? ts : now;
}

export class InputRouter {
  private pointers = new Set<number>();
  private keys = new Set<string>();
  private pad = false;
  private held = false;
  enabled = true;
  /** The device of the last press (onboarding prompts say TAP / CLICK / SPACE / PRESS A). */
  lastDevice: 'touch' | 'mouse' | 'key' | 'pad' = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches ? 'touch' : 'key';
  /** Called on any key/pointer down before edge handling (e.g. to unlock audio). */
  onAnyGesture: (() => void) | null = null;
  /** Non-gameplay keys (Escape, P, R, M). */
  onCommand: ((cmd: 'pause' | 'retry' | 'menu' | 'mute') => void) | null = null;

  constructor(private readonly surface: HTMLElement, private readonly onEdge: EdgeHandler) {
    surface.addEventListener('pointerdown', this.pd, { passive: false });
    window.addEventListener('pointerup', this.pu);
    window.addEventListener('pointercancel', this.pu);
    window.addEventListener('keydown', this.kd);
    window.addEventListener('keyup', this.ku);
    window.addEventListener('blur', this.releaseAll);
  }

  dispose(): void {
    this.surface.removeEventListener('pointerdown', this.pd);
    window.removeEventListener('pointerup', this.pu);
    window.removeEventListener('pointercancel', this.pu);
    window.removeEventListener('keydown', this.kd);
    window.removeEventListener('keyup', this.ku);
    window.removeEventListener('blur', this.releaseAll);
  }

  private update(perfMs: number): void {
    const h = this.pointers.size > 0 || this.keys.size > 0 || this.pad;
    if (h !== this.held) {
      this.held = h;
      if (this.enabled) this.onEdge(h, perfMs);
    }
  }

  private pd = (e: PointerEvent) => {
    if ((e.target as HTMLElement).closest?.('button, input, select, a, label')) return;
    e.preventDefault();
    this.onAnyGesture?.();
    this.lastDevice = e.pointerType === 'mouse' ? 'mouse' : 'touch';
    this.pointers.add(e.pointerId);
    this.update(stamp(e));
  };

  private pu = (e: PointerEvent) => {
    if (!this.pointers.delete(e.pointerId)) return;
    this.update(stamp(e));
  };

  private kd = (e: KeyboardEvent) => {
    if (e.repeat) return;
    const tgt = e.target as HTMLElement | null;
    if (tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'SELECT')) return;
    if (e.code === 'Escape' || e.code === 'KeyP') { this.onCommand?.('pause'); return; }
    if (e.code === 'KeyR') { this.onCommand?.('retry'); return; }
    if (e.code === 'KeyM') { this.onCommand?.('mute'); return; }
    if (!KEYS.has(e.code)) return;
    if (tgt && tgt.tagName === 'BUTTON' && (e.code === 'Enter' || e.code === 'Space')) return;
    e.preventDefault();
    this.onAnyGesture?.();
    this.lastDevice = 'key';
    this.keys.add(e.code);
    this.update(stamp(e));
  };

  private ku = (e: KeyboardEvent) => {
    if (!this.keys.delete(e.code)) return;
    this.update(stamp(e));
  };

  private releaseAll = () => {
    this.pointers.clear();
    this.keys.clear();
    this.pad = false;
    this.update(performance.now());
  };

  /** Poll gamepads once per frame (any face button / d-pad up / triggers). */
  pollGamepads(): void {
    if (!gamepadsConnected() && !this.pad) return;
    const pads = typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
    let down = false;
    for (const p of pads) {
      if (!p) continue;
      for (const i of [0, 1, 2, 3, 6, 7, 12]) if (p.buttons[i]?.pressed) down = true;
    }
    if (down !== this.pad) {
      if (down) { this.onAnyGesture?.(); this.lastDevice = 'pad'; }
      this.pad = down;
      this.update(performance.now());
    }
  }

  /** Synthetic edge (test harness / on-screen button). */
  inject(down: boolean, perfMs = performance.now()): void {
    if (down) this.keys.add('__inject');
    else this.keys.delete('__inject');
    this.update(perfMs);
  }

  get isHeld(): boolean {
    return this.held;
  }
}
