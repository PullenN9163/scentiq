/**
 * The atomizer's one source of truth. The pump on the bottle and the "Spray preview" button both
 * press this controller; it owns the stroke, decides how much mist leaves the nozzle at every
 * moment, and turns a press that is still down into one continuous, steady spray.
 *
 * Plain time-stepped code with no DOM or WebGL, so its timing is testable at any frame rate.
 */

export const SPRAY = {
  /** Pressing the head down, seconds. */
  depress: 0.085,
  /** Seconds from contact until the valve opens and the first droplets leave. */
  valve: 0.045,
  /** How long one tap's plume lasts, from its dense leading edge to the end of its taper. */
  plume: 0.165,
  /** Rise of the plume's leading edge. */
  attack: 0.014,
  /** Still down this long after contact: the plume carries on as a steady spray. */
  holdAfter: 0.2,
  /** Seconds for the head to spring back up. */
  recover: 0.15,
  /** Droplets in one tap's plume. */
  plumeDroplets: 900,
  /** Droplets per second while held. */
  steadyRate: 1500,
} as const;

/** The controller integrates in slices this long, so a slow device emits the same mist. */
const SLICE = 1 / 480;
/** A frame longer than this was a suspended tab or a stall: the lost time is not simulated. */
const MAX_FRAME = 0.1;
/** Taps that can overlap in flight; far more than anyone can drum out. */
const MAX_PLUMES = 8;

/** Who is pressing: one pointer, or a key. */
export type SprayOwner = string;
export type SprayStatus = "idle" | "tap" | "hold";

/** Shape of one plume over its life (0-1 in both axes): a fast rise and a smooth taper. */
export function plumeShape(age: number): number {
  if (age <= 0 || age >= SPRAY.plume) return 0;
  const rise = Math.min(1, age / SPRAY.attack);
  const fall = 1 - Math.max(0, (age - SPRAY.attack) / (SPRAY.plume - SPRAY.attack));
  return rise * fall ** 1.35;
}

/** Peak flow (droplets per second) at which one plume emits exactly `plumeDroplets`. */
const PEAK_RATE = (() => {
  let area = 0;
  const step = SPRAY.plume / 2000;
  for (let age = step / 2; age < SPRAY.plume; age += step) area += plumeShape(age) * step;
  return SPRAY.plumeDroplets / area;
})();

