import {ScenarioConditionType} from "../domain/game.models";
import {LevelPayload, ScenarioPayload} from "./constructor.models";

/** How one level of the editor differs from the saved scenario. Blocks are
 *  compared by position inside the level; `removed` counts what the saved
 *  level had past the editor's end of each list. */
export interface LevelDiff {
  isNew: boolean;
  /** The saved name of a level renamed since the save, or null. */
  renamedFrom: string | null;
  moved: boolean;
  winKeys: boolean;
  autoFinish: boolean;
  keyConditions: boolean[];
  timerConditions: boolean[];
  timeHints: boolean[];
  removed: {keyConditions: number; timerConditions: number; timeHints: number};
  /** Its content or place differs from the saved level; a rename alone is not an edit. */
  edited: boolean;
  /** Anything differs: edited, renamed or new. */
  changed: boolean;
}

export interface ScenarioDiff {
  name: boolean;
  /** The game keys differ from the saved ones. */
  gameKeys: boolean;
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

/**
 * Levels are matched by id, through the renames the current scenario records
 * in `__changes__` (level-rename.ts): a renamed level is compared with the
 * saved level it continues, and a name renamed away is free for a new level.
 */
export function diffScenario(saved: ScenarioPayload, current: ScenarioPayload): ScenarioDiff {
  const savedById = new Map<string, {level: LevelPayload; index: number}>();
  saved.levels.forEach((level, index) => {
    if (!savedById.has(level.id)) {
      savedById.set(level.id, {level, index});
    }
  });
  const renames = current.__changes__?.level_rename ?? [];
  const renamedFrom = new Map(renames.map(r => [r.new, r.old]));
  const renamedAway = new Set(renames.map(r => r.old));
  // the saved id each current level continues, or null for a new one
  const savedIdOf = (id: string): string | null =>
    renamedFrom.get(id) ?? (renamedAway.has(id) ? null : id);
  const matchedIds = current.levels.map(level => savedIdOf(level.id));
  const movedIds = movedLevelIds(saved.levels.map(l => l.id), matchedIds);

  const levels = current.levels.map((level, i) => {
    const savedId = matchedIds[i];
    const before = savedId === null ? undefined : savedById.get(savedId);
    if (!before || savedId === null) {
      return newLevel(level);
    }
    const diff = diffLevel(parts(before.level), parts(level), movedIds.has(savedId));
    if (savedId !== level.id) {
      return {...diff, renamedFrom: savedId, changed: true};
    }
    return diff;
  });
  const continued = new Set(matchedIds);
  const deletedLevelIds = saved.levels.map(l => l.id).filter(id => !continued.has(id));
  const name = saved.name !== current.name;
  const gameKeys = JSON.stringify(saved.game_wide?.conditions ?? [])
    !== JSON.stringify(current.game_wide?.conditions ?? []);

  return {
    name,
    gameKeys,
    levels,
    deletedLevelIds,
    hasChanges: name || gameKeys || deletedLevelIds.length > 0 || levels.some(l => l.changed),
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
  const edited = moved || winKeys || autoFinish
    || keyConditions.includes(true) || timerConditions.includes(true) || timeHints.includes(true)
    || removed.keyConditions + removed.timerConditions + removed.timeHints > 0;
  return {
    isNew: false,
    renamedFrom: null,
    moved,
    winKeys,
    autoFinish,
    keyConditions,
    timerConditions,
    timeHints,
    removed,
    edited,
    changed: edited,
  };
}

function newLevel(level: LevelPayload): LevelDiff {
  const p = parts(level);
  return {
    isNew: true,
    renamedFrom: null,
    moved: false,
    winKeys: true,
    autoFinish: true,
    keyConditions: p.keyConditions.map(() => true),
    timerConditions: p.timerConditions.map(() => true),
    timeHints: p.timeHints.map(() => true),
    removed: {keyConditions: 0, timerConditions: 0, timeHints: 0},
    edited: true,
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
// Both lists hold saved ids; a current level that continues none is null.
function movedLevelIds(saved: string[], current: (string | null)[]): Set<string> {
  const currentIds = new Set(current.filter((id): id is string => id !== null));
  const savedIds = new Set(saved);
  const savedOrder = saved.filter(id => currentIds.has(id));
  const currentOrder = current.filter((id): id is string => id !== null && savedIds.has(id));
  const moved = new Set<string>();
  currentOrder.forEach((id, i) => {
    if (savedOrder[i] !== id) {
      moved.add(id);
    }
  });
  return moved;
}
