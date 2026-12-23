export type Picture = { body: Uint8Array<ArrayBuffer>; type: string };

/** Keeps the most recently used pictures in memory, up to a total size. */
export class PictureCache {
  private readonly held = new Map<string, Picture>();
  private size = 0;

  constructor(private readonly limit: number) {}

  get(key: string): Picture | undefined {
    const found = this.held.get(key);
    if (found) {
      this.held.delete(key);
      this.held.set(key, found);
    }
    return found;
  }

  set(key: string, picture: Picture): void {
    if (picture.body.byteLength > this.limit / 8) return;
    this.size += picture.body.byteLength - (this.held.get(key)?.body.byteLength ?? 0);
    this.held.delete(key);
    this.held.set(key, picture);
    for (const [oldest, { body }] of this.held) {
      if (this.size <= this.limit) break;
      this.held.delete(oldest);
      this.size -= body.byteLength;
    }
  }
}
