/** How much work the 3D bottle asks of the device. Interaction is identical at every level. */
export type Quality = {
  /** Most device pixels drawn per CSS pixel. */
  dpr: number;
  /** Rays per pixel through the glass, and the size of the image they look up. */
  samples: number;
  resolution: number;
  /** Share of the full mist drawn. */
  mist: number;
  /** One even tint, without the plume of a scent mixing in. */
  simple: boolean;
};

export const QUALITY: readonly Quality[] = [
  { dpr: 2, samples: 4, resolution: 1280, mist: 1, simple: false },
  { dpr: 1.5, samples: 3, resolution: 896, mist: 0.8, simple: false },
  { dpr: 1, samples: 2, resolution: 640, mist: 0.55, simple: true },
];

/** Level to start at: 0 is the richest. */
export function startingQuality(device: { cores?: number; memory?: number; coarse: boolean }): number {
  const cores = device.cores ?? 8;
  const memory = device.memory ?? 8;
  if (cores <= 2 || memory <= 2) return 2;
  if (device.coarse || cores <= 4 || memory <= 4) return 1;
  return 0;
}

/**
 * Watches the frames of real interaction and says when to step down. It asks for a sustained run
 * of slow frames, so one hitch (a shader compiling, a page loading) never lowers the picture.
 * Frames so long that they look like pauses count once several come in a row.
 */
export class FrameWatch {
  private average = 1 / 60;
  private slow = 0;
  private seen = 0;
  private stalled = 0;

  constructor(private readonly budget = 1 / 38, private readonly patience = 50) {}

  /** Feed one frame's length in seconds. True once, when the current level is too heavy. */
  frame(delta: number): boolean {
    this.seen += 1;
    this.stalled = delta > 0.25 ? this.stalled + 1 : 0;
    if (this.stalled >= 5) return this.stepDown();
    // Warm-up frames compile shaders, and very long ones are pauses, not load.
    if (this.seen < 20 || delta <= 0 || delta > 0.25) return false;
    this.average += (delta - this.average) * 0.1;
    this.slow = this.average > this.budget ? this.slow + 1 : 0;
    if (this.slow < this.patience) return false;
    return this.stepDown();
  }

  private stepDown(): true {
    this.slow = 0;
    this.seen = 0;
    this.stalled = 0;
    this.average = 1 / 60;
    return true;
  }
}
