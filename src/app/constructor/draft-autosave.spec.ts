import {fakeAsync, tick} from "@angular/core/testing";
import {HttpErrorResponse} from "@angular/common/http";
import {Observable, Subject, of, throwError} from "rxjs";
import {
  DRAFT_DEBOUNCE_MS,
  DRAFT_RETRY_MIN_MS,
  DraftAutosave,
  DraftAutosaveStart,
  isUnreachable,
} from "./draft-autosave";
import {GameDraft, LocalDraft, ScenarioPayload} from "./constructor.models";

function scenario(name: string): ScenarioPayload {
  return {name, __model_version__: 1, levels: [], files: []};
}

interface Sent {
  payload: ScenarioPayload;
  version: number;
  base: number;
}

class Harness {
  form = scenario("start");
  sent: Sent[] = [];
  local: LocalDraft | null = null;
  canKeepLocally = true;
  errors: unknown[] = [];
  replies: Array<() => Observable<GameDraft>> = [];
  autosave: DraftAutosave;

  constructor(start: DraftAutosaveStart = {version: 0, baseScenarioVersion: 3, synced: scenario("start")}) {
    this.autosave = new DraftAutosave({
      snapshot: () => this.form,
      save: (payload, version, base) => {
        this.sent.push({payload, version, base});
        const reply = this.replies.shift();
        return reply ? reply() : of(draftAt(version + 1));
      },
      putLocal: draft => {
        if (!this.canKeepLocally) {
          return false;
        }
        this.local = draft;
        return true;
      },
      removeLocal: () => this.local = null,
      onError: error => this.errors.push(error),
    }, start);
  }
}

function draftAt(version: number): GameDraft {
  return {
    payload: scenario("x"),
    version,
    base_scenario_version: 3,
    updated_at: "2026-12-02T12:00:00+00:00",
  };
}

function httpError(status: number, body: unknown = null): Observable<GameDraft> {
  return throwError(() => new HttpErrorResponse({status, error: body}));
}

