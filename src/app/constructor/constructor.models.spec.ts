import {HintType, ScenarioConditionType} from "../domain/game.models";
import {
  ConditionPayload,
  LevelPayload,
  nextLevelId,
  readNextLevel,
  ScenarioPayload,
  validateScenario,
} from "./constructor.models";

describe("readNextLevel", () => {
  it("reads a list as it is, the finish and a fork included", () => {
    expect(readNextLevel(["a", "b"], true)).toEqual(["a", "b"]);
    expect(readNextLevel([], true)).toEqual([]);
    expect(readNextLevel(["a"], false)).toEqual(["a"]);
    expect(readNextLevel(null, true)).toBeNull();
  });

  it("reads version 1 as the engine does", () => {
    expect(readNextLevel("a", true)).toEqual(["a"]);
    expect(readNextLevel("a", false)).toBeNull();
    expect(readNextLevel(undefined, true)).toBeNull();
  });
});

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

describe("validateScenario", () => {
  function level(id: string, keys: string[] = ["SH1"]): LevelPayload {
    return {
      id,
      __model_version__: 1,
      conditions: [{type: ScenarioConditionType.winKey, keys}],
      time_hints: [{time: 0, hint: [{type: HintType.text, text: "start"}]}],
    };
  }

  function scenario(levels: LevelPayload[], name = "Game"): ScenarioPayload {
    return {name, __model_version__: 1, levels, files: []};
  }

  it("finds nothing in a valid scenario", () => {
    expect(validateScenario(scenario([level("a"), level("b", ["SH2"])]))).toEqual([]);
  });

  it("ties a level's error to that level's position", () => {
    const errors = validateScenario(scenario([level("a"), level("b", ["bad"])]));
    expect(errors).toEqual([{
      section: "levels",
      levelIndex: 1,
      detail: "Ключ уровня: ключ «bad» имеет неверный формат.",
      text: "Уровень 2 (b), ключ уровня: ключ «bad» имеет неверный формат.",
    }]);
  });

  it("names the level in the full text and leaves it out of the detail", () => {
    const broken = level("a");
    broken.time_hints = [];
    const [error] = validateScenario(scenario([broken]));
    expect(error.text).toBe("Уровень 1 (a): должна быть подсказка для времени 0.");
    expect(error.detail).toBe("Должна быть подсказка для времени 0.");
  });

  it("numbers effect conditions among their own kind", () => {
    const withEffects = level("a");
    const effects = {id: "e", hints: [], bonus_minutes: 0, level_up: false, next_level: null};
    withEffects.conditions.push(
      {type: ScenarioConditionType.effectsTimer, action_time: 5, effects: {...effects, id: "t"}},
      {type: ScenarioConditionType.effectsKey, keys: ["SH2"], effects: {...effects, id: "k1"}},
      {type: ScenarioConditionType.effectsKey, keys: [], effects: {...effects, id: "k2"}},
    );
    const [error] = validateScenario(scenario([withEffects]));
    expect(error.detail).toBe("Ключ с эффектами 2: список ключей пуст.");
  });

  it("finds every target of a fork that is not in the game", () => {
    const forked = level("a");
    forked.conditions.push({type: ScenarioConditionType.effectsKey, keys: ["SH2"],
      effects: {id: "e", hints: [], bonus_minutes: 0, level_up: true, next_level: ["b", "lost"]}});
    const errors = validateScenario(scenario([forked, level("b", ["SH3"])]));
    expect(errors.map(e => e.text)).toEqual([jasmine.stringContaining("«lost»")]);
  });

  it("sends an empty name to the settings and a lost file to the files", () => {
    const withFile = level("a");
    withFile.time_hints[0].hint.push({type: HintType.photo, file_guid: "lost"});
    const errors = validateScenario(scenario([withFile], " "));
    expect(errors.map(e => [e.section, e.levelIndex])).toEqual([
      ["settings", undefined],
      ["files", undefined],
    ]);
  });
});

describe("validateScenario of game keys", () => {
  const level: LevelPayload = {
    id: "a",
    __model_version__: 1,
    conditions: [{
      type: ScenarioConditionType.effectsKey,
      keys: ["SHLEVEL"],
      effects: {id: "level-effect", hints: [], bonus_minutes: 1, level_up: true, next_level: null},
    }],
    time_hints: [{time: 0, hint: [{type: HintType.text, text: "start"}]}],
  };

  function gameKey(keys: string[], id = "game-effect"): ConditionPayload {
    return {
      type: ScenarioConditionType.effectsKey,
      keys,
      effects: {id, hints: [], bonus_minutes: 2, level_up: false, next_level: null},
    };
  }

  function withGameKeys(conditions: ConditionPayload[]): ScenarioPayload {
    return {name: "Game", __model_version__: 1, levels: [level], files: [], game_wide: {conditions}};
  }

  it("finds nothing in valid game keys", () => {
    expect(validateScenario(withGameKeys([gameKey(["SHGAME"])]))).toEqual([]);
  });

  it("refuses a game key that a level has, on the game keys tab", () => {
    const errors = validateScenario(withGameKeys([gameKey(["SHLEVEL"])]));
    expect(errors).toEqual([{
      section: "gameKeys",
      gameKeyIndex: 0,
      detail: "Ключ «SHLEVEL» уже есть в уровне 1 (a).",
      text: "Ключ игры 1: ключ «SHLEVEL» уже есть в уровне 1 (a).",
    }]);
  });

  it("refuses an effects id that a level has", () => {
    const errors = validateScenario(withGameKeys([gameKey(["SHGAME"], "level-effect")]));
    expect(errors.map(e => e.gameKeyIndex)).toEqual([0]);
  });

  it("refuses a key repeated among the game keys", () => {
    const errors = validateScenario(withGameKeys([gameKey(["SHGAME"]), gameKey(["SHGAME"], "other")]));
    expect(errors.map(e => e.gameKeyIndex)).toEqual([1]);
  });

  it("refuses a game key that ends the level", () => {
    const key = gameKey(["SHGAME"]);
    key.effects!.level_up = true;
    expect(validateScenario(withGameKeys([key])).length).toBe(1);
  });

  it("refuses an empty or malformed game key", () => {
    expect(validateScenario(withGameKeys([gameKey([])])).length).toBe(1);
    expect(validateScenario(withGameKeys([gameKey(["bad"])])).length).toBe(1);
  });
});
