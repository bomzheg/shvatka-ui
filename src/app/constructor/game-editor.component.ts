import {Component, ErrorHandler, HostListener, OnDestroy, OnInit} from "@angular/core";
import {FormsModule} from "@angular/forms";
import {Location, NgTemplateOutlet} from "@angular/common";
import {ActivatedRoute, ParamMap, RouterLink} from "@angular/router";
import {Subscription, finalize, forkJoin} from "rxjs";
import {CdkDragDrop, DragDropModule, moveItemInArray} from "@angular/cdk/drag-drop";
import {ConstructorService} from "./constructor.service";
import {HintEditorComponent} from "./hint-editor.component";
import {HintTypePickerComponent} from "./hint-type-picker.component";
import {EffectsEditorComponent} from "./effects-editor.component";
import {OrganizersEditorComponent} from "./organizers-editor.component";
import {ImageLightboxComponent} from "../ui/image-lightbox.component";
import {VideoNoteComponent} from "../ui/video-note.component";
import {MediaErrorDirective} from "../ui/media-error.directive";
import {KeyHighlightDirective} from "../ui/key-highlight.directive";
import {ScenarioGraphPartComponent} from "../scenario_graph.part/scenario_graph.part.component";
import {GameScenarioPartComponent} from "../game_scenario.part/game_scenario.part.component";
import {toPreviewGame} from "./scenario-preview";
import {GraphLevel, GraphRoute, keyRouteLabel, timerRouteLabel} from "../scenario_graph.part/scenario_graph.model";
import {scrollToLevel} from "../scenario_graph.part/scenario_graph.nav";
import {FullGame, HintType, Level, ScenarioConditionType} from "../domain/game.models";
import {
  cleanHint,
  CONTENT_TYPE_LABELS,
  describeError,
  EffectsPayload,
  FilePayload,
  GameDraft,
  GameDraftState,
  GameWidePayload,
  generateEffectId,
  HintPayload,
  isEditableStatus,
  LocalDraft,
  isHeicFile,
  isValidKey,
  isValidLevelId,
  nextLevelId,
  parseKeys,
  SCENARIO_MODEL_VERSION,
  ScenarioError,
  ScenarioPayload,
  STATUS_LABELS,
  TimeHintPayload,
  UploadedFile,
  UploadOptions,
  validateScenario,
} from "./constructor.models";
import {
  MissingScenarioFile,
  parseScenarioYaml,
  relinkFileGuids,
  scenarioHints,
  ScenarioYamlError,
  scenarioToYaml,
  yamlFileName,
  zipFileName,
} from "./scenario-yaml";
import {UploadPromptService} from "./upload-prompt.service";
import {DraftAutosave} from "./draft-autosave";
import {
  CHANGES_KEY,
  composeLevelRename,
  keepRenamesFor,
  LevelRename,
  readLevelRenames,
} from "./level-rename";
import {diffScenario, LevelDiff, ScenarioDiff} from "./scenario-diff";
import {DiffRow, diffLines, foldUnchanged} from "./line-diff";
import {LocalDraftStore} from "./local-draft.store";
import {SnackbarService} from "../snackbar/snackbar.service";
import {AdminService} from "../admin/admin.service";
import {AdminPlayerListItem} from "../admin/admin.models";
import {HttpAdapter} from "../http/http.adapter";
import {readApiError, readScenarioErrors} from "../http/api-error";
import {MatIcon} from "@angular/material/icon";
import {AppIcon, CONTENT_TYPE_ICON} from "../ui/icons";
import {TabBarComponent, TabBarItem} from "../ui/tab-bar.component";

interface EditorCondition {
  keysText: string;            // EFFECTS_KEY
  action_time: number | null;  // EFFECTS_TIMER
  effects: EffectsPayload;
}

interface EditorTimeHint {
  time: number;
  hint: HintPayload[];
}

interface EditorLevel {
  expanded: boolean;
  id: string;
  /** Keys of the single WIN_KEY condition ("Ключ уровня"). */
  winKeysText: string;
  /** action_time of the winning timer ("Время автозавершения уровня"). */
  autoFinishTime: number | null;
  /** Preserved effects payload of the winning timer (round-trip safety). */
  autoFinishEffects: EffectsPayload;
  /** EFFECTS_KEY conditions. */
  keyConditions: EditorCondition[];
  /** Non-winning EFFECTS_TIMER conditions. */
  timerConditions: EditorCondition[];
  time_hints: EditorTimeHint[];
}

/** The editor's sections, one shown at a time (issue #171): the page held all
 *  of them in one scroll, and an author lost track of where they were. */
export type EditorTab = "levels" | "gameKeys" | "files" | "yaml" | "settings";

const EDITOR_TABS: TabBarItem<EditorTab>[] = [
  {id: "settings", label: "Настройки"},
  {id: "levels", label: "Уровни"},
  {id: "gameKeys", label: "Ключи игры"},
  {id: "files", label: "Файлы"},
  {id: "yaml", label: "YAML"},
];

const DEFAULT_TAB: EditorTab = "settings";

function isEditorTab(value: string | null): value is EditorTab {
  return EDITOR_TABS.some(tab => tab.id === value);
}

type FilePreviewKind = "image" | "video" | "video_note" | "audio" | "none";

type DraftNotice =
  | {kind: "draft"; updatedAt: string; stale: boolean}
  | {kind: "local"; savedAt: string; stale: boolean}
  | {kind: "choice"; local: LocalDraft; server: GameDraft | null; scenarioVersion: number};

@Component({
  selector: "app-game-editor",
  standalone: true,
  imports: [
    FormsModule,
    RouterLink,
    DragDropModule,
    KeyHighlightDirective,
    HintEditorComponent,
    HintTypePickerComponent,
    EffectsEditorComponent,
    OrganizersEditorComponent,
    ImageLightboxComponent,
    VideoNoteComponent,
    MediaErrorDirective,
    ScenarioGraphPartComponent,
    GameScenarioPartComponent,
    MatIcon,
    NgTemplateOutlet,
    TabBarComponent,
  ],
  templateUrl: "./game-editor.component.html",
  // one sheet per tab where a tab has much of its own
  styleUrls: ["./game-editor.component.scss", "./game-editor-files.scss"],
})
export class GameEditorComponent implements OnInit, OnDestroy {
  protected readonly AppIcon = AppIcon;

  gameId!: number;
  game: FullGame | undefined;
  isLoading = false;
  isSaving = false;
  isUploading = false;
  isDownloadingKeys = false;
  showEffectConditions = true;

  /** Superuser mode (/admin/games/:id): editing an already completed game
   *  through the /admin endpoints. Start, status and organizers are frozen —
   *  only the scenario, files and the author can change. */
  adminMode = false;

  // Author reassignment (admin mode): applied together with the next save.
  authorQuery = "";
  authorResults: AdminPlayerListItem[] = [];
  isSearchingAuthors = false;
  pendingAuthor: AdminPlayerListItem | null = null;
  private authorSearchTimer: ReturnType<typeof setTimeout> | undefined;

  name = "";
  /** The name as the server last confirmed it — what "Переименовать" compares
   *  against, so the button only offers to write an actual change. */
  savedName = "";
  isRenamingGame = false;
  levels: EditorLevel[] = [];
  /** Bonus keys of the whole game (engine SHEP-0020): EFFECTS_KEY conditions that
   *  never end a level, saved with the scenario under `game_wide`. */
  gameKeys: EditorCondition[] = [];
  files: UploadedFile[] = [];
  /** Level names of the game as the server has it, for telling a rename from a new level. */
  private savedLevelIds = new Set<string>();
  /** Renames of saved levels since the last save (engine SHEP-0017 phase 3). */
  private levelRenames: LevelRename[] = [];
  /** The level the rename modal is open for, or null. */
  renamingLevel: EditorLevel | null = null;
  renameLevelValue = "";
  renameLevelRoutes = true;

