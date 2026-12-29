import {HintType, ScenarioConditionType, SPOILER_HINT_TYPES} from "../domain/game.models";
import {HttpErrorResponse} from "@angular/common/http";
import {readApiError} from "../http/api-error";
import type {ScenarioChanges} from "./level-rename";

// The spoilerable types live with the model: the read-only hint view needs the
// same list, and it must not drift from the editor's copy.
export {SPOILER_HINT_TYPES};

// The payload keeps the api's snake_case, so a scenario round-trips (load →
// edit → save) without any key conversion.

export const SCENARIO_MODEL_VERSION = 2;

export interface MyGameAuthor {
  id: number;
  can_be_author: boolean;
  name_mention: string;
}

/** Item shape of `GET /games/my` and `POST /games/my`. */
export interface MyGame {
  id: number;
  author: MyGameAuthor;
  name: string;
  status: string;
  start_at: string | null;
  number: number | null;
  draft_updated_at?: string | null;
}

export interface GameDraft {
  payload: ScenarioPayload;
  version: number;
  base_scenario_version: number;
  updated_at: string;
}

export interface GameDraftState {
  scenario_version: number;
  is_stale: boolean;
  draft: GameDraft | null;
}

export interface LocalDraft {
  payload: ScenarioPayload;
  /** The server draft version the edits were made over. */
  base_version: number;
  base_scenario_version: number;
  saved_at: string;
}

/** Upload response of `POST /cdn/games/{id}/files`. */
export interface UploadedFile {
  guid: string;
  original_filename: string;
  extension: string;
  content_type?: string;
  mime_type?: string;
  sha256?: string;
}

/**
 * Optional flags of `POST /cdn/games/{id}/files`. The first two control how an
 * unsupported image (HEIC/HEIF) is handled server-side; ordinary formats
 * (JPEG/PNG/mp4/…) ignore them entirely. All default to false.
 */
export interface UploadOptions {
  /** Convert the unsupported image to JPEG before storing (lands as `.jpg`). */
  allowConversion?: boolean;
  /** Store the original bytes untouched instead of rejecting (won't preview). */
  saveUnsupportedAsIs?: boolean;
  /** Keep the file even though Telegram refused it — see {@link isTelegramRejection}. */
  force?: boolean;
}

