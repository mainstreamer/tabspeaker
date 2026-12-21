/**
 * The line of text under the controls. Several things can be going on at once; the most important
 * one is shown: an error, then what the engine is doing, then waiting for speech, then the message.
 */
export class StatusLine {
  private error = '';
  private engine = '';
  private waiting = false;
  private message = '';

  constructor(private readonly el: HTMLElement) {}

  /** Also clears the last error. */
  setMessage(message: string): void {
    this.message = message;
    this.error = '';
    this.update();
  }

  setError(error: string): void {
    this.error = error;
    this.update();
  }

  /** What the engine is busy with; empty when it's ready. */
  setEngine(activity: string): void {
    this.engine = activity;
    this.update();
  }

  setWaiting(waiting: boolean): void {
    this.waiting = waiting;
    this.update();
  }

  private update(): void {
    this.el.textContent = this.error || this.engine || (this.waiting ? 'Synthesizing…' : this.message);
    this.el.classList.toggle('error', !!this.error);
  }
}
