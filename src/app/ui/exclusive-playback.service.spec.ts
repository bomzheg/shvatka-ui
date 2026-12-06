import {TestBed} from "@angular/core/testing";
import {ExclusivePlaybackService} from "./exclusive-playback.service";

describe("ExclusivePlaybackService", () => {
  let service: ExclusivePlaybackService;
  let host: HTMLDivElement;

  /** A media element whose `paused` state is controlled by the test. */
  function media(tag: "audio" | "video", playing: boolean, muted = false): HTMLMediaElement {
    const el = document.createElement(tag);
    el.muted = muted;
    let paused = !playing;
    Object.defineProperty(el, "paused", {get: () => paused});
    spyOn(el, "pause").and.callFake(() => { paused = true; });
    host.appendChild(el);
    return el;
  }

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(ExclusivePlaybackService);
    service.init();
    host = document.createElement("div");
    document.body.appendChild(host);
  });

  afterEach(() => {
    service.ngOnDestroy();
    host.remove();
  });

  it("pauses other playing media when one starts", () => {
    const audio = media("audio", true);
    const video = media("video", true);
    const started = media("audio", true);

    started.dispatchEvent(new Event("play"));

    expect(audio.pause).toHaveBeenCalled();
    expect(video.pause).toHaveBeenCalled();
    expect(started.pause).not.toHaveBeenCalled();
  });

  it("leaves muted media alone in both directions", () => {
    const animation = media("video", true, true);
    const audio = media("audio", true);

    animation.dispatchEvent(new Event("play"));
    expect(audio.pause).not.toHaveBeenCalled();

    const started = media("audio", true);
    started.dispatchEvent(new Event("play"));
    expect(animation.pause).not.toHaveBeenCalled();
    expect(audio.pause).toHaveBeenCalled();
  });

  it("treats unmuting a playing element as starting it", () => {
    const audio = media("audio", true);
    const animation = media("video", true, true);

    animation.muted = false;
    animation.dispatchEvent(new Event("volumechange"));

    expect(audio.pause).toHaveBeenCalled();
  });

  it("stops listening after destroy", () => {
    service.ngOnDestroy();
    const audio = media("audio", true);
    const started = media("audio", true);

    started.dispatchEvent(new Event("play"));

    expect(audio.pause).not.toHaveBeenCalled();
  });
});
