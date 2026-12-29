import {EffectRoute, Effects, FullGame, ScenarioConditionType} from "../domain/game.models";

/**
 * Normalized routing input shared by every placement of the graph (completed
 * game, running game, constructor). Each host maps its own scenario shape to
 * this so {@link ScenarioGraphPartComponent} stays free of model-specific logic.
 */
export interface GraphRoute {
  /**
   * Destination node position: `0..levels.length-1` for a level, or
   * `levels.length` for the terminal "Финиш" node.
   */
  target: number;
  kind: 'key' | 'timer';
  /** Trigger description (key text or timer minutes). */
  label: string;
}

export interface GraphLevel {
  /** Stable key for navigation (the level's name_id / editor id). */
  id: string;
  /** Displayed name_id, e.g. "g3t1". */
  name: string;
  /** 1-based level number shown in the box. */
  number: number;
  /** Win-key trigger label for the default progression to the next level. */
  winLabel?: string;
  routes: GraphRoute[];
}

const KEY_MAX = 16;

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

/** Short label for a key-triggered route: first key plus a `+N` overflow hint. */
export function keyRouteLabel(keys: string[] | undefined): string {
  const list = Array.isArray(keys) ? keys : [];
  if (list.length === 0) {
    return 'ключ';
  }
  const head = truncate(list[0], KEY_MAX);
  return list.length > 1 ? `${head} +${list.length - 1}` : head;
}

/** Short label for a timer-triggered route. */
export function timerRouteLabel(actionTime: number | undefined): string {
  return typeof actionTime === 'number' ? `${actionTime} мин` : 'таймер';
}

/**
 * Positions of the levels an effect opens. Without `next_level` a level-up goes
 * to the next level, an empty one goes to the finish; a target that `resolve`
 * doesn't know is skipped.
 */
export function routeTargets(
  effect: EffectRoute,
  pos: number,
  finishPos: number,
  resolve: (nextLevel: number | string) => number | undefined,
): number[] {
  if (Effects.opensLevels(effect)) {
    return effect.next_level!.map(resolve).filter((target): target is number => target !== undefined);
  }
  if (!effect.level_up) {
    return [];
  }
  return [effect.next_level ? finishPos : pos + 1];
}

/**
 * Builds the routing levels from a played-game {@link FullGame}.
 */
export function routingGraphFromGame(game: FullGame): GraphLevel[] {
  const ordered = (game.levels ?? [])
    .map((level, position) => ({
      level,
      index: typeof level.number_in_game === 'number' ? level.number_in_game : position,
    }))
    .sort((a, b) => a.index - b.index);

  const indexToPos = new Map<number, number>();
  const posByName = new Map<string, number>();
  ordered.forEach((entry, pos) => {
    indexToPos.set(entry.index, pos);
    if (!posByName.has(entry.level.name_id)) {
      posByName.set(entry.level.name_id, pos);
    }
  });
  const maxIndex = ordered.length > 0 ? ordered[ordered.length - 1].index : -1;
  const finishPos = ordered.length;

  // A target is a level's name_id (the usual case from the server) or a numeric
  // level index.
  const resolveTarget = (nextLevel: number | string): number | undefined => {
    if (typeof nextLevel === 'string') {
      return posByName.get(nextLevel);
    }
    if (indexToPos.has(nextLevel)) {
      return indexToPos.get(nextLevel)!;
    }
    return nextLevel > maxIndex ? finishPos : undefined;
  };

  return ordered.map((entry, pos) => {
    const routes: GraphRoute[] = [];
    const winKeys: string[] = [];

    for (const condition of (entry.level.scenario?.conditions ?? [])) {
      if (condition.type === ScenarioConditionType.winKey) {
        winKeys.push(...(Array.isArray(condition.keys) ? condition.keys : []));
        continue;
      }
      const isTimer = condition.type === ScenarioConditionType.effectsTimer;
      for (const effect of Effects.normalize(condition.effects)) {
        for (const target of routeTargets(effect, pos, finishPos, resolveTarget)) {
          routes.push({
            target,
            kind: isTimer ? 'timer' : 'key',
            label: isTimer ? timerRouteLabel(condition.action_time) : keyRouteLabel(condition.keys),
          });
        }
      }
    }

    return {
      id: entry.level.name_id,
      name: entry.level.name_id,
      number: entry.index + 1,
      winLabel: winKeys.length > 0 ? keyRouteLabel(winKeys) : undefined,
      routes,
    };
  });
}
