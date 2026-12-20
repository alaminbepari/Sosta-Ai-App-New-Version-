/**
 * Adaptive 60fps smooth stream buffer so large provider chunks render
 * fluidly like ChatGPT/Claude instead of jumping in sudden blocks.
 */
export class SmoothStreamBuffer {
  private displayed = '';
  private pending = '';

  push(delta: string): void {
    if (delta) {
      this.pending += delta;
    }
  }

  hasPending(): boolean {
    return this.pending.length > 0;
  }

  getDisplayed(): string {
    return this.displayed;
  }

  getFullTarget(): string {
    return this.displayed + this.pending;
  }

  /**
   * Advances the displayed text by an adaptive slice for the current frame.
   */
  step(): string {
    if (!this.pending) return this.displayed;

    const len = this.pending.length;
    // Drain faster when a large backlog arrives, smoothly when small
    let take =
      len > 400
        ? Math.ceil(len * 0.3)
        : len > 120
          ? Math.ceil(len * 0.22)
          : Math.min(len, Math.max(4, Math.ceil(len * 0.35)));

    // Snap forward to next whitespace when close to avoid mid-word jitter
    if (take < len) {
      const nextSpace = this.pending.indexOf(' ', take);
      if (nextSpace !== -1 && nextSpace - take <= 8) {
        take = nextSpace + 1;
      }
    }

    this.displayed += this.pending.slice(0, take);
    this.pending = this.pending.slice(take);
    return this.displayed;
  }

  flush(): string {
    if (this.pending) {
      this.displayed += this.pending;
      this.pending = '';
    }
    return this.displayed;
  }

  reset(): void {
    this.displayed = '';
    this.pending = '';
  }
}