  isImporting = false;
  isYamlOpen = false;
  /** Whether the zip package is being built by the server right now. */
  isExportingZip = false;
  /** The working copy of the scenario as text — what the text area shows, what
   *  «Скачать» writes and what «Применить» reads. */
  yamlText = "";
  /** What is wrong with the text, shown under the text area. */
  yamlError: string | null = null;
  /** Files an imported scenario refers to that this game does not have. */
  missingFiles: MissingScenarioFile[] = [];
  /** File metadata as the imported document carried it: what a relink matches
   *  the game's own files against, by name. */
  private importedFiles: FilePayload[] = [];

  startAtLocal = "";
  /** What the last check of the scenario found. Once it found something, it is
   *  rechecked on every interaction, so a fixed error goes away as it is fixed. */
  validationErrors: ScenarioError[] = [];
  /** {@link validationErrors} by the level they are about, by level position. */
  private levelErrors: ScenarioError[][] = [];
  /** {@link validationErrors} by the game key they are about, by its position. */
  private gameKeyErrors: ScenarioError[][] = [];
  /** Every rule the server found broken in the last save (`ScenarioErrors`). */
  serverErrors: string[] = [];

  activeTab: EditorTab = DEFAULT_TAB;

  /** The scenario last confirmed by the server. Kept separately from the
   * editor objects so changing them immediately makes an unload warning work. */
  private savedScenario: ScenarioPayload | undefined;
  /** YAML that is still only in the text area, not in the editor model. */
  private hasPendingYamlChanges = false;

  /** guid -> local blob URL, for instant previews right after upload
   *  (the CDN copy may not be readable for a moment). Shared with child
   *  hint editors so their previews resolve to the local copy too. */
  objectUrls = new Map<string, string>();

  /** Absent in admin mode and for a game past editing: there is no draft there. */
  draftAutosave: DraftAutosave | undefined;
  draftNotice: DraftNotice | null = null;

  /** The editor against the saved scenario; null until a scenario is loaded. */
  scenarioDiff: ScenarioDiff | null = null;
  showChanges = true;
  isYamlDiffOpen = false;
  yamlDiff: DiffRow[] = [];
  private diffTimer: ReturnType<typeof setTimeout> | undefined;

  private routeSubscription: Subscription | undefined;

  constructor(
    private constructorService: ConstructorService,
    private adminService: AdminService,
    private route: ActivatedRoute,
    private snackbar: SnackbarService,
    private http: HttpAdapter,
    private uploadPrompt: UploadPromptService,
    private localDrafts: LocalDraftStore,
    private errorHandler: ErrorHandler,
    private location: Location,
  ) {
  }

  ngOnInit(): void {
    this.adminMode = this.route.snapshot.data["admin"] === true;
    const tab = this.route.snapshot.queryParamMap.get("tab");
    if (isEditorTab(tab)) {
      this.activeTab = tab;
    }
    this.routeSubscription = this.route.paramMap.subscribe((params: ParamMap) => {
      const id = Number(params.get("id"));
      if (Number.isNaN(id)) {
        return;
      }
      this.gameId = id;
      this.load();
    });
  }

  ngOnDestroy(): void {
    clearTimeout(this.diffTimer);
    this.draftAutosave?.flush();
    this.draftAutosave?.dispose();
    this.objectUrls.forEach(url => URL.revokeObjectURL(url));
    this.routeSubscription?.unsubscribe();
    if (this.authorSearchTimer) clearTimeout(this.authorSearchTimer);
  }

  /** Ask the browser to keep the tab open while the server has not confirmed
   * the scenario currently in the editor. Browsers supply their own prompt. */
  @HostListener("window:beforeunload", ["$event"])
  onBeforeUnload(event: BeforeUnloadEvent): void {
    if (!this.hasUnsavedScenarioChanges()) {
      return;
    }
    event.preventDefault();
    event.returnValue = "";
  }

  /** Confirm internal navigation when it would discard the working copy. */
  canLeaveEditor(): boolean {
    if (!this.hasUnsavedScenarioChanges()) {
      return true;
    }
    if (this.draftAutosave) {
      this.draftAutosave.flush();
      return confirm("Черновик ещё не сохранён. Покинуть страницу и потерять последние изменения?");
    }
    return confirm("В сценарии есть несохранённые изменения. Покинуть страницу и потерять их?");
  }

  // Any of these may have changed the form; the autosave looks 3 s later.
  @HostListener("input")
  @HostListener("change")
  @HostListener("click")
  @HostListener("pointerup")
  onEditorInteraction(): void {
    this.draftAutosave?.touch();
    this.scheduleDiff();
  }

  /** Switch the section shown, and keep it in the address so a reload or a
   *  shared link opens the same one. The address is replaced, not pushed:
   *  the router (and its leave guard) is not involved in switching a tab. */
  selectTab(tab: EditorTab): void {
    this.activeTab = tab;
    const params = new URLSearchParams(this.location.path(false).split("?")[1] ?? "");
    if (tab === DEFAULT_TAB) {
      params.delete("tab");
    } else {
      params.set("tab", tab);
    }
    const path = this.location.path(false).split("?")[0];
    this.location.replaceState(path, params.toString());
  }

  /** The tabs with how many things on each need attention. */
  get tabItems(): TabBarItem<EditorTab>[] {
    return EDITOR_TABS.map(tab => ({...tab, alerts: this.tabAlerts(tab.id)}));
  }

  onTabSelected(tab: string): void {
    if (isEditorTab(tab)) {
      this.selectTab(tab);
    }
  }

  /** How many things on a tab need attention, for a badge on the tab. */
  tabAlerts(tab: EditorTab): number {
    const errors = this.validationErrors.filter(e => e.section === tab).length;
    return tab === "files" ? errors + this.missingFiles.length : errors;
  }

  /** Errors about the level at this position. */
  errorsOfLevel(index: number): ScenarioError[] {
    return this.levelErrors[index] ?? [];
  }

  /** Errors about the game key at this position. */
  errorsOfGameKey(index: number): ScenarioError[] {
    return this.gameKeyErrors[index] ?? [];
  }

  /** Show where an error can be fixed: its tab, and its level opened. */
  goToError(error: ScenarioError): void {
    this.selectTab(error.section);
    if (error.gameKeyIndex !== undefined) {
      setTimeout(() => document.querySelector(`[data-game-key-index="${error.gameKeyIndex}"]`)
        ?.scrollIntoView({behavior: "smooth", block: "start"}));
      return;
    }
    const index = error.levelIndex;
    if (index === undefined) {
      // the tab's own content starts right under the tab bar
      setTimeout(() => document.querySelector("app-tab-bar.editor-tabs")
        ?.scrollIntoView({behavior: "smooth", block: "start"}));
      return;
    }
    const level = this.levels[index];
    if (level) {
      level.expanded = true;
    }
    // after change detection has shown the tab and opened the card
    setTimeout(() => {
      document.querySelector(`[data-level-index="${index}"]`)
        ?.scrollIntoView({behavior: "smooth", block: "start"});
    });
  }

  private setValidationErrors(errors: ScenarioError[]): void {
    this.validationErrors = errors;
    this.levelErrors = [];
    this.gameKeyErrors = [];
    for (const error of errors) {
      if (error.levelIndex !== undefined) {
        (this.levelErrors[error.levelIndex] ??= []).push(error);
      }
      if (error.gameKeyIndex !== undefined) {
        (this.gameKeyErrors[error.gameKeyIndex] ??= []).push(error);
      }
    }
  }

  levelDiff(index: number): LevelDiff | undefined {
    return this.showChanges ? this.scenarioDiff?.levels[index] : undefined;
  }

  get nameChanged(): boolean {
    return this.showChanges && !!this.scenarioDiff?.name;
  }