describe("DraftAutosave", () => {
  it("writes 3 s after the last edit, not on every one", fakeAsync(() => {
    const h = new Harness();
    h.form = scenario("edited");
    h.autosave.touch();
    tick(DRAFT_DEBOUNCE_MS - 1);
    h.autosave.touch();
    tick(DRAFT_DEBOUNCE_MS - 1);
    expect(h.sent.length).toBe(0);

    tick(1);

    expect(h.sent).toEqual([{payload: scenario("edited"), version: 0, base: 3}]);
    expect(h.autosave.status).toBe("saved");
    expect(h.autosave.isSynced()).toBeTrue();
  }));

  it("sends nothing when the form is what the server already has", fakeAsync(() => {
    const h = new Harness();
    h.autosave.touch();
    tick(DRAFT_DEBOUNCE_MS);
    expect(h.sent.length).toBe(0);
  }));

  it("carries the version it got back into the next write", fakeAsync(() => {
    const h = new Harness();
    h.form = scenario("one");
    h.autosave.flush();
    h.form = scenario("two");
    h.autosave.flush();
    expect(h.sent.map(s => s.version)).toEqual([0, 1]);
  }));

  it("queues an edit made while a write is in flight", fakeAsync(() => {
    const h = new Harness();
    const reply = new Subject<GameDraft>();
    h.replies.push(() => reply);
    h.form = scenario("one");
    h.autosave.flush();
    h.form = scenario("two");
    h.autosave.flush();
    expect(h.sent.length).toBe(1);
    expect(h.autosave.isSynced()).toBeFalse();

    reply.next(draftAt(1));
    reply.complete();

    expect(h.sent.map(s => s.payload.name)).toEqual(["one", "two"]);
    expect(h.sent[1].version).toBe(1);
  }));

  it("keeps the draft on this device while the server is unreachable, then syncs it", fakeAsync(() => {
    const h = new Harness();
    h.replies.push(() => httpError(0));
    h.form = scenario("offline");
    h.autosave.flush();

    expect(h.autosave.status).toBe("local");
    expect(h.local?.payload.name).toBe("offline");
    expect(h.local?.base_version).toBe(0);
    expect(h.autosave.isSynced()).toBeTrue();
    expect(h.errors.length).toBe(0);

    tick(DRAFT_RETRY_MIN_MS);

    expect(h.sent.length).toBe(2);
    expect(h.autosave.status).toBe("saved");
    expect(h.local).toBeNull();
  }));

  it("treats a 5xx like no connection", () => {
    expect(isUnreachable(new HttpErrorResponse({status: 502}))).toBeTrue();
    expect(isUnreachable(new HttpErrorResponse({status: 0}))).toBeTrue();
    expect(isUnreachable(new HttpErrorResponse({status: 422}))).toBeFalse();
    expect(isUnreachable(new Error("boom"))).toBeFalse();
  });

  it("retries at once when the connection may be back", fakeAsync(() => {
    const h = new Harness();
    h.replies.push(() => httpError(503));
    h.form = scenario("offline");
    h.autosave.flush();

    h.autosave.retryNow();

    expect(h.sent.length).toBe(2);
    expect(h.autosave.status).toBe("saved");
    tick(DRAFT_RETRY_MIN_MS);
    expect(h.sent.length).toBe(2);
  }));

  it("is not synced when the browser refused to keep the draft either", fakeAsync(() => {
    const h = new Harness();
    h.canKeepLocally = false;
    h.replies.push(() => httpError(0));
    h.form = scenario("lost");
    h.autosave.flush();

    expect(h.autosave.status).toBe("failed");
    expect(h.autosave.isSynced()).toBeFalse();
    h.autosave.dispose();
  }));

  it("stops on a conflict and overwrites only when asked", fakeAsync(() => {
    const h = new Harness();
    h.replies.push(() => httpError(409, {
      type: "GameDraftConflict",
      properties: {draft_version: 7, draft_updated_at: "2026-12-02T11:00:00+00:00"},
    }));
    h.form = scenario("mine");
    h.autosave.flush();

    expect(h.autosave.status).toBe("conflict");
    expect(h.autosave.conflict).toEqual({version: 7, updatedAt: "2026-12-02T11:00:00+00:00"});
    expect(h.local?.payload.name).toBe("mine");
    h.autosave.touch();
    tick(DRAFT_DEBOUNCE_MS);
    expect(h.sent.length).toBe(1);

    h.autosave.overwrite();

    expect(h.sent[1].version).toBe(7);
    expect(h.autosave.conflict).toBeNull();
    expect(h.autosave.status).toBe("saved");
  }));

  it("hands any other refusal to the error handler", fakeAsync(() => {
    const h = new Harness();
    h.replies.push(() => httpError(422));
    h.form = scenario("refused");
    h.autosave.flush();

    expect(h.autosave.status).toBe("failed");
    expect(h.errors.length).toBe(1);
    expect(h.local).toBeNull();
  }));

  it("holds writes while the scenario is being saved and starts over after it", fakeAsync(() => {
    const h = new Harness({version: 4, baseScenarioVersion: 3, synced: scenario("start")});
    h.form = scenario("about to save");
    h.autosave.touch();
    h.autosave.pause();
    tick(DRAFT_DEBOUNCE_MS);
    expect(h.sent.length).toBe(0);

    h.autosave.reset(4, scenario("about to save"));
    h.form = scenario("after save");
    h.autosave.flush();

    expect(h.sent).toEqual([{payload: scenario("after save"), version: 0, base: 4}]);
  }));

  it("sends at once when started from something the server hasn't seen", () => {
    const h = new Harness({version: 2, baseScenarioVersion: 3, synced: null});
    h.autosave.flush();
    expect(h.sent).toEqual([{payload: scenario("start"), version: 2, base: 3}]);
  });
});
