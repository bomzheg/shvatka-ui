import {routeTag} from "./route-tag";

describe("routeTag", () => {
  const text = (level_up: boolean, next_level: (number | string)[] | null) =>
    routeTag({level_up, next_level})?.text;

  it("says where an effect leads", () => {
    expect(text(true, null)).toBe("переход на следующий уровень");
    expect(text(true, ["a"])).toBe("переход на уровень a");
    expect(text(true, [4, 5])).toBe("переход на уровни 5, 6");
    expect(text(true, [])).toBe("переход к финишу");
    expect(text(false, ["a"])).toBe("открывает a, текущий уровень остаётся");
    expect(text(false, null)).toBeUndefined();
  });
});