  get changesSummary(): string {
    const diff = this.scenarioDiff;
    if (!diff) {
      return "";
    }
    const renamed = diff.levels.filter(l => l.renamedFrom !== null).length;
    // a renamed level that was also edited counts in both
    const changed = diff.levels.filter(l => l.edited && !l.isNew).length;
    const added = diff.levels.filter(l => l.isNew).length;
    return [
      diff.name ? "название" : "",
      renamed ? `переименовано уровней: ${renamed}` : "",
      changed ? `изменено уровней: ${changed}` : "",
      added ? `добавлено: ${added}` : "",
      diff.deletedLevelIds.length ? `удалено: ${diff.deletedLevelIds.length}` : "",
    ].filter(Boolean).join(", ");
  }

  toggleYamlDiff(): void {
    this.isYamlDiffOpen = !this.isYamlDiffOpen;
    if (this.isYamlDiffOpen) {
      this.refreshYamlDiff();
    }
  }

  openYamlDiff(): void {
    this.isYamlDiffOpen = true;
    this.refreshYamlDiff();
    setTimeout(() => document.getElementById("scenario-changes")?.scrollIntoView({behavior: "smooth"}));
  }

  private scheduleDiff(): void {
    clearTimeout(this.diffTimer);
    this.diffTimer = setTimeout(() => this.refreshDiff(), 250);
  }

  private refreshDiff(): void {
    clearTimeout(this.diffTimer);
    if (this.validationErrors.length > 0) {
      this.setValidationErrors(validateScenario(this.buildScenario()));
    }
    if (!this.savedScenario) {
      this.scenarioDiff = null;
      return;
    }
    this.scenarioDiff = diffScenario(this.savedScenario, this.buildScenario());
    if (this.isYamlDiffOpen) {
      this.refreshYamlDiff();
    }
  }

  private refreshYamlDiff(): void {
    const saved = this.savedScenario;
    if (!saved) {
      this.yamlDiff = [];
      return;
    }
    Promise.all([scenarioToYaml(saved), scenarioToYaml(this.buildScenario())]).then(
      ([before, after]) => {
        this.yamlDiff = foldUnchanged(diffLines(before.split("\n"), after.split("\n")));
      },
      () => this.snackbar.error("Не удалось подготовить YAML"),
    );
  }

  @HostListener("window:online")
  @HostListener("window:focus")
  onConnectionMayBeBack(): void {
    this.draftAutosave?.retryNow();
  }

  get status(): string | undefined {
    return this.game?.status;
  }

  statusLabel(status: string | undefined): string {
    if (!status) {
      return "";
    }
    return STATUS_LABELS[status] ?? status;
  }

  get isEditable(): boolean {
    if (this.adminMode) {
      // The admin endpoints work only on completed games.
      return this.game?.status === "complete";
    }
    return isEditableStatus(this.game?.status);
  }

  /** A release stays editable until the game is complete (admins even then). */
  /** The release is edited on its own page — link there rather than inline. */
  get releaseLink(): string {
    return this.adminMode
      ? `/admin/games/${this.gameId}/release`
      : `/games/constructor/${this.gameId}/release`;
  }

  get canOpenWaivers(): boolean {
    return !this.adminMode && this.isEditable && this.game?.status !== "getting_waivers";
  }

  get canComplete(): boolean {
    return !this.adminMode && this.game?.status === "finished";
  }

  load() {
    this.isLoading = true;
    const source = this.adminMode
      ? forkJoin({
        game: this.adminService.getGame(this.gameId),
        // the admin endpoints only work on a completed game
        gameWide: this.adminService.getGameWide(this.gameId),
      })
      : forkJoin({
        game: this.constructorService.getGame(this.gameId),
        gameWide: this.constructorService.getGameWide(this.gameId),
      });
    source.subscribe({
      next: ({game, gameWide}) => {
        this.applyGame(game, gameWide);
        this.isLoading = false;
        if (!this.adminMode) {
          this.loadDraft();
        }
      },
      error: () => {
        this.isLoading = false;
      },
    });
  }

  /** Without `gameWide` (the answer to a save) the game keys stay as they are:
   *  they were just saved with the scenario. */
  private applyGame(game: FullGame, gameWide?: GameWidePayload) {
    this.game = game;
    if (gameWide) {
      this.gameKeys = this.toGameKeys(gameWide.conditions);
    }
    this.name = game.name;
    this.savedName = game.name;
    this.startAtLocal = game.start_at ? this.toLocalInput(game.start_at) : this.defaultStartAtLocal();

    const rawLevels = [...(game.levels ?? [])].sort(
      (a, b) => (a.number_in_game ?? 0) - (b.number_in_game ?? 0),
    );
    this.levels = rawLevels.map(level => this.toEditorLevel(level));
    this.savedLevelIds = new Set(rawLevels.map(level => level.name_id));
    this.levelRenames = [];
    this.renamingLevel = null;

    // The game as the server has it replaces whatever was imported, the text
    // area's working copy included.
    this.importedFiles = [];
    this.missingFiles = [];
    this.yamlText = "";
    this.yamlError = null;
    if (this.isYamlOpen) {
      this.refreshYamlText();
    }

    // Reconstruct the files list: prefer a server-provided files array if any,
    // otherwise rebuild best-effort entries from the guids referenced in hints.
    // Keep files already uploaded this session (they may not yet be referenced
    // by any hint, so they wouldn't be re-derived from the scenario).
    this.files = this.mergeFiles(this.files, this.collectFiles(game));
    // `cleanHint` intentionally retains the link-preview object, so keep a
    // serialized copy instead of letting an editor mutation alter the baseline.
    this.savedScenario = JSON.parse(JSON.stringify(this.buildScenario())) as ScenarioPayload;
    this.hasPendingYamlChanges = false;
    this.refreshDiff();
  }

  /** Merge two file lists by guid; entries in `existing` win (richer metadata). */
  private mergeFiles(existing: UploadedFile[], incoming: UploadedFile[]): UploadedFile[] {
    const map = new Map<string, UploadedFile>();
    for (const f of incoming) {
      map.set(f.guid, f);
    }
    for (const f of existing) {
      map.set(f.guid, f);
    }
    return Array.from(map.values());
  }

  private toEditorLevel(level: Level): EditorLevel {
    const scenario = level.scenario;
    return this.toEditorLevelFrom(
      scenario?.id ?? level.name_id,
      (scenario?.conditions ?? []) as unknown[],
      (scenario?.time_hints ?? []) as TimeHintPayload[],
    );
  }

  /** The editor's view of one level, from the level as the contract spells it —
   *  the shape the API answers with and the one a YAML import produces. */
  private toEditorLevelFrom(
    id: string,
    conditions: unknown[],
    timeHints: TimeHintPayload[],
  ): EditorLevel {
    const editor: EditorLevel = {
      expanded: false,
      id,
      winKeysText: "",
      autoFinishTime: null,
      autoFinishEffects: this.newEffects(),
      keyConditions: [],
      timerConditions: [],
      time_hints: timeHints.map(th => ({
        time: th.time,
        hint: (th.hint ?? []) as HintPayload[],
      })),
    };

    for (const condition of conditions as any[]) {
      const keys: string[] = Array.isArray(condition.keys) ? condition.keys : [];
      const effects = this.toEffects(condition.effects);
      const actionTime = typeof condition.action_time === "number" ? condition.action_time : null;

      switch (condition.type) {
        case ScenarioConditionType.winKey:
          editor.winKeysText = [editor.winKeysText, keys.join(" ")].filter(Boolean).join(" ");
          break;
        case ScenarioConditionType.effectsKey:
          editor.keyConditions.push({keysText: keys.join(" "), action_time: null, effects});
          break;
        case ScenarioConditionType.effectsTimer:
          if (effects.level_up && editor.autoFinishTime === null) {
            editor.autoFinishTime = actionTime;
            editor.autoFinishEffects = effects;
          } else {
            // Extra winning timers are invalid per the contract — demote them.
            editor.timerConditions.push({
              keysText: "",
              action_time: actionTime,
              effects: {...effects, level_up: false, next_level: null},
            });
          }
          break;
      }
    }

    return editor;
  }

