import {Injectable} from "@angular/core";
import {LocalDraft} from "./constructor.models";

const KEY_PREFIX = "shvatka.draft.";

/** Where a draft waits while the server can't be reached (SHEP-0016). */
@Injectable({
  providedIn: "root",
})
export class LocalDraftStore {
  get(gameId: number): LocalDraft | null {
    try {
      const raw = localStorage.getItem(KEY_PREFIX + gameId);
      if (!raw) {
        return null;
      }
      const draft = JSON.parse(raw) as LocalDraft;
      return draft && typeof draft === "object" && draft.payload ? draft : null;
    } catch {
      return null;
    }
  }

  /** False when the browser refused to keep it (quota, private mode). */
  put(gameId: number, draft: LocalDraft): boolean {
    try {
      localStorage.setItem(KEY_PREFIX + gameId, JSON.stringify(draft));
      return true;
    } catch {
      return false;
    }
  }

  remove(gameId: number): void {
    try {
      localStorage.removeItem(KEY_PREFIX + gameId);
    } catch {
      // nothing to remove where nothing could be stored
    }
  }

  /** On logout: the next account on this browser must not see these. */
  clearAll(): void {
    try {
      const keys: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key?.startsWith(KEY_PREFIX)) {
          keys.push(key);
        }
      }
      keys.forEach(key => localStorage.removeItem(key));
    } catch {
      // nothing to clear where nothing could be stored
    }
  }
}
