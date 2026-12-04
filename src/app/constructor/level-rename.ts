/**
 * Level renames for the engine's SHEP-0017 phase 3.
 *
 * The scenario document names levels and nothing else, so saving `final` as
 * `finale` would look like "drop final, add finale" and the saved level would
 * turn into a free one. The editor therefore says what it renamed, in the
 * document's `__changes__.level_rename`: `old` is a level's name in the saved
 * game, `new` its name in the document. The list is one mapping applied at
 * once, so it is kept normalised: one entry per saved level, a chain composed,
 * a rename back to the saved name dropped.
 */

export interface LevelRename {
  old: string;
  new: string;
}

export interface ScenarioChanges {
  level_rename: LevelRename[];
}

export const CHANGES_KEY = "__changes__";

/**
 * The renames after the level now called `from` is renamed to `to`.
 * `savedIds` are the level names of the game as the server has it.
 */
export function composeLevelRename(
  renames: readonly LevelRename[],
  savedIds: ReadonlySet<string>,
  from: string,
  to: string,
): LevelRename[] {
  const previous = renames.find(r => r.new === from);
  const renamedAway = renames.some(r => r.old === from);
  // the saved level this one continues, if any
  const origin = previous?.old ?? (savedIds.has(from) && !renamedAway ? from : null);
  const rest = renames.filter(r => r.new !== from);
  if (origin === null || origin === to) {
    return rest;
  }
  return [...rest, {old: origin, new: to}];
}

/** Only the renames whose level is still in the document. */
export function keepRenamesFor(renames: readonly LevelRename[], levelIds: readonly string[]): LevelRename[] {
  const ids = new Set(levelIds);
  return renames.filter(r => ids.has(r.new));
}

/** Read `__changes__` from a draft: it is not validated anywhere, so trust nothing. */
export function readLevelRenames(raw: unknown, savedIds: ReadonlySet<string>): LevelRename[] {
  const list = (raw as {level_rename?: unknown} | null | undefined)?.level_rename;
  if (!Array.isArray(list)) {
    return [];
  }
  const renames: LevelRename[] = [];
  for (const item of list) {
    const old = (item as {old?: unknown})?.old;
    const next = (item as {new?: unknown})?.new;
    if (typeof old !== "string" || typeof next !== "string" || old === next || !savedIds.has(old)) {
      continue;
    }
    if (renames.some(r => r.old === old || r.new === next)) {
      continue;
    }
    renames.push({old, new: next});
  }
  return renames;
}