  /** The editor's view of the game keys, from their conditions as the contract
   *  spells them. Anything but a key with effects can't be a game key. */
  private toGameKeys(conditions: unknown): EditorCondition[] {
    if (!Array.isArray(conditions)) {
      return [];
    }
    return conditions
      .filter(condition => condition?.type === ScenarioConditionType.effectsKey)
      .map(condition => ({
        keysText: (Array.isArray(condition.keys) ? condition.keys : []).join(" "),
        action_time: null,
        effects: this.toEffects(condition.effects),
      }));
  }

  private toEffects(raw: any): EffectsPayload {
    const effects = Array.isArray(raw) ? raw[0] : raw;
    return {
      id: effects?.id ?? generateEffectId(),
      hints: (effects?.hints ?? effects?.hints_ ?? []) as HintPayload[],
      bonus_minutes: typeof effects?.bonus_minutes === "number" ? effects.bonus_minutes : 0,
      level_up: effects?.level_up === true,
      next_level: effects?.next_level ?? null,
    };
  }

  private collectFiles(game: FullGame): UploadedFile[] {
    const provided = (game as any).files;
    if (Array.isArray(provided) && provided.length > 0) {
      return provided as UploadedFile[];
    }

    // The server doesn't return file metadata here, so derive at least the
    // content type from the hint types referencing each guid (for previews).
    const kinds = new Map<string, string | undefined>();
    const note = (h: HintPayload) => {
      if (h.file_guid && !kinds.has(h.file_guid)) {
        kinds.set(h.file_guid, this.contentTypeForHintType(h.type));
      }
      if (h.thumb_guid && !kinds.has(h.thumb_guid)) {
        kinds.set(h.thumb_guid, "photo");
      }
    };

    (game.levels ?? []).forEach(level => {
      (level.scenario?.time_hints ?? []).forEach(th => {
        (th.hint ?? []).forEach(note);
      });
      (level.scenario?.conditions ?? []).forEach((c: any) => {
        const eff = Array.isArray(c.effects) ? c.effects[0] : c.effects;
        const hints = eff?.hints ?? eff?.hints_ ?? [];
        hints.forEach((h: HintPayload) => note(h));
      });
    });

    return Array.from(kinds.entries()).map(([guid, contentType]) => ({
      guid,
      original_filename: guid,
      extension: "",
      content_type: contentType,
    }));
  }

  private contentTypeForHintType(type: HintType): string | undefined {
    switch (type) {
      case HintType.photo:
      case HintType.sticker:
        return "photo";
      case HintType.video:
      case HintType.animation:
      case HintType.video_note:
        return "video";
      case HintType.audio:
      case HintType.voice:
        return "audio";
      case HintType.document:
        return "document";
      default:
        return undefined;
    }
  }

  addLevel() {
    this.levels.push({
      expanded: true,
      id: nextLevelId(this.allLevelIds()),
      winKeysText: "",
      autoFinishTime: null,
      autoFinishEffects: this.newEffects(),
      keyConditions: [],
      timerConditions: [],
      time_hints: [{time: 0, hint: []}],
    });
  }

  onLevelToggle(level: EditorLevel, event: Event) {
    level.expanded = (event.target as HTMLDetailsElement).open;
  }

  anyLevelExpanded(): boolean {
    return this.levels.some(l => l.expanded);
  }

  removeLevel(index: number) {
    const [removed] = this.levels.splice(index, 1);
    if (removed) {
      this.levelRenames = this.levelRenames.filter(r => r.new !== removed.id);
    }
  }

  openLevelRename(level: EditorLevel): void {
    if (!this.isEditable) {
      return;
    }
    this.renamingLevel = level;
    this.renameLevelValue = level.id;
    this.renameLevelRoutes = true;
    setTimeout(() => (document.getElementById("level-rename-input") as HTMLInputElement | null)?.select());
  }

  cancelLevelRename(): void {
    this.renamingLevel = null;
  }

  @HostListener("document:keydown.escape")
  onEscapeLevelRename(): void {
    this.cancelLevelRename();
  }

  /** Why the name in the rename modal can't be taken, or null when it can. */
  get levelRenameError(): string | null {
    const level = this.renamingLevel;
    const next = this.renameLevelValue.trim();
    if (!level || next === level.id) {
      return null;
    }
    if (!isValidLevelId(next)) {
      return "Только латинские буквы, цифры, «_» и «-», без пробелов.";
    }
    if (this.levels.some(l => l !== level && l.id === next)) {
      return "В игре уже есть уровень с таким ID.";
    }
    return null;
  }

  /** Apply the rename to the form only; it reaches the server with the draft and the save. */
  confirmLevelRename(): void {
    const level = this.renamingLevel;
    const next = this.renameLevelValue.trim();
    if (!level || this.levelRenameError !== null) {
      return;
    }
    this.renamingLevel = null;
    const previous = level.id;
    if (next === previous) {
      return;
    }
    this.levelRenames = composeLevelRename(this.levelRenames, this.savedLevelIds, previous, next);
    level.id = next;
    if (this.renameLevelRoutes) {
      this.retargetRoutes(previous, next);
    }
    this.draftAutosave?.touch();
    this.refreshDiff();
  }

  /** Point every routed level-up at `previous` to `next`. */
  private retargetRoutes(previous: string, next: string): void {
    for (const level of this.levels) {
      const effects = [
        level.autoFinishEffects,
        ...level.keyConditions.map(c => c.effects),
        ...level.timerConditions.map(c => c.effects),
      ];
      for (const e of effects) {
        if (e.next_level === previous) {
          e.next_level = next;
        }
      }
    }
  }

  moveLevel(index: number, delta: number) {
    const target = index + delta;
    if (target < 0 || target >= this.levels.length) {
      return;
    }
    moveItemInArray(this.levels, index, target);
  }

  onLevelDrop(event: CdkDragDrop<EditorLevel[]>) {
    moveItemInArray(this.levels, event.previousIndex, event.currentIndex);
  }

  allLevelIds(): string[] {
    return this.levels.map(l => l.id);
  }

  /**
   * Live routing graph of the levels being edited. Recomputed on each change
   * detection from the current editor state so the graph tracks edits; the
   * graph component memoizes the layout by content so this stays cheap.
   *
   * The default win (win key) is the sequential spine the graph already draws,
   * so only the explicit `next_level` jumps are emitted here: the winning timer
   * ("автозавершение") and any EFFECTS_KEY condition whose effect advances the
   * level. Non-winning timers never advance, so they contribute no routes.
   */
  getGraphLevels(): GraphLevel[] {
    const idToPos = new Map<string, number>();
    this.levels.forEach((level, pos) => {
      if (!idToPos.has(level.id)) {
        idToPos.set(level.id, pos);
      }
    });

    const resolveTarget = (nextLevel: string | null, pos: number): number | undefined => {
      if (nextLevel && nextLevel.length > 0) {
        return idToPos.get(nextLevel);
      }
      // No explicit target on a winning effect means "the next level".
      return pos + 1;
    };

    return this.levels.map((level, pos) => {
      const routes: GraphRoute[] = [];

      if (level.autoFinishTime != null) {
        const target = resolveTarget(level.autoFinishEffects.next_level, pos);
        if (target !== undefined) {
          routes.push({target, kind: 'timer', label: timerRouteLabel(Number(level.autoFinishTime))});
        }
      }

      for (const condition of level.keyConditions) {
        if (condition.effects.level_up !== true) {
          continue;
        }
        const target = resolveTarget(condition.effects.next_level, pos);
        if (target !== undefined) {
          routes.push({target, kind: 'key', label: keyRouteLabel(parseKeys(condition.keysText))});
        }
      }

      const winKeys = parseKeys(level.winKeysText);
      return {
        id: level.id,
        name: level.id,
        number: pos + 1,
        winLabel: winKeys.length > 0 ? keyRouteLabel(winKeys) : undefined,
        routes,
      };
    });
  }

