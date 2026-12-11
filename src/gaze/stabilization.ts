/** A timestamp-driven 1€ filter in normalized screen coordinates.
 * Casiez et al., CHI 2012, doi:10.1145/2207676.2208639.
 */
export class OneEuro2D {
  private x = 0;
  private y = 0;
  private dx = 0;
  private dy = 0;
  private lastMs: number | null = null;

  reset(x: number, y: number, timestampMs: number): void {
    this.x = x;
    this.y = y;
    this.dx = 0;
    this.dy = 0;
    this.lastMs = timestampMs;
  }

  update(x: number, y: number, timestampMs: number, minCutoffHz: number, beta: number): { x: number; y: number } {
    if (this.lastMs === null || timestampMs <= this.lastMs) {
      this.reset(x, y, timestampMs);
      return { x, y };
    }
    const dt = (timestampMs - this.lastMs) / 1000;
    const alpha = (cutoffHz: number) => 1 / (1 + 1 / (2 * Math.PI * cutoffHz * dt));
    const derivativeAlpha = alpha(1);
    this.dx += derivativeAlpha * ((x - this.x) / dt - this.dx);
    this.dy += derivativeAlpha * ((y - this.y) / dt - this.dy);
    const xAlpha = alpha(minCutoffHz + beta * Math.abs(this.dx));
    const yAlpha = alpha(minCutoffHz + beta * Math.abs(this.dy));
    this.x += xAlpha * (x - this.x);
    this.y += yAlpha * (y - this.y);
    this.lastMs = timestampMs;
    return { x: this.x, y: this.y };
  }
}
