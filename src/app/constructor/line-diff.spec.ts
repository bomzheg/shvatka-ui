import {diffLines, foldUnchanged} from "./line-diff";

describe("diffLines", () => {
  it("keeps equal text as is", () => {
    expect(diffLines(["a", "b"], ["a", "b"]).map(l => l.kind)).toEqual(["same", "same"]);
  });

  it("marks what was removed and added", () => {
    const lines = diffLines(["a", "b", "c", "d"], ["a", "c", "x", "d"]);
    expect(lines).toEqual([
      {kind: "same", text: "a"},
      {kind: "del", text: "b"},
      {kind: "same", text: "c"},
      {kind: "add", text: "x"},
      {kind: "same", text: "d"},
    ]);
  });

  it("rebuilds both sides from the result", () => {
    const before = ["k: 1", "l:", "  - a", "  - b", "m: 2"];
    const after = ["k: 1", "l:", "  - b", "  - c", "m: 3"];
    const lines = diffLines(before, after);
    expect(lines.filter(l => l.kind !== "add").map(l => l.text)).toEqual(before);
    expect(lines.filter(l => l.kind !== "del").map(l => l.text)).toEqual(after);
  });
});

describe("foldUnchanged", () => {
  it("folds a long unchanged run between changes, keeping context", () => {
    const same = Array.from({length: 10}, (_, i) => `s${i}`);
    const rows = foldUnchanged(diffLines(["x", ...same, "y"], ["X", ...same, "Y"]), 2);
    expect(rows.map(r => r.kind === "gap" ? `gap${r.count}` : r.kind)).toEqual([
      "del", "add", "same", "same", "gap6", "same", "same", "del", "add",
    ]);
  });

  it("folds the unchanged head and tail completely", () => {
    const rows = foldUnchanged(diffLines(["a", "b", "c", "x", "d", "e", "f"], ["a", "b", "c", "y", "d", "e", "f"]), 1);
    expect(rows.map(r => r.kind === "gap" ? `gap${r.count}` : r.kind)).toEqual([
      "gap2", "same", "del", "add", "same", "gap2",
    ]);
  });
});
