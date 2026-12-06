import {HintType, ScenarioConditionType} from "../domain/game.models";
import {LevelPayload, nextLevelId, ScenarioPayload, validateScenario} from "./constructor.models";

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