  /** Scroll to the level card with the given id and briefly highlight it. */
  onGraphLevelSelected(id: string): void {
    const level = this.levels.find(l => l.id === id);
    if (level) {
      // Keep it open past the next change detection (the card binds [open]).
      level.expanded = true;
    }
    scrollToLevel(id);
  }

  /** Whether the preview spoiler is open — nothing is built while it is shut. */
  isPreviewOpen = false;

  private previewSignature = "";
  private previewGameCache: FullGame | undefined;

  onPreviewToggle(event: Event) {
    this.isPreviewOpen = (event.target as HTMLDetailsElement).open;
  }

  /**
   * The scenario being edited as it will be read — the same view the game's
   * card and an organizer with the permission get, built from the payload the
   * next save would send, so unsaved edits are included.
   *
   * Rebuilt only when that payload actually changes: the read-only view (and
   * the hint parts under it, which re-cover a revealed spoiler when their hint
   * changes) sees stable objects while the author scrolls or types elsewhere.
   */
  get previewGame(): FullGame | undefined {
    if (!this.isPreviewOpen || !this.game) {
      return undefined;
    }

    const scenario = this.buildScenario();
    const signature = JSON.stringify(scenario);
    if (signature !== this.previewSignature || this.previewGameCache === undefined) {
      this.previewSignature = signature;
      this.previewGameCache = toPreviewGame(scenario, this.game);
    }
    return this.previewGameCache;
  }

  /** Auto-capitalize keys as the user types. */
  upperKeys(value: string): string {
    return value.toUpperCase();
  }

  /** Empty is fine (no condition emitted); every entered key must match. */
  areKeysOk(text: string): boolean {
    return parseKeys(text).every(isValidKey);
  }

  isLevelIdOk(id: string): boolean {
    return isValidLevelId(id);
  }

  conditionsCount(level: EditorLevel): number {
    return (parseKeys(level.winKeysText).length > 0 ? 1 : 0)
      + (level.autoFinishTime != null ? 1 : 0)
      + level.keyConditions.length
      + level.timerConditions.length;
  }

  hintsCount(level: EditorLevel): number {
    return level.time_hints.length;
  }

  hiddenEffectConditionsCount(level: EditorLevel): number {
    return level.keyConditions.length + level.timerConditions.length;
  }

  toggleEffectConditions(): void {
    this.showEffectConditions = !this.showEffectConditions;
  }

  addTimeHint(level: EditorLevel) {
    const maxTime = level.time_hints.reduce((m, th) => Math.max(m, th.time), -1);
    level.time_hints.push({time: maxTime + 5, hint: []});
  }

  removeTimeHint(level: EditorLevel, index: number) {
    level.time_hints.splice(index, 1);
  }

  addHint(timeHint: EditorTimeHint, type: HintType) {
    timeHint.hint.push({type});
  }

  removeHint(timeHint: EditorTimeHint, index: number) {
    timeHint.hint.splice(index, 1);
  }

  /** A lone part has nowhere to go, so the grip and arrows stay away. */
  canReorderHints(timeHint: EditorTimeHint): boolean {
    return this.isEditable && timeHint.hint.length > 1;
  }

  moveHint(timeHint: EditorTimeHint, index: number, delta: number) {
    const target = index + delta;
    if (target < 0 || target >= timeHint.hint.length) {
      return;
    }
    moveItemInArray(timeHint.hint, index, target);
  }

  onHintDrop(timeHint: EditorTimeHint, event: CdkDragDrop<HintPayload[]>) {
    moveItemInArray(timeHint.hint, event.previousIndex, event.currentIndex);
  }

  addKeyCondition(level: EditorLevel) {
    level.keyConditions.push({keysText: "", action_time: null, effects: this.newEffects()});
  }

  removeKeyCondition(level: EditorLevel, index: number) {
    level.keyConditions.splice(index, 1);
  }

  addGameKey() {
    this.gameKeys.push({keysText: "", action_time: null, effects: this.newEffects()});
  }

  removeGameKey(index: number) {
    this.gameKeys.splice(index, 1);
  }

  addTimerCondition(level: EditorLevel) {
    level.timerConditions.push({keysText: "", action_time: null, effects: this.newEffects()});
  }

  removeTimerCondition(level: EditorLevel, index: number) {
    level.timerConditions.splice(index, 1);
  }

  private newEffects(): EffectsPayload {
    return {
      id: generateEffectId(),
      hints: [],
      bonus_minutes: 0,
      level_up: false,
      next_level: null,
    };
  }

  onFileSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) {
      return;
    }

    this.isUploading = true;
    const uploadFn = (options?: UploadOptions) => this.adminMode
      ? this.adminService.uploadGameFile(this.gameId, file, options)
      : this.constructorService.uploadFile(this.gameId, file, options);
    this.uploadPrompt.upload(file, uploadFn).pipe(
      finalize(() => {
        this.isUploading = false;
        input.value = "";
      }),
    ).subscribe({
      next: uploaded => {
        this.addFile(uploaded);
        // A HEIC source can't render locally (converted → server JPEG previews
        // instead; kept as-is → no preview), so skip the object URL for it.
        if (uploaded?.guid && !isHeicFile(file)) {
          this.objectUrls.set(uploaded.guid, URL.createObjectURL(file));
        }
        this.snackbar.success(`Файл загружен: ${uploaded.original_filename}${uploaded.extension}`);
      },
      error: err => {
        this.snackbar.error(`Не удалось загрузить файл: ${describeError(err)}`);
      },
    });
  }

  /** A file uploaded from inside a hint editor — register it in the list. */
  onHintFileUploaded(file: UploadedFile) {
    this.addFile(file);
  }

  /** A file renamed from inside a hint editor — update the shared list. */
  onHintFileRenamed(file: UploadedFile) {
    if (!file || !file.guid) {
      return;
    }
    this.files = this.files.map(f => (f.guid === file.guid ? {...f, ...file} : f));
  }

  private addFile(file: UploadedFile) {
    this.draftAutosave?.touch();
    if (!file || !file.guid) {
      this.snackbar.error("Сервер вернул файл без идентификатора");
      return;
    }
    this.files = [...this.files.filter(f => f.guid !== file.guid), file];
    // A file uploaded to fill a gap an import left should close it right away,
    // without the author importing the document a second time.
    this.relinkImportedFiles();
  }

  /** guid of the file currently being renamed inline, or null. */
  renamingGuid: string | null = null;
  renameValue = "";
  isRenaming = false;

  /** Editable base filename (without extension) of a file, empty if unnamed.
   *  The extension is a separate server-managed field (e.g. `.tar.gz`) and is
   *  not part of what we rename. */
  currentFilename(file: UploadedFile): string {
    const hasName = file.original_filename && file.original_filename !== file.guid;
    return hasName ? file.original_filename : "";
  }

  startRename(file: UploadedFile) {
    this.renamingGuid = file.guid;
    this.renameValue = this.currentFilename(file);
  }

  cancelRename() {
    this.renamingGuid = null;
    this.renameValue = "";
  }

  confirmRename(file: UploadedFile) {
    const filename = this.renameValue.trim();
    if (!filename) {
      this.snackbar.error("Имя файла не может быть пустым");
      return;
    }
    if (filename === this.currentFilename(file)) {
      this.cancelRename();
      return;
    }

    this.isRenaming = true;
    this.constructorService.renameFile(this.gameId, file.guid, filename).subscribe({
      next: updated => {
        this.applyRenamed(file.guid, updated, filename);
        this.isRenaming = false;
        this.cancelRename();
        this.snackbar.success("Файл переименован");
      },
      error: err => {
        this.isRenaming = false;
        this.snackbar.error(`Не удалось переименовать файл: ${describeError(err)}`);
      },
    });
  }

  /** Update the local file entry after a rename. Prefer the server's echo of
   *  the file; fall back to the entered base name, keeping the existing
   *  extension (the server manages it as a separate field). */
  private applyRenamed(guid: string, updated: UploadedFile | null, filename: string) {
    this.files = this.files.map(f => {
      if (f.guid !== guid) {
        return f;
      }
      if (updated && updated.guid) {
        return {...f, ...updated};
      }
      return {...f, original_filename: filename};
    });
  }

  /** guid of the file currently being deleted, or null. */
  deletingGuid: string | null = null;

  /** Remove the file from the game — and, when nothing else uses it, for good.
   *  The server refuses while a level or the release still refers to it, so
   *  there is nothing to check here beyond asking. */
  deleteFile(file: UploadedFile) {
    if (!confirm(`Удалить файл «${this.fileLabel(file)}» из игры?`)) {
      return;
    }

    this.deletingGuid = file.guid;
    this.constructorService.deleteFile(this.gameId, file.guid).pipe(
      finalize(() => { this.deletingGuid = null; }),
    ).subscribe({
      next: () => {
        this.files = this.files.filter(f => f.guid !== file.guid);
        const objectUrl = this.objectUrls.get(file.guid);
        if (objectUrl) {
          URL.revokeObjectURL(objectUrl);
          this.objectUrls.delete(file.guid);
        }
        this.snackbar.success("Файл удалён");
      },
      error: err => {
        this.snackbar.error(`Не удалось удалить файл: ${describeError(err)}`);
      },
    });
  }

  fileLabel(file: UploadedFile): string {
    const hasName = file.original_filename && file.original_filename !== file.guid;
    if (!hasName) {
      return `файл ${file.guid.slice(0, 8)}…`;
    }
    return `${file.original_filename}${file.extension || ""}`;
  }

  fileIcon(file: UploadedFile): AppIcon {
    if (file.content_type && CONTENT_TYPE_ICON[file.content_type]) {
      return CONTENT_TYPE_ICON[file.content_type];
    }
    return AppIcon.files;
  }

  fileContentTypeLabel(file: UploadedFile): string | undefined {
    if (!file.content_type) {
      return undefined;
    }
    return CONTENT_TYPE_LABELS[file.content_type] ?? file.content_type;
  }

  filePreviewKind(file: UploadedFile): FilePreviewKind {
    switch (file.content_type) {
      case "photo":
      case "sticker":
        return "image";
      case "video":
      case "animation":
        return "video";
      case "video_note":
        return "video_note";
      case "audio":
      case "voice":
        return "audio";
      default:
        return "none";
    }
  }

  fileUrl(file: UploadedFile): string {
    return this.objectUrls.get(file.guid) ?? this.http.getFileUrl(this.gameId, file.guid);
  }

  private buildScenario(): ScenarioPayload {
    const renames = keepRenamesFor(this.levelRenames, this.levels.map(level => level.id.trim()));
    return {
      ...(renames.length > 0 ? {[CHANGES_KEY]: {level_rename: renames}} : {}),
      name: this.name.trim(),
      __model_version__: SCENARIO_MODEL_VERSION,
      levels: this.levels.map(level => ({
        id: level.id.trim(),
        __model_version__: SCENARIO_MODEL_VERSION,
        time_hints: level.time_hints.map(th => ({
          time: Number(th.time),
          hint: th.hint.map(h => cleanHint(h)),
        })),
        conditions: this.buildConditions(level),
      })),
      files: this.files.map(f => ({
        guid: f.guid,
        original_filename: f.original_filename,
        extension: f.extension,
        content_type: f.content_type,
        mime_type: f.mime_type,
        sha256: f.sha256,
      })),
      game_wide: {
        conditions: this.gameKeys.map(c => ({
          type: ScenarioConditionType.effectsKey,
          keys: parseKeys(c.keysText),
          // a game key never moves a team (SHEP-0020)
          effects: {...this.buildEffects(c.effects), level_up: false, next_level: null},
        })),
      },
    };
  }

  private buildConditions(level: EditorLevel) {
    const conditions: any[] = [];

    const winKeys = parseKeys(level.winKeysText);
    if (winKeys.length > 0) {
      conditions.push({type: ScenarioConditionType.winKey, keys: winKeys});
    }

    if (level.autoFinishTime != null) {
      conditions.push({
        type: ScenarioConditionType.effectsTimer,
        action_time: Number(level.autoFinishTime),
        effects: {...this.buildEffects(level.autoFinishEffects), level_up: true},
      });
    }

    level.keyConditions.forEach(c => {
      conditions.push({
        type: ScenarioConditionType.effectsKey,
        keys: parseKeys(c.keysText),
        effects: this.buildEffects(c.effects),
      });
    });

    level.timerConditions.forEach(c => {
      conditions.push({
        type: ScenarioConditionType.effectsTimer,
        action_time: c.action_time != null ? Number(c.action_time) : undefined,
        effects: {...this.buildEffects(c.effects), level_up: false, next_level: null},
      });
    });

    return conditions;
  }

  private buildEffects(e: EffectsPayload): EffectsPayload {
    return {
      id: e.id,
      hints: e.hints.map(h => cleanHint(h)),
      bonus_minutes: Number(e.bonus_minutes) || 0,
      level_up: e.level_up === true,
      next_level: e.next_level && e.next_level.length > 0 ? e.next_level : null,
    };
  }

  /** Whether the typed name is a change worth writing.
   *
   *  Not in admin mode: `/games/my/...` belongs to the game's own author, and
   *  an admin edits a completed game — which is frozen — through /admin, where
   *  the name still travels with the scenario.
   */
  get canRename(): boolean {
    const name = this.name.trim();
    return !this.adminMode
      && this.isEditable
      && !this.isRenamingGame
      && name.length > 0
      && name !== this.savedName;
  }

  /** Write just the name, leaving the scenario alone — a draft without levels
   *  cannot be saved as a scenario, and that is exactly when a name typed in a
   *  hurry wants fixing. */
  renameGame() {
    if (this.adminMode || !this.isEditable || this.isRenamingGame) {
      return;
    }
    const name = this.name.trim();
    if (!name) {
      this.snackbar.error("Название игры не может быть пустым");
      return;
    }
    if (name === this.savedName) {
      return;
    }

    this.isRenamingGame = true;
    this.constructorService.renameGame(this.gameId, name).subscribe({
      next: renamed => {
        this.isRenamingGame = false;
        this.name = renamed.name;
        this.savedName = renamed.name;
        if (this.game) {
          this.game.name = renamed.name;
        }
        if (this.savedScenario) {
          this.savedScenario = {...this.savedScenario, name: renamed.name};
        }
        this.refreshDiff();
        this.snackbar.success("Игра переименована");
      },
      error: () => {
        this.isRenamingGame = false;
      },
    });
  }

  get isDraftStale(): boolean {
    const notice = this.draftNotice;
    return notice !== null && notice.kind !== "choice" && notice.stale;
  }

  get draftStatusText(): string | null {
    const autosave = this.draftAutosave;
    switch (autosave?.status) {
      case "saving":
        return "Сохраняется…";
      case "saved":
        return `Черновик сохранён · ${formatDraftTime(autosave.savedAt)}`;
      case "local":
        return `Нет связи — черновик сохранён на этом устройстве · ${formatDraftTime(autosave.keptLocallyAt)}`;
      case "failed":
        return "Не удалось сохранить черновик";
      default:
        return null;
    }
  }

  formatDraftTime(iso: string | null | undefined): string {
    return formatDraftTime(iso);
  }

  private loadDraft(): void {
    this.draftAutosave?.dispose();
    this.draftAutosave = undefined;
    this.draftNotice = null;
    if (!this.isEditable) {
      return;
    }
    this.constructorService.getDraft(this.gameId).subscribe({
      next: state => this.applyDraftState(state),
    });
  }

  private applyDraftState(state: GameDraftState): void {
    const local = this.localDrafts.get(this.gameId);
    const serverVersion = state.draft?.version ?? 0;
    if (local && local.base_version === serverVersion) {
      // the same draft, further along on this device
      this.takeLocalDraft(local, serverVersion, state.scenario_version);
      return;
    }
    if (local) {
      this.draftNotice = {kind: "choice", local, server: state.draft, scenarioVersion: state.scenario_version};
      if (state.draft) {
        this.applyDraftPayload(state.draft.payload);
      }
      return;
    }
    if (state.draft) {
      this.applyDraftPayload(state.draft.payload);
      this.startAutosave(serverVersion, state.draft.base_scenario_version, this.buildScenario());
      this.draftNotice = {kind: "draft", updatedAt: state.draft.updated_at, stale: state.is_stale};
      return;
    }
    this.startAutosave(0, state.scenario_version, this.buildScenario());
  }

  chooseLocalDraft(): void {
    const notice = this.draftNotice;
    if (notice?.kind !== "choice") {
      return;
    }
    // written over whatever the server holds now: the author chose this one
    this.takeLocalDraft(notice.local, notice.server?.version ?? 0, notice.scenarioVersion);
  }

  chooseServerDraft(): void {
    const notice = this.draftNotice;
    if (notice?.kind !== "choice") {
      return;
    }
    this.localDrafts.remove(this.gameId);
    if (notice.server) {
      this.startAutosave(notice.server.version, notice.server.base_scenario_version, this.buildScenario());
      this.draftNotice = {
        kind: "draft",
        updatedAt: notice.server.updated_at,
        stale: notice.server.base_scenario_version !== notice.scenarioVersion,
      };
    } else {
      this.startAutosave(0, notice.scenarioVersion, this.buildScenario());
      this.draftNotice = null;
    }
  }

  discardDraft(): void {
    if (!confirm("Сбросить черновик и вернуться к сохранённому сценарию?")) {
      return;
    }
    this.draftAutosave?.pause();
    this.constructorService.discardDraft(this.gameId).subscribe({
      next: () => {
        this.localDrafts.remove(this.gameId);
        this.snackbar.success("Черновик сброшен");
        this.load();
      },
      error: () => this.draftAutosave?.resume(),
    });
  }

  /** Drop the editor's draft and take the one written elsewhere. */
  reloadDraft(): void {
    this.localDrafts.remove(this.gameId);
    this.load();
  }

  overwriteDraft(): void {
    this.draftAutosave?.overwrite();
  }

  private takeLocalDraft(local: LocalDraft, serverVersion: number, scenarioVersion: number): void {
    this.applyDraftPayload(local.payload);
    this.startAutosave(serverVersion, local.base_scenario_version, null);
    this.draftNotice = {
      kind: "local",
      savedAt: local.saved_at,
      stale: local.base_scenario_version !== scenarioVersion,
    };
    this.draftAutosave?.flush();
  }

  private startAutosave(version: number, baseScenarioVersion: number, synced: ScenarioPayload | null): void {
    this.draftAutosave?.dispose();
    const gameId = this.gameId;
    this.draftAutosave = new DraftAutosave({
      snapshot: () => this.buildScenario(),
      save: (payload, draftVersion, base) =>
        this.constructorService.saveDraft(gameId, payload, draftVersion, base),
      putLocal: draft => this.localDrafts.put(gameId, draft),
      removeLocal: () => this.localDrafts.remove(gameId),
      onError: error => this.errorHandler.handleError(error),
    }, {version, baseScenarioVersion, synced});
  }

  /** A draft is not validated anywhere, so anything in it may be missing. */
  private applyDraftPayload(payload: ScenarioPayload): void {
    if (typeof payload.name === "string") {
      this.name = payload.name;
    }
    const levels = Array.isArray(payload.levels) ? payload.levels : [];
    this.levels = levels.map(level => this.toEditorLevelFrom(
      typeof level?.id === "string" ? level.id : "",
      Array.isArray(level?.conditions) ? level.conditions : [],
      Array.isArray(level?.time_hints) ? level.time_hints : [],
    ));
    if (Array.isArray(payload.files)) {
      this.files = this.mergeFiles(this.files, payload.files);
    }
    // a draft from before the game keys were edited here has none to say
    if (payload.game_wide && Array.isArray(payload.game_wide.conditions)) {
      this.gameKeys = this.toGameKeys(payload.game_wide.conditions);
    }
    this.levelRenames = readLevelRenames(payload.__changes__, this.savedLevelIds);
    this.setValidationErrors([]);
    this.refreshDiff();
  }

  save() {
    const scenario = this.buildScenario();
    this.setValidationErrors(validateScenario(scenario));
    if (this.validationErrors.length > 0) {
      this.snackbar.error("Исправьте ошибки перед сохранением");
      // stay on this tab if there is something to fix here
      const here = this.validationErrors.find(e => e.section === this.activeTab);
      this.goToError(here ?? this.validationErrors[0]);
      return;
    }
    if (this.isDraftStale
      && !confirm("Сценарий изменили в другом месте (бот, импорт) после начала черновика. "
        + "Сохранить черновик поверх этих изменений?")) {
      return;
    }

    this.isSaving = true;
    this.serverErrors = [];
    // a draft write landing after the save would bring the draft back
    this.draftAutosave?.pause();
    const save = this.adminMode
      ? this.adminService.saveGameScenario(this.gameId, scenario, this.pendingAuthor?.id)
      : this.constructorService.saveScenario(this.gameId, scenario);
    save.subscribe({
      next: game => {
        this.applyGame(game);
        this.pendingAuthor = null;
        this.isSaving = false;
        this.snackbar.success("Сценарий сохранён");
        if (!this.adminMode) {
          // the server dropped the draft with the save; so goes this device's copy
          this.localDrafts.remove(this.gameId);
          this.loadDraft();
        }
      },
      error: error => {
        this.isSaving = false;
        this.draftAutosave?.resume();
        const backendError = readApiError(error);
        this.serverErrors = backendError ? readScenarioErrors(backendError) : [];
        if (this.serverErrors.length > 0) {
          // every broken rule is listed next to the save button
          this.snackbar.errorWithDoc(
            `Сервер не принял сценарий, ошибок: ${this.serverErrors.length}`,
            backendError?.docUrl,
          );
          return;
        }
        const reason = backendError?.text || backendError?.description || describeError(error);
        this.snackbar.errorWithDoc(
          `Не удалось сохранить сценарий: ${reason}`,
          backendError?.docUrl,
        );
      },
    });
  }

  /** True while leaving would lose what the editor shows. With a draft that is
   *  only what neither the server nor this device has kept yet. */
  private hasUnsavedScenarioChanges(): boolean {
    if (this.draftAutosave) {
      return this.isSaving || this.hasPendingYamlChanges || !this.draftAutosave.isSynced();
    }
    return this.isSaving
      || this.hasPendingYamlChanges
      || this.pendingAuthor !== null
      || JSON.stringify(this.buildScenario()) !== JSON.stringify(this.savedScenario);
  }

  /** Show or hide the text area, filling it the first time it opens. */
  toggleYamlEditor(): void {
    this.isYamlOpen = !this.isYamlOpen;
    if (this.isYamlOpen && this.yamlText.length === 0) {
      this.refreshYamlText();
    }
  }

  /** (Re)write the text area from the scenario being edited, dropping whatever
   *  was typed there — the button says as much. */
  refreshYamlText(): void {
    scenarioToYaml(this.buildScenario()).then(
      yaml => {
        this.yamlText = yaml;
        this.yamlError = null;
        this.hasPendingYamlChanges = false;
      },
      () => this.snackbar.error("Не удалось подготовить YAML"),
    );
  }

  /** Read the text area back into the editor. */
  applyYamlText(): void {
    if (!this.isEditable) {
      return;
    }
    this.importYaml(this.yamlText);
  }

  onYamlTextChange(): void {
    this.hasPendingYamlChanges = true;
  }

  /**
   * Write the scenario to a file — the text as it stands when the text area is
   * open (what you see is what you get), otherwise straight from the editor.
   */
  exportYaml(): void {
    const yaml = this.isYamlOpen && this.yamlText.trim().length > 0
      ? Promise.resolve(this.yamlText)
      : scenarioToYaml(this.buildScenario());
    yaml.then(
      text => this.download(
        new Blob([text], {type: "text/yaml;charset=utf-8"}),
        yamlFileName(this.name),
      ),
      () => this.snackbar.error("Не удалось подготовить YAML"),
    );
  }

  /**
   * Write the game to a zip package — the saved scenario with its media.
   *
   * The package comes from the server, so it holds the game as it is saved, not
   * as the editor has it now: unsaved edits belong in the YAML document.
   */
  exportZip(): void {
    this.isExportingZip = true;
    this.constructorService.exportZip(this.gameId).subscribe({
      next: blob => {
        this.isExportingZip = false;
        this.download(blob, zipFileName(this.savedName || this.name));
      },
      error: () => {
        this.isExportingZip = false;
      },
    });
  }

  onYamlSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) {
      return;
    }

    file.text().then(
      text => {
        // The file becomes the working copy, so a document the editor refuses
        // can be fixed where it is shown instead of outside and reloaded.
        this.yamlText = text;
        this.importYaml(text);
      },
      () => this.snackbar.error("Не удалось прочитать файл"),
    );
  }

  private importYaml(text: string): void {
    if (this.levels.length > 0
      && !confirm("Импорт заменит все уровни в редакторе. Продолжить?")) {
      return;
    }

    this.isImporting = true;
    parseScenarioYaml(text).then(
      scenario => {
        this.isImporting = false;
        this.yamlError = null;
        this.applyImportedScenario(scenario);
      },
      err => {
        this.isImporting = false;
        this.yamlError = err instanceof ScenarioYamlError
          ? `Ошибка в YAML: ${err.message}`
          : "Ошибка в YAML: не удалось разобрать документ";
        // Show the text with the error against it, so it can be fixed here.
        this.isYamlOpen = true;
      },
    );
  }

  private applyImportedScenario(scenario: ScenarioPayload): void {
    // Relink before the levels are mapped: the editor keeps the very hint
    // objects the document produced, so this rewrites what it will show.
    this.importedFiles = scenario.files;
    this.missingFiles = relinkFileGuids(scenarioHints(scenario), this.files, this.importedFiles);

    if (scenario.name) {
      this.name = scenario.name;
    }
    this.levels = scenario.levels.map(
      level => this.toEditorLevelFrom(level.id, level.conditions, level.time_hints),
    );
    // a document without game keys keeps the game's, as the server does
    if (scenario.game_wide) {
      this.gameKeys = this.toGameKeys(scenario.game_wide.conditions);
    }
    // a document replaces the form, and the renames made in it with it
    this.levelRenames = [];
    this.hasPendingYamlChanges = false;
    // The document may say things the engine will not take; show that now
    // rather than at the first attempt to save.
    this.setValidationErrors(validateScenario(this.buildScenario()));
    this.draftAutosave?.touch();
    this.refreshDiff();

    if (this.missingFiles.length > 0) {
      this.snackbar.info(
        `Сценарий импортирован, но не хватает файлов: ${this.missingFiles.length}. `
        + "Загрузите их — подсказки свяжутся с ними по имени.",
        "OK",
        8000,
      );
    } else {
      this.snackbar.success("Сценарий импортирован. Проверьте и сохраните.");
    }
  }

  /**
   * Point the imported hints at the files this game actually has, matching a
   * guid the game does not know by the name the document gave it. Run after an
   * import, after every upload, and on demand — a file renamed to match is
   * exactly the case the button is for.
   */
  relinkImportedFiles(): void {
    if (this.importedFiles.length === 0) {
      return;
    }
    this.missingFiles = relinkFileGuids(this.editorHints(), this.files, this.importedFiles);
  }

  /** The button next to the list of what is missing: relink and say what came
   *  of it. */
  onRelinkClick(): void {
    const before = this.missingFiles.length;
    this.relinkImportedFiles();
    const resolved = before - this.missingFiles.length;
    if (resolved > 0) {
      this.snackbar.success(`Подсказки связаны с файлами: ${resolved}`);
    } else {
      this.snackbar.info("Подходящих по имени файлов не нашлось");
    }
  }

  /** Every hint held by the editor: time hints first, then the effects'. */
  private editorHints(): HintPayload[] {
    const hints: HintPayload[] = [];
    for (const level of this.levels) {
      for (const timeHint of level.time_hints) {
        hints.push(...timeHint.hint);
      }
      hints.push(...level.autoFinishEffects.hints);
      for (const condition of [...level.keyConditions, ...level.timerConditions]) {
        hints.push(...condition.effects.hints);
      }
    }
    for (const gameKey of this.gameKeys) {
      hints.push(...gameKey.effects.hints);
    }
    return hints;
  }

  missingFileLabel(file: MissingScenarioFile): string {
    return file.name ?? `файл ${file.guid.slice(0, 8)}…`;
  }

  private download(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  onAuthorQueryChange(value: string) {
    this.authorQuery = value;
    if (this.authorSearchTimer) clearTimeout(this.authorSearchTimer);
    const query = value.trim();
    if (!query) {
      this.authorResults = [];
      return;
    }
    this.authorSearchTimer = setTimeout(() => this.searchAuthors(query), 350);
  }

  private searchAuthors(query: string) {
    this.isSearchingAuthors = true;
    this.adminService.listPlayers({username: query, active: true, archive: true}).subscribe({
      next: res => {
        this.isSearchingAuthors = false;
        this.authorResults = res.items;
      },
      error: () => {
        this.isSearchingAuthors = false;
        this.snackbar.error("Не удалось выполнить поиск игроков");
      },
    });
  }

  selectAuthor(player: AdminPlayerListItem) {
    this.pendingAuthor = player;
    this.authorResults = [];
    this.authorQuery = "";
  }

  clearPendingAuthor() {
    this.pendingAuthor = null;
  }

  playerLabel(player: {username?: string | null; name_mention: string}): string {
    return player.username ? `@${player.username}` : player.name_mention;
  }

  saveStartAt() {
    if (!this.startAtLocal) {
      this.snackbar.error("Выберите дату и время старта");
      return;
    }
    const iso = new Date(this.startAtLocal).toISOString();
    this.constructorService.setStartAt(this.gameId, iso).subscribe({
      next: () => {
        this.snackbar.success("Время старта сохранено");
        this.load();
      },
    });
  }

  clearStartAt() {
    this.constructorService.setStartAt(this.gameId, null).subscribe({
      next: () => {
        this.startAtLocal = this.defaultStartAtLocal();
        this.snackbar.success("Планируемый старт отменён");
        this.load();
      },
    });
  }

  changeStatus(status: string) {
    this.constructorService.setStatus(this.gameId, status).subscribe({
      next: () => {
        this.snackbar.success("Статус изменён");
        this.load();
      },
    });
  }

  /** Download the keys of the game as a pdf ready to print on A4. */
  downloadKeysToPrint(): void {
    if (this.isDownloadingKeys) {
      return;
    }
    this.isDownloadingKeys = true;
    this.constructorService.keysToPrint(this.gameId).subscribe({
      next: blob => {
        this.isDownloadingKeys = false;
        this.download(blob, `${this.name || "game"}-keys.pdf`);
      },
      error: () => {
        this.isDownloadingKeys = false;
        this.snackbar.error("Не удалось скачать ключи для печати", "Закрыть", 3000);
      },
    });
  }

  private toLocalInput(iso: string): string {
    const d = new Date(iso);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  /** Default value for the planned-start picker: today at 23:00. */
  private defaultStartAtLocal(): string {
    const d = new Date();
    d.setHours(23, 0, 0, 0);
    return this.toLocalInput(d.toISOString());
  }
}

function formatDraftTime(iso: string | null | undefined): string {
  if (!iso) {
    return "";
  }
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) {
    return "";
  }
  const time = at.toLocaleTimeString("ru-RU", {hour: "2-digit", minute: "2-digit"});
  if (at.toDateString() === new Date().toDateString()) {
    return time;
  }
  return `${at.toLocaleDateString("ru-RU", {day: "numeric", month: "short"})} ${time}`;
}