/** Build the query string for {@link UploadOptions}, or "" when none apply. */
export function uploadOptionsQuery(options?: UploadOptions): string {
  const params = new URLSearchParams();
  if (options?.allowConversion) {
    params.set("allow_conversion", "true");
  }
  if (options?.saveUnsupportedAsIs) {
    params.set("save_unsupported_as_is", "true");
  }
  if (options?.force) {
    params.set("force", "true");
  }
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

const HEIC_EXTENSIONS = [".heic", ".heif"];
const HEIC_MIME_TYPES = ["image/heic", "image/heif"];

/**
 * Best-effort client-side detection of a HEIC/HEIF image by MIME type or file
 * extension. The browser may report an empty MIME type for `.heic`, so the
 * extension is the reliable signal; the server remains the source of truth
 * (always be ready to handle a 415, see {@link isUnsupportedMediaError}).
 */
export function isHeicFile(file: File): boolean {
  const type = (file.type || "").toLowerCase();
  if (HEIC_MIME_TYPES.includes(type)) {
    return true;
  }
  const name = (file.name || "").toLowerCase();
  return HEIC_EXTENSIONS.some(ext => name.endsWith(ext));
}

/** Whether a failed upload was rejected as an unsupported media type (415). */
export function isUnsupportedMediaError(err: unknown): err is HttpErrorResponse {
  return err instanceof HttpErrorResponse && err.status === 415;
}

/**
 * The user-facing message of a 415 rejection. The backend nests it under
 * `detail.text` (a localized string); `detail.description` is diagnostic only.
 */
export function unsupportedMediaMessage(err: HttpErrorResponse): string {
  const body = err.error as { detail?: { text?: unknown } } | null;
  const text = body?.detail?.text;
  return typeof text === "string" && text.length > 0
    ? text
    : "Формат файла не поддерживается для загрузки.";
}

/**
 * Whether an import would rewrite a game the author already has.
 *
 * The package carries the game name, so only the server knows what an import
 * would land on: it stops and says so rather than writing over a game, and the
 * import is repeated with `overwrite` once the author agrees.
 */
export function isGameWouldBeRewritten(err: unknown): boolean {
  return readApiError(err)?.type === "GameWouldBeRewritten";
}

/** The question to put to the author before their game is written over. */
export function rewriteQuestion(err: unknown): string {
  const description = readApiError(err)?.description ?? "";
  const about = description.length > 0 ? description : "Игра с таким названием уже есть";
  return `${about}. Перезаписать её содержимым архива?`;
}

/**
 * Whether Telegram refused the file the upload was sending.
 *
 * A hint reaches a team as a Telegram message, so the engine sends every
 * uploaded file to Telegram while storing it: one Telegram will not take is
 * refused here too, and only `force` keeps it (see {@link UploadOptions}).
 */
export function isTelegramRejection(err: unknown): boolean {
  return readApiError(err)?.type === "FileRejectedByTelegram";
}

/** What Telegram said about the file, as the author should read it. */
export function telegramRejectionMessage(err: unknown): string {
  const description = readApiError(err)?.description ?? "";
  const reason = description.length > 0 ? `\n${description}` : "";
  return (
    "Telegram не принял этот файл, поэтому показать его в подсказке не получится." +
    reason +
    "\nМожно исправить файл и загрузить заново — или загрузить как есть, " +
    "если вы точно знаете, что делаете."
  );
}

export interface LinkPreview {
  is_disabled?: boolean;
  url?: string;
  prefer_small_media?: boolean;
  prefer_large_media?: boolean;
  show_above_text?: boolean;
}

/** Hint, discriminated by `type`. Only the fields relevant to the selected
 *  type are sent; the rest stay undefined. */
export interface HintPayload {
  type: HintType;
  // text
  text?: string;
  link_preview?: LinkPreview | null;
  // gps / venue
  latitude?: number;
  longitude?: number;
  // venue
  title?: string;
  address?: string;
  foursquare_id?: string;
  foursquare_type?: string;
  // media
  caption?: string;
  show_caption_above_media?: boolean;
  file_guid?: string;
  thumb_guid?: string;
  /** {@link SPOILER_HINT_TYPES} only: cover the media until the player reveals
   *  it. `null` reads as false. */
  has_spoiler?: boolean | null;
  // contact
  phone_number?: string;
  first_name?: string;
  last_name?: string;
  vcard?: string;
}

/** Drop empty/undefined fields and coerce numbers so the payload is clean. */
export function cleanHint(hint: HintPayload): HintPayload {
  const out: HintPayload = {type: hint.type};
  const copyIf = (key: keyof HintPayload) => {
    const v = hint[key];
    if (v !== undefined && v !== null && v !== "") {
      (out as any)[key] = v;
    }
  };
  copyIf("text");
  copyIf("title");
  copyIf("address");
  copyIf("foursquare_id");
  copyIf("foursquare_type");
  copyIf("caption");
  copyIf("file_guid");
  copyIf("thumb_guid");
  copyIf("phone_number");
  copyIf("first_name");
  copyIf("last_name");
  copyIf("vcard");
  if (typeof hint.latitude === "number") out.latitude = Number(hint.latitude);
  if (typeof hint.longitude === "number") out.longitude = Number(hint.longitude);
  if (hint.show_caption_above_media === true) out.show_caption_above_media = true;
  // Only media carries a spoiler; for every other type the field is dropped
  // (including after a type change), which the server reads as "no spoiler".
  if (SPOILER_HINT_TYPES.includes(hint.type) && hint.has_spoiler === true) out.has_spoiler = true;
  if (hint.link_preview) out.link_preview = hint.link_preview;
  return out;
}

export interface TimeHintPayload {
  time: number;
  hint: HintPayload[];
}

/** A single effects object per effects condition. */
export interface EffectsPayload {
  id: string;
  hints: HintPayload[];
  bonus_minutes: number;
  level_up: boolean;
  /** `name_id`s of the levels to open; null is the next one in order, an empty
   *  list is the finish. Without `level_up` they open next to the current one. */
  next_level: string[] | null;
}

/** Drafts and documents of version 1 name a single level, and ignored it
 *  without `level_up` — so does the engine when it upgrades them. */
export function readNextLevel(raw: unknown, levelUp: boolean): string[] | null {
  if (Array.isArray(raw)) {
    return raw.map(String);
  }
  return typeof raw === "string" && raw !== "" && levelUp ? [raw] : null;
}

/** Condition, discriminated by `type`. */
export interface ConditionPayload {
  type: ScenarioConditionType;
  keys?: string[];
  action_time?: number;
  effects?: EffectsPayload;
}

export interface LevelPayload {
  id: string;
  __model_version__: number;
  conditions: ConditionPayload[];
  time_hints: TimeHintPayload[];
}

export interface FilePayload {
  guid: string;
  original_filename: string;
  extension: string;
  content_type?: string;
  mime_type?: string;
  sha256?: string;
}

/** What belongs to the whole game rather than to one level (engine SHEP-0020):
 *  its bonus keys, EFFECTS_KEY conditions that never move a team. */
export interface GameWidePayload {
  conditions: ConditionPayload[];
}

/** Body of `PUT /games/my/{id}/scenario`. */
export interface ScenarioPayload {
  name: string;
  __model_version__: number;
  levels: LevelPayload[];
  files: FilePayload[];
  /** The game keys. A document without it keeps the game's saved ones, on the
   *  server and in the editor alike. */
  game_wide?: GameWidePayload;
  /** What the document alone can't say: level renames (`level-rename.ts`).
   *  Kept in the draft and sent with a save; never part of a YAML export. */
  __changes__?: ScenarioChanges;
}

export const HINT_TYPE_LABELS: Record<HintType, string> = {
  [HintType.text]: "Текст",
  [HintType.gps]: "Координаты (GPS)",
  [HintType.venue]: "Место (venue)",
  [HintType.photo]: "Фото",
  [HintType.audio]: "Аудио",
  [HintType.video]: "Видео",
  [HintType.document]: "Документ",
  [HintType.animation]: "Анимация (GIF)",
  [HintType.voice]: "Голосовое",
  [HintType.video_note]: "Видеосообщение (кружок)",
  [HintType.contact]: "Контакт",
  [HintType.sticker]: "Стикер",
};

export const ALL_HINT_TYPES: HintType[] = [
  HintType.text,
  HintType.gps,
  HintType.venue,
  HintType.photo,
  HintType.audio,
  HintType.video,
  HintType.document,
  HintType.animation,
  HintType.voice,
  HintType.video_note,
  HintType.contact,
  HintType.sticker,
];

/**
 * Hint types that can be created from the web constructor. Sticker, voice and
 * video_note are intentionally excluded — we cannot upload those from the web.
 * Existing hints of those types still render/edit, they just can't be added.
 */
export const CREATABLE_HINT_TYPES: HintType[] = [
  HintType.text,
  HintType.gps,
  HintType.venue,
  HintType.photo,
  HintType.audio,
  HintType.video,
  HintType.document,
  HintType.animation,
  HintType.contact,
];

/** Hint types that carry a main file (`file_guid`). */
export const FILE_HINT_TYPES: HintType[] = [
  HintType.photo,
  HintType.audio,
  HintType.video,
  HintType.document,
  HintType.animation,
  HintType.voice,
  HintType.video_note,
  HintType.sticker,
];

/** Hint types that may carry an optional thumbnail (`thumb_guid`). */
export const THUMB_HINT_TYPES: HintType[] = [
  HintType.audio,
  HintType.video,
  HintType.document,
  HintType.animation,
];

/** Hint types that support a caption. */
export const CAPTION_HINT_TYPES: HintType[] = [
  HintType.photo,
  HintType.audio,
  HintType.video,
  HintType.document,
  HintType.animation,
  HintType.voice,
];

/** Hint types that support `show_caption_above_media`. */
export const CAPTION_ABOVE_HINT_TYPES: HintType[] = [
  HintType.photo,
  HintType.video,
  HintType.animation,
];

/** Labels for the CDN `content_type` of an uploaded file. */
export const CONTENT_TYPE_LABELS: Record<string, string> = {
  photo: "Фото",
  video: "Видео",
  audio: "Аудио",
  document: "Документ",
};

export const STATUS_LABELS: Record<string, string> = {
  underconstruction: "В процессе создания",
  ready: "Полностью готова",
  getting_waivers: "Сбор вейверов",
  started: "Началась",
  finished: "Все команды финишировали",
  complete: "Завершена",
};

export const EDITABLE_STATUSES = ["underconstruction", "ready", "getting_waivers"];

export function isEditableStatus(status: string | undefined): boolean {
  return !!status && EDITABLE_STATUSES.includes(status);
}

// A key starts with Latin SH or Cyrillic СХ, then uppercase letters/digits
// (Latin or Cyrillic). No lowercase, no spaces.

const KEY_REGEX = /^(SH|СХ)[A-Z0-9А-ЯЁ]+$/;
const LEVEL_ID_REGEX = /^[a-zA-Z0-9_-]+$/;

export function isValidKey(key: string): boolean {
  return KEY_REGEX.test(key);
}

export function isValidLevelId(id: string): boolean {
  return LEVEL_ID_REGEX.test(id);
}

/** Default id for a new level: `lvl_<n>`, n = the position the level will take,
 *  bumped past ids already in use. Level ids are unique per game (engine
 *  SHEP-0017), so they need no game id in them. */
export function nextLevelId(existingIds: readonly string[]): string {
  const existing = new Set(existingIds);
  let n = existingIds.length + 1;
  while (existing.has(`lvl_${n}`)) {
    n += 1;
  }
  return `lvl_${n}`;
}

/** Parse a free-text keys field (separated by spaces / commas / newlines)
 *  into a normalized, uppercased list of unique keys. */
export function parseKeys(raw: string): string[] {
  const parts = raw
    .split(/[\s,;]+/)
    .map(p => p.trim().toUpperCase())
    .filter(p => p.length > 0);
  return Array.from(new Set(parts));
}

/** Human readable (ru) description of a request error, for snackbars. */
export function describeError(err: unknown): string {
  if (err instanceof HttpErrorResponse) {
    if (err.status === 0) {
      return "сервер недоступен";
    }
    const body = err.error as { type?: unknown; description?: unknown; text?: unknown } | null;
    if (body && typeof body === "object") {
      const type = String(body.type ?? "");
      const description = String(body.description ?? body.text ?? "");
      const parts = [type, description].filter(s => s.length > 0).join(": ");
      return `[${err.status}] ${parts || "ошибка запроса"}`;
    }
    return `[${err.status}] ${err.statusText || "ошибка запроса"}`;
  }
  return "неизвестная ошибка";
}

export function generateEffectId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c && typeof c.randomUUID === "function") {
    return c.randomUUID();
  }
  // Fallback (non-cryptographic) for environments without crypto.randomUUID.
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, ch => {
    const r = (Math.random() * 16) | 0;
    const v = ch === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

// The server enforces every rule below regardless; validating locally only
// saves the author a round trip.

function isWinningTimer(c: ConditionPayload): boolean {
  return c.type === ScenarioConditionType.effectsTimer && c.effects?.level_up === true;
}

function collectGuids(hints: HintPayload[] | undefined, sink: Set<string>) {
  for (const hint of hints ?? []) {
    if (hint.file_guid) {
      sink.add(hint.file_guid);
    }
    if (hint.thumb_guid) {
      sink.add(hint.thumb_guid);
    }
  }
}

/** Where in the editor a validation error can be fixed. */
export type ScenarioErrorSection = "settings" | "levels" | "gameKeys" | "files";

export interface ScenarioError {
  section: ScenarioErrorSection;
  /** Position of the level the error is about, when it is about one. */
  levelIndex?: number;
  /** Position of the game key the error is about, when it is about one. */
  gameKeyIndex?: number;
  /** The error without the level it is about, for showing inside that level. */
  detail: string;
  /** The error with its level spelled out, for a list of the whole scenario. */
  text: string;
}

export function validateScenario(scenario: ScenarioPayload): ScenarioError[] {
  const errors: ScenarioError[] = [];

  if (!scenario.name || scenario.name.trim().length === 0) {
    errors.push(sectionError("settings", "Название игры не может быть пустым."));
  }

  if (scenario.levels.length === 0) {
    errors.push(sectionError("levels", "В игре должен быть хотя бы один уровень."));
  }

  const levelIds = scenario.levels.map(l => l.id);
  const knownFileGuids = new Set(scenario.files.map(f => f.guid));
  const usedGuids = new Set<string>();

  scenario.levels.forEach((level, index) => {
    const label = `Уровень ${index + 1}${level.id ? ` (${level.id})` : ""}`;
    const conditionNames = nameConditions(level.conditions);
    const levelError = (message: string, condition?: number) => {
      const where = condition === undefined ? "" : `${conditionNames[condition]}: `;
      errors.push({
        section: "levels",
        levelIndex: index,
        detail: capitalize(where + message),
        text: condition === undefined ? `${label}: ${message}` : `${label}, ${where}${message}`,
      });
    };

    if (!isValidLevelId(level.id)) {
      levelError(`идентификатор уровня должен соответствовать ^[a-zA-Z0-9_-]+$.`);
    }
    if (levelIds.indexOf(level.id) !== index) {
      levelError(`идентификатор уровня повторяется.`);
    }

    const times = level.time_hints.map(t => t.time);
    if (!times.includes(0)) {
      levelError(`должна быть подсказка для времени 0.`);
    }
    const seenTimes = new Set<number>();
    level.time_hints.forEach(th => {
      if (th.time < 0) {
        levelError(`время подсказки не может быть отрицательным (${th.time}).`);
      }
      if (seenTimes.has(th.time)) {
        levelError(`время ${th.time} повторяется в подсказках.`);
      }
      seenTimes.add(th.time);
      if (!th.hint || th.hint.length === 0) {
        levelError(`у подсказки на время ${th.time} пустой список.`);
      }
      collectGuids(th.hint, usedGuids);
    });

    if (level.conditions.length === 0) {
      levelError(`должно быть хотя бы одно условие.`);
    }

    const winKeys = level.conditions.filter(c => c.type === ScenarioConditionType.winKey);
    const winningTimers = level.conditions.filter(isWinningTimer);
    const hasWin = winKeys.length > 0
      || level.conditions.some(c =>
        (c.type === ScenarioConditionType.effectsKey || c.type === ScenarioConditionType.effectsTimer)
        && c.effects?.level_up === true);

    if (!hasWin) {
      levelError(`нет условия победы (WIN_KEY или эффект с переходом на уровень).`);
    }
    if (winKeys.length > 1) {
      levelError(`допускается не более одного условия WIN_KEY.`);
    }
    if (winningTimers.length > 1) {
      levelError(`допускается не более одного победного таймера.`);
    }

    const keySeen = new Set<string>();
    const effectIds = new Set<string>();
    const timerTimes = new Set<number>();

    level.conditions.forEach((c, ci) => {
      if (c.type === ScenarioConditionType.winKey || c.type === ScenarioConditionType.effectsKey) {
        const keys = c.keys ?? [];
        if (keys.length === 0) {
          levelError(`список ключей пуст.`, ci);
        }
        keys.forEach(k => {
          if (!isValidKey(k)) {
            levelError(`ключ «${k}» имеет неверный формат.`, ci);
          }
          if (keySeen.has(k)) {
            levelError(`ключ «${k}» используется в нескольких условиях уровня.`, ci);
          }
          keySeen.add(k);
        });
      }
      if (c.type === ScenarioConditionType.effectsTimer) {
        if (typeof c.action_time !== "number") {
          levelError(`не задано время срабатывания таймера.`, ci);
        } else if (c.action_time < 0) {
          levelError(`время таймера не может быть отрицательным (${c.action_time}).`, ci);
        } else if (timerTimes.has(c.action_time)) {
          levelError(`два таймера на одно время (${c.action_time}).`, ci);
        } else {
          timerTimes.add(c.action_time);
        }
      }
      if (c.effects) {
        if (effectIds.has(c.effects.id)) {
          levelError(`идентификатор эффекта повторяется в уровне.`, ci);
        }
        effectIds.add(c.effects.id);
        for (const target of c.effects.next_level ?? []) {
          if (!levelIds.includes(target)) {
            levelError(`уровень перехода «${target}» не существует.`, ci);
          }
        }
        collectGuids(c.effects.hints, usedGuids);
      }
    });

    if (winningTimers.length === 1) {
      const winTime = winningTimers[0].action_time;
      if (typeof winTime === "number") {
        times.forEach(t => {
          if (t >= winTime) {
            levelError(`время подсказки ${t} должно быть строго меньше времени победного таймера (${winTime}).`);
          }
        });
        timerTimes.forEach(t => {
          if (t > winTime) {
            levelError(`таймер на время ${t} превышает время победного таймера (${winTime}).`);
          }
        });
      }
    }
  });

  validateGameKeys(scenario, errors, usedGuids);

  usedGuids.forEach(guid => {
    if (!knownFileGuids.has(guid)) {
      errors.push(sectionError("files", `Файл ${guid} используется в подсказке, но отсутствует в списке файлов. Загрузите его заново.`));
    }
  });

  return errors;
}

/** The game keys: well formed, and none of their keys or effects ids in a level,
 *  where the level's own key would always win and the game key would never work. */
function validateGameKeys(scenario: ScenarioPayload, errors: ScenarioError[], usedGuids: Set<string>) {
  const levelKeys = new Map<string, string>();
  const levelEffectIds = new Map<string, string>();
  scenario.levels.forEach((level, index) => {
    const label = `уровне ${index + 1}${level.id ? ` (${level.id})` : ""}`;
    for (const c of level.conditions) {
      (c.keys ?? []).forEach(k => {
        if (!levelKeys.has(k)) {
          levelKeys.set(k, label);
        }
      });
      if (c.effects && !levelEffectIds.has(c.effects.id)) {
        levelEffectIds.set(c.effects.id, label);
      }
    }
  });

  const keySeen = new Set<string>();
  const effectIds = new Set<string>();
  (scenario.game_wide?.conditions ?? []).forEach((c, index) => {
    const label = `Ключ игры ${index + 1}`;
    const gameKeyError = (message: string) => errors.push({
      section: "gameKeys",
      gameKeyIndex: index,
      detail: capitalize(message),
      text: `${label}: ${message}`,
    });

    if (c.type !== ScenarioConditionType.effectsKey) {
      gameKeyError(`ключом игры может быть только ключ с эффектами.`);
    }
    const keys = c.keys ?? [];
    if (keys.length === 0) {
      gameKeyError(`список ключей пуст.`);
    }
    keys.forEach(k => {
      if (!isValidKey(k)) {
        gameKeyError(`ключ «${k}» имеет неверный формат.`);
      }
      if (keySeen.has(k)) {
        gameKeyError(`ключ «${k}» повторяется в ключах игры.`);
      }
      keySeen.add(k);
      const level = levelKeys.get(k);
      if (level) {
        gameKeyError(`ключ «${k}» уже есть в ${level}.`);
      }
    });
    if (c.effects) {
      if (effectIds.has(c.effects.id)) {
        gameKeyError(`идентификатор эффекта повторяется в ключах игры.`);
      }
      effectIds.add(c.effects.id);
      const level = levelEffectIds.get(c.effects.id);
      if (level) {
        gameKeyError(`идентификатор эффекта уже есть в ${level}.`);
      }
      if (c.effects.level_up || c.effects.next_level) {
        gameKeyError(`ключ игры не завершает уровень и никуда не переводит.`);
      }
      collectGuids(c.effects.hints, usedGuids);
    }
  });
}

/** Each condition as the level form calls it, numbered among its own kind:
 *  the form shows them in groups, so a position in the list means nothing. */
function nameConditions(conditions: ConditionPayload[]): string[] {
  let keys = 0;
  let timers = 0;
  return conditions.map(c => {
    if (c.type === ScenarioConditionType.winKey) {
      return "ключ уровня";
    }
    if (isWinningTimer(c)) {
      return "автозавершение";
    }
    if (c.type === ScenarioConditionType.effectsKey) {
      return `ключ с эффектами ${++keys}`;
    }
    if (c.type === ScenarioConditionType.effectsTimer) {
      return `таймер с эффектами ${++timers}`;
    }
    return "условие";
  });
}

function sectionError(section: ScenarioErrorSection, text: string): ScenarioError {
  return {section, detail: text, text};
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
