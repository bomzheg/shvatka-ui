import {diffScenario} from "./scenario-diff";
import {LevelPayload, ScenarioPayload} from "./constructor.models";

function level(id: string, opts: {keys?: string[]; finish?: number; bonusKeys?: string[]; hints?: string[]} = {}): LevelPayload {
  const conditions: any[] = [{type: "WIN_KEY", keys: opts.keys ?? ["SH1"]}];
  if (opts.finish != null) {
    conditions.push({type: "EFFECTS_TIMER", action_time: opts.finish,
      effects: {id: "f", hints: [], bonus_minutes: 0, level_up: true, next_level: null}});
  }
  for (const key of opts.bonusKeys ?? []) {
    conditions.push({type: "EFFECTS_KEY", keys: [key],
      effects: {id: key, hints: [], bonus_minutes: 5, level_up: false, next_level: null}});
  }
  return {
    id,
    __model_version__: 1,
    conditions,
    time_hints: (opts.hints ?? ["загадка"]).map((text, i) => ({time: i * 10, hint: [{type: "text", text}]})) as any,
  };
}

function scenario(levels: LevelPayload[], name = "игра"): ScenarioPayload {
  return {name, __model_version__: 1, levels, files: []};
}

describe("diffScenario", () => {
  it("finds nothing in an untouched scenario", () => {
    const s = scenario([level("a"), level("b")]);
    const diff = diffScenario(s, JSON.parse(JSON.stringify(s)));
    expect(diff.hasChanges).toBeFalse();
    expect(diff.levels.map(l => l.changed)).toEqual([false, false]);
  });

  it("tells a change of the game keys", () => {
    const saved = scenario([level("a")]);
    const current: ScenarioPayload = {
      ...scenario([level("a")]),
      game_wide: {conditions: [{type: "EFFECTS_KEY" as any, keys: ["SHGAME"]}]},
    };

    const diff = diffScenario(saved, current);

    expect(diff.gameKeys).toBeTrue();
    expect(diff.hasChanges).toBeTrue();
    expect(diffScenario(saved, {...saved, game_wide: {conditions: []}}).hasChanges).toBeFalse();
  });

  it("marks the fields and blocks that changed", () => {
    const saved = scenario([level("a", {keys: ["SH1"], finish: 60, bonusKeys: ["SHB1", "SHB2"], hints: ["one", "two"]})]);
    const current = scenario([level("a", {keys: ["SH2"], finish: 60, bonusKeys: ["SHB1", "SHB3"], hints: ["one", "TWO"]})]);

    const [diff] = diffScenario(saved, current).levels;

    expect(diff.winKeys).toBeTrue();
    expect(diff.autoFinish).toBeFalse();
    expect(diff.keyConditions).toEqual([false, true]);
    expect(diff.timeHints).toEqual([false, true]);
    expect(diff.changed).toBeTrue();
  });

  it("counts blocks that are gone from a level", () => {
    const saved = scenario([level("a", {bonusKeys: ["SHB1", "SHB2"], hints: ["one", "two", "three"]})]);
    const current = scenario([level("a", {bonusKeys: ["SHB1"], hints: ["one"]})]);

    const [diff] = diffScenario(saved, current).levels;

    expect(diff.removed).toEqual({keyConditions: 1, timerConditions: 0, timeHints: 2});
    expect(diff.changed).toBeTrue();
  });

  it("matches levels by id: new and deleted ones, the rest untouched", () => {
    const saved = scenario([level("a"), level("b"), level("c")]);
    const current = scenario([level("a"), level("new"), level("c")]);

    const diff = diffScenario(saved, current);

    expect(diff.levels.map(l => l.isNew)).toEqual([false, true, false]);
    expect(diff.levels.map(l => l.changed)).toEqual([false, true, false]);
    expect(diff.deletedLevelIds).toEqual(["b"]);
  });

  it("moves only the levels whose order changed", () => {
    const saved = scenario([level("a"), level("b"), level("c"), level("d")]);
    const current = scenario([level("x"), level("a"), level("c"), level("b"), level("d")]);

    const diff = diffScenario(saved, current);

    expect(diff.levels.map(l => l.moved)).toEqual([false, false, true, true, false]);
  });

  it("ignores the order of keys", () => {
    const saved = scenario([level("a", {keys: ["SH1", "SH2"], bonusKeys: []})]);
    saved.levels[0].conditions.push({type: "EFFECTS_KEY", keys: ["SHB", "SHA"],
      effects: {id: "e", hints: [], bonus_minutes: 5, level_up: false, next_level: null}} as any);
    const current = JSON.parse(JSON.stringify(saved)) as ScenarioPayload;
    (current.levels[0].conditions[0] as any).keys = ["SH2", "SH1"];
    (current.levels[0].conditions[1] as any).keys = ["SHA", "SHB"];

    const diff = diffScenario(saved, current);

    expect(diff.hasChanges).toBeFalse();
  });

  it("reads a recorded rename as the same level, renamed", () => {
    const saved = scenario([level("a", {keys: ["SH1"]}), level("final", {keys: ["SH2"]})]);
    const current = {
      ...scenario([level("a", {keys: ["SH1"]}), level("finale", {keys: ["SH2"]})]),
      __changes__: {level_rename: [{old: "final", new: "finale"}]},
    };
    const diff = diffScenario(saved, current);
    expect(diff.deletedLevelIds).toEqual([]);
    expect(diff.levels[1].isNew).toBeFalse();
    expect(diff.levels[1].renamedFrom).toBe("final");
    expect(diff.levels[1].winKeys).toBeFalse();
    expect(diff.levels[1].edited).toBeFalse();
    expect(diff.levels[1].changed).toBeTrue();
    expect(diff.levels[0].renamedFrom).toBeNull();
    expect(diff.hasChanges).toBeTrue();
  });

  it("counts a renamed level that routes to itself as edited too", () => {
    const route = (target: string): any => ({type: "EFFECTS_KEY", keys: ["SHB"],
      effects: {id: "r", hints: [], bonus_minutes: 0, level_up: true, next_level: [target]}});
    const saved = scenario([{...level("final"), conditions: [...level("final").conditions, route("final")]}]);
    const current = {
      ...scenario([{...level("finale"), conditions: [...level("finale").conditions, route("finale")]}]),
      __changes__: {level_rename: [{old: "final", new: "finale"}]},
    };
    const diff = diffScenario(saved, current);
    expect(diff.levels[0].renamedFrom).toBe("final");
    expect(diff.levels[0].edited).toBeTrue();
  });

  it("reads a swap as two renames, not as moves", () => {
    const saved = scenario([level("a", {keys: ["SH1"]}), level("b", {keys: ["SH2"]})]);
    const current = {
      ...scenario([level("b", {keys: ["SH1"]}), level("a", {keys: ["SH2"]})]),
      __changes__: {level_rename: [{old: "a", new: "b"}, {old: "b", new: "a"}]},
    };
    const diff = diffScenario(saved, current);
    expect(diff.levels.map(l => l.renamedFrom)).toEqual(["a", "b"]);
    expect(diff.levels.map(l => l.moved)).toEqual([false, false]);
    expect(diff.levels.map(l => l.winKeys)).toEqual([false, false]);
  });

  it("treats a level that took a name renamed away as new", () => {
    const saved = scenario([level("final", {keys: ["SH2"]})]);
    const current = {
      ...scenario([level("finale", {keys: ["SH2"]}), level("final", {keys: ["SH9"]})]),
      __changes__: {level_rename: [{old: "final", new: "finale"}]},
    };
    const diff = diffScenario(saved, current);
    expect(diff.levels[0].renamedFrom).toBe("final");
    expect(diff.levels[1].isNew).toBeTrue();
    expect(diff.deletedLevelIds).toEqual([]);
  });

  it("notices a renamed game", () => {
    const diff = diffScenario(scenario([level("a")], "old"), scenario([level("a")], "new"));
    expect(diff.name).toBeTrue();
    expect(diff.hasChanges).toBeTrue();
  });
});
