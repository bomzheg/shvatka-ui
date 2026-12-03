import {ScenarioConditionType} from "../domain/game.models";
import {LevelPayload, ScenarioPayload} from "./constructor.models";

/** How one level of the editor differs from the saved scenario. Blocks are
 *  compared by position inside the level; `removed` counts what the saved
 *  level had past the editor's end of each list. */
export interface LevelDiff {
  isNew: boolean;
  moved: boolean;
  winKeys: boolean;
  autoFinish: boolean;
  keyConditions: boolean[];
  timerConditions: boolean[];
  timeHints: boolean[];
  removed: {keyConditions: number; timerConditions: number; timeHints: number};
  changed: boolean;
}

export interface ScenarioDiff {
  name: boolean;
  /** Aligned with the editor's levels, by index. */
  levels: LevelDiff[];
  deletedLevelIds: string[];
  hasChanges: boolean;
}

interface LevelParts {
  winKeys: string;
  autoFinish: string;
  keyConditions: string[];
  timerConditions: string[];
  timeHints: string[];
}

/** Levels are matched by id: a renamed id reads as one level deleted and one added. */
export function diffScenario(saved: ScenarioPayload, current: ScenarioPayload): ScenarioDiff {
  const savedById = new Map<string, {level: LevelPayload; index: number}>();
  saved.levels.forEach((level, index) => {
    if (!savedById.has(level.id)) {
      savedById.set(level.id, {level, index});
    }
  });
  const currentIds = new Set(current.levels.map(level => level.id));
  const movedIds = movedLevelIds(saved.levels, current.levels);

  const levels = current.levels.map(level => {
    const before = savedById.get(level.id);
    return before
      ? diffLevel(parts(before.level), parts(level), movedIds.has(level.id))
      : newLevel(level);
  });
  const deletedLevelIds = saved.levels.map(l => l.id).filter(id => !currentIds.has(id));
  const name = saved.name !== current.name;

  return {
    name,
    levels,
    deletedLevelIds,
    hasChanges: name || deletedLevelIds.length > 0 || levels.some(l => l.changed),
  };
}

function diffLevel(before: LevelParts, after: LevelParts, moved: boolean): LevelDiff {
  const keyConditions = diffList(before.keyConditions, after.keyConditions);
  const timerConditions = diffList(before.timerConditions, after.timerConditions);
  const timeHints = diffList(before.timeHints, after.timeHints);
  const removed = {
    keyConditions: Math.max(0, before.keyConditions.length - after.keyConditions.length),
    timerConditions: Math.max(0, before.timerConditions.length - after.timerConditions.length),
    timeHints: Math.max(0, before.timeHints.length - after.timeHints.length),
  };
  const winKeys = before.winKeys !== after.winKeys;
  const autoFinish = before.autoFinish !== after.autoFinish;
  return {
    isNew: false,
    moved,
    winKeys,
    autoFinish,
    keyConditions,
    timerConditions,
    timeHints,
    removed,
    changed: moved || winKeys || autoFinish
      || keyConditions.includes(true) || timerConditions.includes(true) || timeHints.includes(true)
      || removed.keyConditions + removed.timerConditions + removed.timeHints > 0,
  };
}

function newLevel(level: LevelPayload): LevelDiff {
  const p = parts(level);
  return {
    isNew: true,
    moved: false,
    winKeys: true,
    autoFinish: true,
    keyConditions: p.keyConditions.map(() => true),
    timerConditions: p.timerConditions.map(() => true),
    timeHints: p.timeHints.map(() => true),
    removed: {keyConditions: 0, timerConditions: 0, timeHints: 0},
    changed: true,
  };
}

function diffList(before: string[], after: string[]): boolean[] {
  return after.map((item, i) => item !== before[i]);
}

// Splits conditions the way the editor shows them (see toEditorLevelFrom).
function parts(level: LevelPayload): LevelParts {
  const winKeys: string[] = [];
  let autoFinish = "";
  const keyConditions: string[] = [];
  const timerConditions: string[] = [];
  for (const condition of (level.conditions ?? []) as any[]) {
    switch (condition?.type) {
      case ScenarioConditionType.winKey:
        winKeys.push(...(condition.keys ?? []));
        break;
      case ScenarioConditionType.effectsKey:
        keyConditions.push(JSON.stringify({...condition, keys: [...(condition.keys ?? [])].sort()}));
        break;
      case ScenarioConditionType.effectsTimer:
        if (condition.effects?.level_up && !autoFinish) {
          autoFinish = JSON.stringify(condition);
        } else {
          timerConditions.push(JSON.stringify(condition));
        }
        break;
    }
  }
  // keys are a set to the engine; drafts written while it shuffled them must
  // not read as changed
  return {
    winKeys: [...winKeys].sort().join(" "),
    autoFinish,
    keyConditions,
    timerConditions,
    timeHints: (level.time_hints ?? []).map(th => JSON.stringify(th)),
  };
}

// A level counts as moved when its place among the levels both versions have
// changed — adding or deleting a level elsewhere does not move the rest.
function movedLevelIds(saved: LevelPayload[], current: LevelPayload[]): Set<string> {
  const currentIds = new Set(current.map(l => l.id));
  const savedIds = new Set(saved.map(l => l.id));
  const savedOrder = saved.map(l => l.id).filter(id => currentIds.has(id));
  const currentOrder = current.map(l => l.id).filter(id => savedIds.has(id));
  const moved = new Set<string>();
  currentOrder.forEach((id, i) => {
    if (savedOrder[i] !== id) {
      moved.add(id);
    }
  });
  return moved;
}
