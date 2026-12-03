import {HttpErrorResponse} from "@angular/common/http";
import {Observable} from "rxjs";
import {GameDraft, LocalDraft, ScenarioPayload} from "./constructor.models";
import {readApiError} from "../http/api-error";

export const DRAFT_DEBOUNCE_MS = 3000;
export const DRAFT_RETRY_MIN_MS = 5000;
export const DRAFT_RETRY_MAX_MS = 60000;

export type DraftSyncStatus = "idle" | "saving" | "saved" | "local" | "failed" | "conflict";

export interface DraftConflict {
  version: number;
  updatedAt: string | null;
}

export interface DraftAutosaveDeps {
  snapshot(): ScenarioPayload;
  save(payload: ScenarioPayload, version: number, baseScenarioVersion: number): Observable<GameDraft>;
  putLocal(draft: LocalDraft): boolean;
  removeLocal(): void;
  onError(error: unknown): void;
}

export interface DraftAutosaveStart {
  /** The server draft version the editor holds; 0 when there is none. */
  version: number;
  baseScenarioVersion: number;
  /** What the server already has; null when the editor holds something it hasn't seen. */
  synced: ScenarioPayload | null;
}

/** No answer at all, or the server failing: keep the draft on this device. A
 *  4xx is an answer and is never papered over locally. */
export function isUnreachable(error: unknown): boolean {
  return error instanceof HttpErrorResponse && (error.status === 0 || error.status >= 500);
}

/**
 * Keeps the constructor form saved as a server draft (SHEP-0016): a write 3 s
 * after the last edit, the optimistic lock carried along, and localStorage
 * while the server can't be reached.
 *
 * The editor only says *that* something may have changed (`touch`); what is
 * sent is a snapshot taken when the timer fires, compared with what the server
 * already has.
 */
export class DraftAutosave {
  status: DraftSyncStatus = "idle";
  savedAt: string | null = null;
  keptLocallyAt: string | null = null;
  conflict: DraftConflict | null = null;

  private version: number;
  private baseScenarioVersion: number;
  private syncedJson: string | null;
  private localJson: string | null = null;
  private inFlight = false;
  private sendAgain = false;
  private paused = false;
  private disposed = false;
  private debounceTimer: ReturnType<typeof setTimeout> | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private retryDelay = DRAFT_RETRY_MIN_MS;

  constructor(private deps: DraftAutosaveDeps, start: DraftAutosaveStart) {
    this.version = start.version;
    this.baseScenarioVersion = start.baseScenarioVersion;
    this.syncedJson = start.synced ? JSON.stringify(start.synced) : null;
  }

  touch(): void {
    if (this.paused || this.disposed || this.conflict) {
      return;
    }
    clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => this.flush(), DRAFT_DEBOUNCE_MS);
  }

  flush(): void {
    clearTimeout(this.debounceTimer);
    this.debounceTimer = undefined;
    if (this.paused || this.disposed || this.conflict) {
      return;
    }
    if (this.inFlight) {
      this.sendAgain = true;
      return;
    }
    const payload = this.deps.snapshot();
    const json = JSON.stringify(payload);
    if (json === this.syncedJson) {
      this.dropLocal();
      return;
    }
    this.send(payload, json);
  }

  /** The browser is back online or the tab got focus: don't wait for the backoff. */
  retryNow(): void {
    if (this.status === "local" && !this.inFlight) {
      clearTimeout(this.retryTimer);
      this.retryTimer = undefined;
      this.flush();
    }
  }

  overwrite(): void {
    if (!this.conflict) {
      return;
    }
    this.version = this.conflict.version;
    this.conflict = null;
    this.status = "idle";
    this.flush();
  }

  /** Hold writes while the scenario itself is being saved. */
  pause(): void {
    this.paused = true;
    clearTimeout(this.debounceTimer);
    clearTimeout(this.retryTimer);
  }

  resume(): void {
    this.paused = false;
    this.touch();
  }

  /** The scenario was saved and the server dropped the draft: start over from it. */
  reset(baseScenarioVersion: number, synced: ScenarioPayload): void {
    clearTimeout(this.debounceTimer);
    clearTimeout(this.retryTimer);
    this.version = 0;
    this.baseScenarioVersion = baseScenarioVersion;
    this.syncedJson = JSON.stringify(synced);
    this.conflict = null;
    this.status = "idle";
    this.savedAt = null;
    this.paused = false;
    this.dropLocal();
  }

  isSynced(): boolean {
    if (this.inFlight) {
      return false;
    }
    const json = JSON.stringify(this.deps.snapshot());
    return json === this.syncedJson || json === this.localJson;
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.debounceTimer);
    clearTimeout(this.retryTimer);
  }

  private send(payload: ScenarioPayload, json: string): void {
    this.inFlight = true;
    this.status = "saving";
    this.deps.save(payload, this.version, this.baseScenarioVersion).subscribe({
      next: draft => {
        this.inFlight = false;
        this.version = draft.version;
        this.syncedJson = json;
        this.savedAt = draft.updated_at;
        this.status = "saved";
        this.retryDelay = DRAFT_RETRY_MIN_MS;
        this.dropLocal();
        this.sendQueued();
      },
      error: error => {
        this.inFlight = false;
        this.onSendError(error, payload, json);
      },
    });
  }

  private sendQueued(): void {
    if (this.sendAgain) {
      this.sendAgain = false;
      this.flush();
    }
  }

  private onSendError(error: unknown, payload: ScenarioPayload, json: string): void {
    if (isUnreachable(error)) {
      this.keepLocally(payload, json);
      this.scheduleRetry();
      return;
    }
    if (error instanceof HttpErrorResponse && error.status === 409) {
      const properties = readApiError(error)?.properties ?? {};
      // the edits stay safe on this device whichever way the author decides
      this.keepLocally(payload, json);
      this.status = "conflict";
      this.conflict = {
        version: Number(properties["draft_version"]) || 0,
        updatedAt: typeof properties["draft_updated_at"] === "string"
          ? properties["draft_updated_at"]
          : null,
      };
      return;
    }
    this.status = "failed";
    this.deps.onError(error);
  }

  private keepLocally(payload: ScenarioPayload, json: string): void {
    const savedAt = new Date().toISOString();
    const kept = this.deps.putLocal({
      payload,
      base_version: this.version,
      base_scenario_version: this.baseScenarioVersion,
      saved_at: savedAt,
    });
    this.localJson = kept ? json : null;
    this.keptLocallyAt = kept ? savedAt : null;
    this.status = kept ? "local" : "failed";
  }

  private scheduleRetry(): void {
    if (this.disposed || this.paused) {
      return;
    }
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      this.flush();
    }, this.retryDelay);
    this.retryDelay = Math.min(this.retryDelay * 2, DRAFT_RETRY_MAX_MS);
  }

  private dropLocal(): void {
    this.localJson = null;
    this.deps.removeLocal();
  }
}
