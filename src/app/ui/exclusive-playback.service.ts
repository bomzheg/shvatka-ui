import {Inject, Injectable, OnDestroy} from "@angular/core";
import {DOCUMENT} from "@angular/common";

/**
 * Keeps at most one audible `<audio>`/`<video>` playing on the page: when the
 * player starts one, every other audible one is paused, so hints with music
 * don't play on top of each other.
 *
 * Muted media (silent looping animations) neither pauses others nor gets
 * paused. Unmuting a playing element counts as starting it.
 *
 * Media events don't bubble, so the listeners are registered on the document
 * in the capture phase: that covers every element, including ones inside
 * components rendered later.
 */
@Injectable({providedIn: "root"})
export class ExclusivePlaybackService implements OnDestroy {
  private started = false;
  private readonly onMediaEvent = (event: Event) => this.handle(event);

  constructor(@Inject(DOCUMENT) private document: Document) {
  }

  init(): void {
    if (this.started) {
      return;
    }
    this.started = true;
    this.document.addEventListener("play", this.onMediaEvent, true);
    this.document.addEventListener("volumechange", this.onMediaEvent, true);
  }

  ngOnDestroy(): void {
    if (!this.started) {
      return;
    }
    this.started = false;
    this.document.removeEventListener("play", this.onMediaEvent, true);
    this.document.removeEventListener("volumechange", this.onMediaEvent, true);
  }

  private handle(event: Event): void {
    const current = event.target;
    if (!(current instanceof HTMLMediaElement) || current.paused || !isAudible(current)) {
      return;
    }
    this.document.querySelectorAll<HTMLMediaElement>("audio, video").forEach(other => {
      if (other !== current && !other.paused && isAudible(other)) {
        other.pause();
      }
    });
  }
}

function isAudible(media: HTMLMediaElement): boolean {
  return !media.muted && media.volume > 0;
}
