import {composeLevelRename, keepRenamesFor, LevelRename, readLevelRenames} from "./level-rename";

describe("composeLevelRename", () => {
  const saved = new Set(["start", "final"]);

  it("records the rename of a saved level", () => {
    expect(composeLevelRename([], saved, "final", "finale")).toEqual([{old: "final", new: "finale"}]);
  });

  it("composes a chain into one entry", () => {
    const once = composeLevelRename([], saved, "final", "b");
    expect(composeLevelRename(once, saved, "b", "c")).toEqual([{old: "final", new: "c"}]);
  });

  it("drops the entry when the level gets its saved name back", () => {
    const once = composeLevelRename([], saved, "final", "b");
    expect(composeLevelRename(once, saved, "b", "final")).toEqual([]);
  });

  it("records a swap as two entries", () => {
    let renames: LevelRename[] = composeLevelRename([], saved, "start", "tmp");
    renames = composeLevelRename(renames, saved, "final", "start");
    renames = composeLevelRename(renames, saved, "tmp", "final");
    expect(renames).toEqual(jasmine.arrayWithExactContents([
      {old: "start", new: "final"},
      {old: "final", new: "start"},
    ]));
  });

  it("records nothing for a level that was never saved", () => {
    expect(composeLevelRename([], saved, "lvl_3", "bonus")).toEqual([]);
  });

  it("records nothing for a new level that took a name renamed away", () => {
    const renames = composeLevelRename([], saved, "final", "finale");
    expect(composeLevelRename(renames, saved, "final", "other")).toEqual(renames);
  });
});

describe("keepRenamesFor", () => {
  it("forgets a rename whose level was removed", () => {
    const renames = [{old: "start", new: "a"}, {old: "final", new: "b"}];
    expect(keepRenamesFor(renames, ["a"])).toEqual([{old: "start", new: "a"}]);
  });
});

describe("readLevelRenames", () => {
  const saved = new Set(["start", "final"]);

  it("reads a well-formed list", () => {
    expect(readLevelRenames({level_rename: [{old: "final", new: "finale"}]}, saved))
      .toEqual([{old: "final", new: "finale"}]);
  });

  it("ignores garbage", () => {
    expect(readLevelRenames(undefined, saved)).toEqual([]);
    expect(readLevelRenames({level_rename: "x"}, saved)).toEqual([]);
    expect(readLevelRenames({level_rename: [{old: 1, new: "x"}, null]}, saved)).toEqual([]);
  });

  it("drops renames of levels the game no longer has, and contradictions", () => {
    const raw = {level_rename: [
      {old: "gone", new: "x"},
      {old: "final", new: "a"},
      {old: "final", new: "b"},
      {old: "start", new: "a"},
    ]};
    expect(readLevelRenames(raw, saved)).toEqual([{old: "final", new: "a"}]);
  });
});
