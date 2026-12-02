import {LocalDraftStore} from "./local-draft.store";
import {LocalDraft} from "./constructor.models";

const DRAFT: LocalDraft = {
  payload: {name: "g", __model_version__: 1, levels: [], files: []},
  base_version: 2,
  base_scenario_version: 5,
  saved_at: "2026-12-02T12:00:00.000Z",
};

describe("LocalDraftStore", () => {
  const store = new LocalDraftStore();

  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it("keeps a draft per game", () => {
    expect(store.put(1, DRAFT)).toBeTrue();
    expect(store.get(1)).toEqual(DRAFT);
    expect(store.get(2)).toBeNull();
    store.remove(1);
    expect(store.get(1)).toBeNull();
  });

  it("reads a broken entry as no draft", () => {
    localStorage.setItem("shvatka.draft.3", "{not json");
    expect(store.get(3)).toBeNull();
  });

  it("clears only drafts on logout", () => {
    store.put(1, DRAFT);
    store.put(2, DRAFT);
    localStorage.setItem("theme", "dark");

    store.clearAll();

    expect(store.get(1)).toBeNull();
    expect(store.get(2)).toBeNull();
    expect(localStorage.getItem("theme")).toBe("dark");
  });

  it("says so when the browser refuses to keep a draft", () => {
    spyOn(localStorage, "setItem").and.throwError("QuotaExceededError");
    expect(store.put(1, DRAFT)).toBeFalse();
  });
});
