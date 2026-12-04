import {nextLevelId} from "./constructor.models";

describe("nextLevelId", () => {
  it("numbers the first level lvl_1", () => {
    expect(nextLevelId([])).toBe("lvl_1");
  });

  it("takes the position the new level will have", () => {
    expect(nextLevelId(["start", "middle"])).toBe("lvl_3");
  });

  it("skips ids already in use", () => {
    expect(nextLevelId(["lvl_2", "lvl_3"])).toBe("lvl_4");
  });

});
