/** How a bottle turns: it follows the finger, coasts to a stop, and sways a little when left alone. */
const COAST = 2.6;
const LEAN = 0.32;
const SWAY = 0.3;

export class Turntable {
  turn = 0;
  lean = 0;
  private speed = 0;
  private held = false;
  private home = false;
  private touched = false;
  private clock = 0;

  /** With `still`, nothing moves unless it is being moved. */
  constructor(public still = false) {}

  grab(): void {
    this.held = true;
    this.home = false;
    this.touched = true;
    this.speed = 0;
  }

  /** `dx` and `dy` are pixels, `seconds` the time since the last move. */
  drag(dx: number, dy: number, seconds: number): void {
    if (!this.held) return;
    const by = dx * 0.011;
    this.turn += by;
    this.lean = Math.max(-LEAN, Math.min(LEAN, this.lean + dy * 0.004));
    if (seconds > 0) this.speed += (by / seconds - this.speed) * 0.4;
  }

  release(): void {
    this.held = false;
    if (this.still) this.speed = 0;
    this.speed = Math.max(-9, Math.min(9, this.speed));
  }

  /** One step of a key press, in radians. */
  nudge(turn: number, lean = 0): void {
    this.touched = true;
    this.home = false;
    this.speed = 0;
    this.turn += turn;
    this.lean = Math.max(-LEAN, Math.min(LEAN, this.lean + lean));
  }

  faceFront(): void {
    this.touched = true;
    this.speed = 0;
    this.turn = Math.atan2(Math.sin(this.turn), Math.cos(this.turn));
    if (this.still) this.turn = this.lean = 0;
    else this.home = true;
  }

  /** Advances by `seconds`. False once nothing is moving, so drawing can stop. */
  step(seconds: number): boolean {
    if (this.held) return true;
    if (this.home) {
      const keep = Math.exp(-6 * seconds);
      this.turn *= keep;
      this.lean *= keep;
      if (Math.abs(this.turn) + Math.abs(this.lean) < 0.002) {
        this.turn = this.lean = 0;
        this.home = false;
      }
      return this.home;
    }
    if (this.touched) {
      this.turn += this.speed * seconds;
      this.speed *= Math.exp(-COAST * seconds);
      return Math.abs(this.speed) > 0.01;
    }
    if (this.still) return false;
    this.clock += seconds;
    // Starts from rest, so the first frame matches the picture it replaces.
    this.turn = SWAY * Math.min(1, this.clock / 3) * Math.sin(this.clock * 0.55);
    return true;
  }
}