const smooth = (from: number, to: number, value: number) => {
  const t = Math.max(0, Math.min(1, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

export class SprayController {
  /** Head travel, 0 at rest to 1 fully down. */
  travel = 0;
  /** Completed strokes. Each press counts once, however long it is held. */
  strokes = 0;
  private owner: SprayOwner | null = null;
  /** Seconds since the current stroke's contact. */
  private age = Number.POSITIVE_INFINITY;
  private travelFrom = 0;
  /** Seconds since the head was let go (after its stroke reached the bottom). */
  private returning = Number.POSITIVE_INFINITY;
  private returnFrom = 0;
  /** Age of each plume in flight; negative while its valve is still opening. */
  private plumes: number[] = [];
  private carry = 0;
  private enabled = true;
  private status: SprayStatus = "idle";
  private readonly wakers = new Set<() => void>();
  private readonly watchers = new Set<(status: SprayStatus) => void>();
  private clockless: ReturnType<typeof setTimeout> | null = null;

  /** Called on every input, so an idle on-demand canvas starts drawing at once. */
  onWake(wake: () => void): () => void {
    this.wakers.add(wake);
    return () => this.wakers.delete(wake);
  }

  /** Told when a press starts, becomes a hold, or ends. */
  onStatus(watch: (status: SprayStatus) => void): () => void {
    this.watchers.add(watch);
    return () => this.watchers.delete(watch);
  }

  /** An empty bottle has nothing to spray. Disabling stops anything in progress. */
  setEnabled(enabled: boolean) {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    if (!enabled) this.stop();
  }

  get held(): boolean {
    return this.owner !== null;
  }

  /** Begin a press. False when disabled, or when another pointer or key already holds the pump. */
  press(owner: SprayOwner): boolean {
    if (!this.enabled || this.owner !== null) return false;
    this.owner = owner;
    this.strokes += 1;
    this.age = 0;
    this.travelFrom = this.travel;
    this.returning = Number.POSITIVE_INFINITY;
    if (this.plumes.length < MAX_PLUMES) this.plumes.push(-SPRAY.valve);
    this.setStatus("tap");
    // The hold is announced by the clock, not a frame, so it also works without a 3D canvas.
    this.clearTimer();
    this.clockless = setTimeout(() => {
      if (this.owner === owner) this.setStatus("hold");
    }, SPRAY.holdAfter * 1000);
    this.wake();
    return true;
  }

  /**
   * End a press. Only its owner can end it. The stroke already begun always completes, so the
   * shortest tap still gives one full plume; a hold stops emitting at once.
   */
  release(owner: SprayOwner): void {
    if (this.owner !== owner) return;
    this.owner = null;
    // Letting go of a hold shuts the valve at once, on whatever was left of its opening plume.
    if (this.age > SPRAY.holdAfter - SLICE) this.plumes = [];
    this.clearTimer();
    this.setStatus("idle");
    this.wake();
  }

  /**
   * One complete tap, for assistive technology that activates the button without a press. It is
   * held for the length of a real one, so the change of state is seen and announced.
   */
  tap(): boolean {
    if (!this.press("tap")) return false;
    setTimeout(() => this.release("tap"), SPRAY.depress * 1000);
    return true;
  }

  /** Let go whoever is pressing (focus left the window, capture was lost). Strokes complete. */
  cancelHold(): void {
    if (this.owner !== null) this.release(this.owner);
  }

  /** Stop everything now (tab hidden, bottle emptied, studio closed). Nothing resumes later. */
  stop(): void {
    this.cancelHold();
    this.plumes = [];
    this.carry = 0;
    this.wake();
  }

  /** True while the head or the mist flow is still changing, or a hold is down. */
  get active(): boolean {
    return this.owner !== null || this.plumes.length > 0 || this.travel !== 0;
  }

  /** Droplets leaving the nozzle per second, at this instant. */
  get flow(): number {
    let flow = 0;
    for (const age of this.plumes) flow += plumeShape(age) * PEAK_RATE;
    if (this.owner === null) return flow;
    // While down, the plume can only fall as far as the steady spray: it never leaves a gap. The
    // steady part breathes very slightly, as pressure does, without ever reading as pulses.
    const steady = SPRAY.steadyRate * smooth(SPRAY.valve, SPRAY.holdAfter, this.age);
    const breath = 1 + 0.035 * Math.sin(this.age * 5.3) + 0.02 * Math.sin(this.age * 12.7);
    return Math.max(flow, steady * breath);
  }

  /** Advance by a frame. Returns how many droplets left the nozzle during it. */
  step(delta: number): number {
    const dt = Math.max(0, Math.min(delta, MAX_FRAME));
    const slices = Math.max(1, Math.ceil(dt / SLICE));
    const h = dt / slices;
    let emitted = 0;
    for (let slice = 0; slice < slices; slice += 1) {
      this.age += h;
      for (let index = 0; index < this.plumes.length; index += 1) this.plumes[index] += h;
      this.carry += this.flow * h;
      this.moveHead(h);
    }
    this.plumes = this.plumes.filter((age) => age < SPRAY.plume);
    emitted = Math.floor(this.carry);
    this.carry -= emitted;
    if (this.owner === null && this.plumes.length === 0) this.carry = 0;
    return emitted;
  }

  private moveHead(h: number) {
    if (this.age < SPRAY.depress) {
      // Down, easing into the bottom of the stroke. A quick tap still completes this.
      this.travel = this.travelFrom + (1 - this.travelFrom) * smooth(0, SPRAY.depress, this.age);
      return;
    }
    if (this.owner !== null) {
      // Held down: the spring pushes back very slightly against the finger.
      this.travel = 1 - 0.012 * (1 + Math.sin(this.age * 5.3));
      return;
    }
    if (this.returning === Number.POSITIVE_INFINITY) {
      if (this.travel === 0) return;
      this.returning = 0;
      this.returnFrom = this.travel;
    }
    this.returning += h;
    const t = this.returning / SPRAY.recover;
    // Up on a damped spring: quick off the bottom, with a barely visible settle at the top.
    this.travel = t >= 1.35 ? 0 : this.returnFrom * Math.exp(-4.6 * t) * Math.cos(1.9 * t);
    if (this.travel === 0) this.returning = Number.POSITIVE_INFINITY;
  }

  private setStatus(status: SprayStatus) {
    if (this.status === status) return;
    this.status = status;
    for (const watch of this.watchers) watch(status);
  }

  private clearTimer() {
    if (this.clockless) clearTimeout(this.clockless);
    this.clockless = null;
  }

  private wake() {
    for (const wake of this.wakers) wake();
  }
}
