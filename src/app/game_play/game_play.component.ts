import {Component, OnDestroy, OnInit} from '@angular/core';
import {RouterLink} from "@angular/router";
import {
  Branch,
  GamePlayService,
  CurrentHints,
  TypedKeyResult,
  TypedKeyLog,
  GameEvent,
  CurrentWaivers,
  WaiversTeam,
  WaiverEntry,
  PassedLevel,
  Played,
  OrganizerDto,
  WaiverInput
} from "./game_play.service";
import {HttpAdapter} from "../http/http.adapter";
import {HintPartComponent} from "../hint.part/hint.part.component";
import {Effect, EffectLike, Effects, FullGame, GameRelease, GameStat, HintPart, KeyType, Keys} from "../domain/game.models";
import {FormsModule} from "@angular/forms";
import {KeyHighlightDirective} from "../ui/key-highlight.directive";
import {finalize, Subscription} from "rxjs";
import {ActiveGame} from "../games/games.service";
import {GameLogPartComponent} from "../game_log.part/game_log.part.component";
import {EffectsPartComponent} from "../effects.part/effects.part.component";
import {UserService} from "../auth/user.service";
import {GameScenarioPartComponent} from "../game_scenario.part/game_scenario.part.component";
import {GameScenarioCompactPartComponent} from "../game_scenario_compact.part/game_scenario_compact.part.component";
import {ScenarioGraphPartComponent} from "../scenario_graph.part/scenario_graph.part.component";
import {GraphLevel, routingGraphFromGame} from "../scenario_graph.part/scenario_graph.model";
import {scrollToLevel} from "../scenario_graph.part/scenario_graph.nav";
import {PushPromptComponent} from "../push/push-prompt.component";
import {PushPromptService} from "../push/push-prompt.service";
import {MatIcon} from "@angular/material/icon";
import {AppIcon, IconTag} from "../ui/icons";
import {SnackbarService} from "../snackbar/snackbar.service";
import {DebugLogService} from "../debug/debug-log.service";
import {TeamMember} from "../team/team.models";
import {readApiError} from "../http/api-error";

/** What put a line into the level feed. */
export type LevelFeedSource = 'hint' | 'timer' | 'key' | 'effect';

/** One line of an open level's feed: everything that brought the team hints. */
export interface LevelFeedItem {
  id: string;
  source: LevelFeedSource;
  /** When it landed, in epoch ms — what the feed is ordered by. */
  sortMs: number;
  label: string;
  tags: IconTag[];
  hints: HintPart[];
  /** The level's last scheduled hint: nothing more is coming on this level. */
  isLastHint: boolean;
}

@Component({
  selector: 'app-game-play',
  standalone: true,
  imports: [
    HintPartComponent,
    FormsModule,
    KeyHighlightDirective,
    GameLogPartComponent,
    EffectsPartComponent,
    GameScenarioPartComponent,
    GameScenarioCompactPartComponent,
    ScenarioGraphPartComponent,
    PushPromptComponent,
    MatIcon,
    RouterLink,
  ],
  templateUrl: './game_play.component.html',
  styleUrl: './game_play.component.scss'
})
export class GamePlayComponent implements OnInit, OnDestroy {
  protected readonly AppIcon = AppIcon;
  activeGame: ActiveGame | undefined;
  /** Release of the active game, when its author wrote one. */
  release: GameRelease | undefined;
  countdownToStart: string | undefined;
  keyText: string = "";
  keyResult: string | undefined;
  keyResultData: TypedKeyResult | undefined;
  keySubmitError: string | undefined;
  isSubmitting = false;
  authorScenario: FullGame | undefined;
  isAuthorScenarioLoading = false;
  scenarioTab: 'compact' | 'full' | 'graph' = 'compact';
  private loadedScenarioGameId: number | undefined;
  private myRoleListenerUnsubscribe: (() => void) | undefined;
  isWaiverModalOpen = false;
  isPublishingWaivers = false;
  waiverSelection: Record<number, boolean> = {};
  private activeGameSubscription: Subscription | undefined;
  private countdownInterval: ReturnType<typeof setInterval> | undefined;
  private keyResultTimer: ReturnType<typeof setTimeout> | undefined;
  private autoRefreshTicker: ReturnType<typeof setInterval> | undefined;
  private lastAutoRefreshMark: string | undefined;
  private waiversStartReloadedGameId: number | undefined;
  private visibilityChangeHandler: (() => void) | undefined;
  private pageShowHandler: (() => void) | undefined;
  private windowFocusHandler: (() => void) | undefined;
  private openedTypedKeyEffects = new Set<string>();
  private openedEventEffects = new Set<number>();
  private closedRecentTimerEvents = new Set<number>();
  /** Every load brings new branches, so a feed never outlives its answer. */
  private feedCache = new WeakMap<Branch, LevelFeedItem[]>();

  constructor(
    private gameService: GamePlayService,
    private http: HttpAdapter,
    private userService: UserService,
    private snackbar: SnackbarService,
    private debugLog: DebugLogService,
    private pushPrompts: PushPromptService,
    ) {
  }

  ngOnInit(): void {
    this.activeGameSubscription = this.gameService.getActiveGame(true).subscribe(game => {
      this.activeGame = game;
      this.startCountdownTicker();
      this.loadAuthorScenario(game);
      this.loadRelease(game);
    });
    this.myRoleListenerUnsubscribe = this.gameService.onMyRoleResolved(() => {
      this.loadAuthorScenario(this.activeGame);
    });
    this.gameService.loadHints();
    this.startAutoRefreshTicker();
    this.startVisibilityWatcher();
  }

  ngOnDestroy(): void {
    this.clearResultTimer();
    this.myRoleListenerUnsubscribe?.();
    this.activeGameSubscription?.unsubscribe();
    this.clearCountdownTicker();
    this.clearAutoRefreshTicker();
    this.stopVisibilityWatcher();
  }

  /**
   * What a "don't ask again" for the notifications prompt is remembered
   * against: the running game. Undefined until it is known — there is nothing
   * to promise notifications about yet.
   */
  pushPromptScope(): string | undefined {
    const gameId = this.activeGame?.id;
    return gameId === undefined ? undefined : this.pushPrompts.gameScope(gameId);
  }

  getCurrentHints(): CurrentHints | undefined {
    return this.gameService.getCurrentHints()
  }

  getBranches(): Branch[] {
    return this.getCurrentHints()?.branches ?? [];
  }

  isLoading(): boolean {
    return this.gameService.hintsLoading();
  }

  isAuthRequired(): boolean {
    return this.gameService.isAuthRequired();
  }

  hasHints(): boolean {
    return this.getCurrentHints() !== undefined;
  }

  isTeamFinished(): boolean {
    return this.getCurrentHints()?.is_finished === true;
  }

  hasWaivers(): boolean {
    return this.getCurrentWaivers() !== undefined;
  }

  hasMyRole(): boolean {
    return !!this.gameService.getMyRole();
  }

  hasOrgRole(): boolean {
    return !!this.gameService.getMyRole()?.org;
  }

  hasTeamRole(): boolean {
    return !!this.gameService.getMyRole()?.team;
  }

  getMyTeamName(): string | undefined {
    return this.gameService.getMyRole()?.team?.name ?? undefined;
  }

  getMyOrg(): OrganizerDto | undefined {
    return this.gameService.getMyRole()?.org ?? undefined;
  }

  getMyRoleVoteText(): string {
    const vote = this.gameService.getMyRole()?.waiver_vote;
    switch (vote) {
      case Played.yes:
        return "Играю";
      case Played.no:
        return "Я отказался";
      case Played.think:
        return "Я ещё не решил";
      case Played.revoked:
        return "Не допущен капитаном";
      case Played.not_allowed:
        return "Не допущен организаторами";
      default:
        return "Нет вейвера (не играю)";
    }
  }

  getActiveGameName(): string {
    return this.activeGame?.name ?? "Текущая игра";
  }

  /** Whether the game has a release worth linking to from the waivers. */
  hasRelease(): boolean {
    return this.release !== undefined;
  }

  /** A release is optional — without one the waivers show no link. */
  private loadRelease(game: ActiveGame | undefined) {
    if (!game) {
      this.release = undefined;
      return;
    }

    this.gameService.getRelease(game.id).subscribe({
      next: release => this.release = release,
      error: () => this.release = undefined,
    });
  }

  isCurrentUserGameAuthor(): boolean {
    const myId = this.userService.getMe()?.id;
    const authorId = this.activeGame?.author?.id;
    return myId !== undefined && authorId !== undefined && myId === authorId;
  }

  canViewScenario(): boolean {
    if (this.isCurrentUserGameAuthor()) {
      return true;
    }

    const org = this.gameService.getMyRole()?.org;
    return !!org && !org.deleted && org.view_scenario;
  }

  shouldShowAuthorScenario(): boolean {
    return this.canViewScenario() && !!this.authorScenario;
  }

  private graphCacheGame: FullGame | undefined;
  private graphCacheLevels: GraphLevel[] = [];

  getScenarioGraphLevels(): GraphLevel[] {
    const game = this.authorScenario;
    if (!game) {
      return [];
    }
    if (this.graphCacheGame !== game) {
      this.graphCacheGame = game;
      this.graphCacheLevels = routingGraphFromGame(game);
    }
    return this.graphCacheLevels;
  }

  onGraphLevelSelected(id: string): void {
    scrollToLevel(id);
  }

  setScenarioTab(tab: 'compact' | 'full' | 'graph'): void {
    this.scenarioTab = tab;
  }

  getCountdownToStart(): string | undefined {
    return this.countdownToStart;
  }

  getCurrentWaivers(): CurrentWaivers | undefined {
    return this.gameService.getCurrentWaivers();
  }

  getTeamWaivers(teamId: number): WaiverEntry[] {
    const waiversMap = this.getCurrentWaivers()?.waivers;
    if (!waiversMap) {
      return [];
    }

    return waiversMap[String(teamId)] ?? [];
  }

  hasTeamWaivers(team: WaiversTeam): boolean {
    return this.getTeamWaivers(team.id).length > 0;
  }

  getTeamWaiversCount(team: WaiversTeam): number {
    return this.getTeamWaivers(team.id).length;
  }

  isCurrentUserWaiver(entry: WaiverEntry): boolean {
    const myId = this.userService.getMe()?.id;
    return myId !== undefined && entry.player.id === myId;
  }

  isGettingWaivers(): boolean {
    return this.activeGame?.status === "getting_waivers";
  }

  getMyTeamMembers(): TeamMember[] {
    return this.gameService.getMyTeamMembers() ?? [];
  }

  getMemberDisplayName(member: TeamMember): string {
    return member.username ?? `#${member.id}`;
  }

  canManageWaivers(): boolean {
    const role = this.gameService.getMyRole();
    if (!role?.team) {
      return false;
    }

    const myId = this.userService.getMe()?.id;
    if (myId !== undefined && role.team.captain?.id === myId) {
      return true;
    }

    const member = this.getMyTeamMembers().find(m => m.id === myId);
    return !!member?.permissions.can_manage_waivers;
  }

  openWaiverModal(): void {
    const currentWaiverIds = this.getMyTeamCurrentWaiverIds();
    const selection: Record<number, boolean> = {};
    for (const member of this.getMyTeamMembers()) {
      selection[member.id] = currentWaiverIds.has(member.id);
    }
    this.waiverSelection = selection;
    this.isWaiverModalOpen = true;
  }

  closeWaiverModal(): void {
    if (this.isPublishingWaivers) {
      return;
    }
    this.isWaiverModalOpen = false;
  }

  isWaiverPlayerSelected(member: TeamMember): boolean {
    return !!this.waiverSelection[member.id];
  }

  toggleWaiverPlayer(member: TeamMember, selected: boolean): void {
    this.waiverSelection = {...this.waiverSelection, [member.id]: selected};
  }

  getSelectedWaiverCount(): number {
    return this.getMyTeamMembers().filter(m => this.waiverSelection[m.id]).length;
  }

  publishWaivers(): void {
    if (this.isPublishingWaivers) {
      return;
    }

    const waivers: WaiverInput[] = this.getMyTeamMembers()
      .filter(member => this.waiverSelection[member.id])
      .map(member => ({player_id: member.id, played: Played.yes}));

    this.isPublishingWaivers = true;
    this.gameService.replaceMyTeamWaivers(waivers)
      .pipe(finalize(() => {
        this.isPublishingWaivers = false;
      }))
      .subscribe({
        next: () => {
          this.snackbar.success("Вейверы команды опубликованы");
          this.isWaiverModalOpen = false;
          this.gameService.loadHints();
        },
        error: error => {
          this.debugLog.error("publish team waivers", error);
          const backendError = readApiError(error);
          this.snackbar.errorWithDoc(
            backendError?.description || "Не удалось опубликовать вейверы",
            backendError?.docUrl,
          );
        }
      });
  }

  private getMyTeamCurrentWaiverIds(): Set<number> {
    const teamId = this.gameService.getMyRole()?.team?.id;
    const waiversMap = this.getCurrentWaivers()?.waivers;
    if (teamId === undefined || !waiversMap) {
      return new Set<number>();
    }

    const entries = waiversMap[String(teamId)] ?? [];
    return new Set<number>(entries.map(entry => entry.player.id));
  }

  canOpenSpyTab(): boolean {
    const org = this.gameService.getMyRole()?.org;
    return !!org && !org.deleted && (org.can_spy || org.can_see_log_keys);
  }

  loadSpyData(forceRefresh: boolean = false) {
    if (!this.activeGame?.id || !this.canOpenSpyTab()) {
      return;
    }

    this.gameService.loadSpyData(this.activeGame.id, forceRefresh);
  }

  isSpyDataLoading(): boolean {
    return this.gameService.isSpyDataLoading();
  }

  isSpyKeysDataLoading(): boolean {
    return this.gameService.isSpyKeysDataLoading();
  }

  isSpyStatDataLoading(): boolean {
    return this.gameService.isSpyStatDataLoading();
  }

  canSeeSpyKeys(): boolean {
    const org = this.gameService.getMyRole()?.org;
    return !!org && !org.deleted && org.can_see_log_keys;
  }

  canSeeSpyStat(): boolean {
    const org = this.gameService.getMyRole()?.org;
    return !!org && !org.deleted && org.can_spy;
  }

  getSpyKeys(): Keys | undefined {
    return this.gameService.getSpyKeys();
  }

  getSpyStat(): GameStat | undefined {
    return this.gameService.getSpyStat();
  }

  getFileUrl(hint: HintPart) {
    if (hint.file_guid === undefined) {
      return undefined;
    }
    return this.http.getFileUrl(this.getCurrentHints()!.game_id, hint.file_guid)
  }

  getThumbUrl(hint: HintPart) {
    if (!hint.thumb_guid) {
      return undefined;
    }
    return this.http.getFileUrl(this.getCurrentHints()!.game_id, hint.thumb_guid)
  }

  toLocal(dt: string): string {
    return new Date(Date.parse(dt)).toLocaleTimeString();
  }

  getLevelElapsed(startedAt: string | undefined): string {
    if (!startedAt) {
      return "—";
    }

    const startedAtMs = Date.parse(startedAt);
    if (Number.isNaN(startedAtMs)) {
      return "—";
    }

    const totalSeconds = Math.max(Math.floor((Date.now() - startedAtMs) / 1000), 0);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    if (hours > 0) {
      return `${hours}ч ${minutes}м ${seconds}с`;
    }

    return `${minutes}м ${seconds}с`;
  }

  onKeyTextChange(text: string) {
    this.keyText = text.toUpperCase();
  }

  submitKey() {
    if (!this.hasHints() || this.isTeamFinished() || this.isSubmitting) {
      return;
    }

    const key = this.keyText.trim();
    if (!key) {
      return;
    }

    this.isSubmitting = true;
    this.keySubmitError = undefined;

    this.gameService.submitKey(key)
      .pipe(finalize(() => {
        this.isSubmitting = false;
      }))
      .subscribe({
        next: result => {
          this.keyResult = this.mapResult(result);
          this.keyResultData = result;
          this.startResultTimer();
          this.keyText = "";
        },
        error: error => {
          this.debugLog.error("submit key", error);
          this.keySubmitError = "Не удалось отправить ключ";
        }
      });
  }

  isLevelCompleted(result: TypedKeyResult): boolean {
    return Effects.normalize(result.effects).some(effect => effect.level_up);
  }

  getEffectTags(effect: EffectLike): IconTag[] {
    const tags: IconTag[] = [];

    const bonusMinutes = typeof effect.bonus_minutes === 'number' ? effect.bonus_minutes : 0;
    if (bonusMinutes > 0) {
      tags.push({prefix: "+", icon: AppIcon.bonus, text: `бонус ${bonusMinutes} мин.`});
    } else if (bonusMinutes < 0) {
      tags.push({prefix: "-", icon: AppIcon.penalty, text: `штраф ${-bonusMinutes} мин.`});
    }
    if (effect.level_up) {
      if (typeof effect.next_level === 'number') {
        tags.push({icon: AppIcon.jump, text: `переход на уровень ${effect.next_level + 1}`});
      } else {
        tags.push({icon: AppIcon.levelUp, text: `переход на следующий уровень`});
      }
    }

    const hintsCount = Effects.hints(effect).length;
    if (hintsCount > 0) {
      tags.push({icon: AppIcon.bonusHint, text: `бонусные подсказки: ${hintsCount}`});
    }

    return tags;
  }

  getTypedKeyEffects(typedKey: TypedKeyLog): IconTag[] {
    return this.getEffectsTags(typedKey?.effects);
  }

  isTypedKeyTappable(typedKey: TypedKeyLog): boolean {
    return Effects.normalize(typedKey.effects).some(effect => Effects.hasVisiblePayload(effect));
  }

  isTypedKeyEffectsOpened(typedKey: TypedKeyLog): boolean {
    return this.openedTypedKeyEffects.has(this.getTypedKeyId(typedKey));
  }

  toggleTypedKeyEffects(typedKey: TypedKeyLog): void {
    if (!this.isTypedKeyTappable(typedKey)) {
      return;
    }

    const id = this.getTypedKeyId(typedKey);
    if (this.openedTypedKeyEffects.has(id)) {
      this.openedTypedKeyEffects.delete(id);
      return;
    }

    this.openedTypedKeyEffects.add(id);
  }

  hasEventVisibleEffects(event: GameEvent): boolean {
    return Effects.normalize(event.effects).some(effect => Effects.hasVisiblePayload(effect));
  }

  getEventEffects(event: GameEvent): IconTag[] {
    return this.getEffectsTags(event.effects);
  }

  getEventHints(event: GameEvent): HintPart[] {
    return this.getEffectsHints(event.effects);
  }

  isEventEffectsOpened(event: GameEvent): boolean {
    return this.openedEventEffects.has(event.id);
  }

  toggleEventEffects(event: GameEvent): void {
    if (!this.hasEventVisibleEffects(event)) {
      return;
    }

    if (this.openedEventEffects.has(event.id)) {
      this.openedEventEffects.delete(event.id);
      return;
    }

    this.openedEventEffects.add(event.id);
  }



  /** The events of every level the team has open. */
  getCurrentLevelEvents(): GameEvent[] {
    return (this.getCurrentHints()?.events ?? []).filter(event => this.isOnOpenLevel(event));
  }

  private isOnOpenLevel(event: GameEvent): boolean {
    return this.getBranches().some(branch => branch.level_time_id === event.level_time_id);
  }

  /**
   * The timer that fired in the last three minutes, unless the team closed it.
   * The alert says a timer went off and what it cost or paid — its hints are
   * in the feed, so it never repeats them.
   */
  getRecentTimerEvent(): GameEvent | undefined {
    return this.getCurrentLevelEvents()
      .filter(event => event.is_timer && !this.closedRecentTimerEvents.has(event.id) && this.isEventLessThanThreeMinutesOld(event))
      .sort((left, right) => Date.parse(right.at) - Date.parse(left.at))[0];
  }

  closeRecentTimerEvent(event: GameEvent): void {
    this.closedRecentTimerEvents.add(event.id);
  }

  private isEventLessThanThreeMinutesOld(event: GameEvent): boolean {
    const eventAtMs = Date.parse(event.at);
    if (Number.isNaN(eventAtMs)) {
      return false;
    }

    const eventAgeMs = Date.now() - eventAtMs;
    return eventAgeMs >= 0 && eventAgeMs < 3 * 60_000;
  }

  /**
   * The events of this level that brought hints: they belong in the feed, next
   * to the scheduled hints, whatever fired them.
   */
  private getHintEvents(branch: Branch): GameEvent[] {
    return this.getCurrentLevelEvents()
      .filter(event => event.level_time_id === branch.level_time_id && this.hasEventHints(event));
  }

  /**
   * An open level as a single chronological feed: the hints the scenario
   * opened on a schedule, and every event that brought more of them — a timer,
   * a key with effects, or an effect the backend left unlinked. A hint belongs
   * where it arrived, next to the ones the team was already reading, instead of
   * behind a spoiler of its own.
   */
  getLevelFeed(branch: Branch): LevelFeedItem[] {
    let feed = this.feedCache.get(branch);
    if (feed === undefined) {
      feed = this.buildLevelFeed(branch);
      this.feedCache.set(branch, feed);
    }

    return feed;
  }

  private buildLevelFeed(branch: Branch): LevelFeedItem[] {
    const startedAtMs = Date.parse(branch.started_at);

    const timeHints = branch.hints ?? [];
    const items: LevelFeedItem[] = timeHints.map((timeHint, index) => {
      // hints come out in order, so only the last one shown can be the level's last
      const isLastHint = branch.is_last_hint_shown && index === timeHints.length - 1;
      return {
        id: `hint:${timeHint.time}`,
        source: 'hint' as const,
        sortMs: Number.isNaN(startedAtMs) ? 0 : startedAtMs + timeHint.time * 60_000,
        label: this.hintLabel(timeHint.time, isLastHint),
        tags: [],
        hints: timeHint.hint ?? [],
        isLastHint,
      };
    });

    for (const event of this.getHintEvents(branch)) {
      const eventAtMs = Date.parse(event.at);
      items.push({
        id: `event:${event.id}`,
        source: this.getEventSource(event),
        // a broken timestamp sinks to the end instead of jumping to the top
        sortMs: Number.isNaN(eventAtMs) ? Number.MAX_SAFE_INTEGER : eventAtMs,
        label: this.getEventLabel(event, startedAtMs),
        tags: this.getEventEffects(event),
        hints: this.getEventHints(event),
        isLastHint: false,
      });
    }

    // On a tie the scheduled hint goes first: the event landed on a level that already had it.
    return items.sort((left, right) =>
      left.sortMs - right.sortMs || this.feedSourceOrder(left) - this.feedSourceOrder(right));
  }

  /**
   * Caption of a scheduled hint. The level's last one says so — the same thing
   * the bot writes above it, so a team knows nothing more is coming.
   */
  hintLabel(time: number, isLastHint: boolean): string {
    return isLastHint
      ? `Последняя подсказка уровня ${time} мин.`
      : `Подсказка ${time} мин.`;
  }

  /** Whether the hint at `index` of a passed level was the last one that level had. */
  isLastPassedHint(level: PassedLevel, index: number): boolean {
    return level.is_last_hint_shown && index === level.hints.length - 1;
  }

  private hasEventHints(event: GameEvent): boolean {
    return this.getEventHints(event).length > 0;
  }

  /**
   * An event with no timer of its own is a key's, unless it has no key either:
   * a timer that fired several effects at once only gets its last event linked,
   * and the rest arrive with neither.
   */
  private getEventSource(event: GameEvent): LevelFeedSource {
    if (event.is_timer) {
      return 'timer';
    }

    return event.key ? 'key' : 'effect';
  }

  private getEventLabel(event: GameEvent, startedAtMs: number): string {
    const minutes = this.getEventElapsedMinutes(event, startedAtMs);
    const at = minutes === undefined ? "" : ` ${minutes} мин. (${this.toLocal(event.at)})`;

    switch (this.getEventSource(event)) {
      case 'timer':
        return `Таймер${at}`;
      case 'key':
        return `Ключ «${event.key}»${at}`;
      default:
        return `Эффект${at}`;
    }
  }

  /** Minutes from the level start to the event, undefined when either time is broken. */
  private getEventElapsedMinutes(event: GameEvent, startedAtMs: number): number | undefined {
    const eventAtMs = Date.parse(event.at);
    if (Number.isNaN(eventAtMs) || Number.isNaN(startedAtMs)) {
      return undefined;
    }

    return Math.max(Math.floor((eventAtMs - startedAtMs) / 60_000), 0);
  }

  private feedSourceOrder(item: LevelFeedItem): number {
    return item.source === 'hint' ? 0 : 1;
  }

  getPreviousLevelEvents(): GameEvent[] {
    return (this.getCurrentHints()?.events ?? []).filter(event => !this.isOnOpenLevel(event));
  }

  hasAnyEvents(): boolean {
    return this.getCurrentLevelEvents().length > 0 || this.getPreviousLevelEvents().length > 0;
  }

  hasAnyTypedKeys(): boolean {
    const typedKeys = this.getCurrentHints()?.typed_keys;
    return Array.isArray(typedKeys) && typedKeys.length > 0;
  }

  /**
   * The passed levels are fetched on the first open of the spoiler — they are
   * far heavier than the current level and most players never look at them.
   */
  onPassedLevelsToggle(event: Event): void {
    if (!(event.target as HTMLDetailsElement).open) {
      return;
    }

    this.gameService.loadPassedLevels();
  }

  getPassedLevels(): PassedLevel[] {
    return this.gameService.getPassedLevels()?.levels ?? [];
  }

  isPassedLevelsLoading(): boolean {
    return this.gameService.isPassedLevelsDataLoading();
  }

  isPassedLevelsFailed(): boolean {
    return this.gameService.isPassedLevelsFailed();
  }

  /** True once the answer came back and there was nothing to show. */
  hasNoPassedLevels(): boolean {
    return !this.isPassedLevelsLoading()
      && !this.isPassedLevelsFailed()
      && this.gameService.getPassedLevels() !== undefined
      && this.getPassedLevels().length === 0;
  }

  /** How long the team stayed on a level it has already left. */
  getPassedLevelDuration(level: PassedLevel): string {
    const startedAtMs = Date.parse(level.started_at);
    const finishedAtMs = Date.parse(level.finished_at);
    if (Number.isNaN(startedAtMs) || Number.isNaN(finishedAtMs)) {
      return "—";
    }

    const totalSeconds = Math.max(Math.floor((finishedAtMs - startedAtMs) / 1000), 0);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    if (hours > 0) {
      return `${hours}ч ${minutes}м ${seconds}с`;
    }

    return `${minutes}м ${seconds}с`;
  }

  typedKeyStatusClass(typedKey: TypedKeyLog): string {
    const isWrong = this.isWrongTypedKey(typedKey);
    if (isWrong && typedKey?.is_duplicate) {
      return 'typed-key-bad-duplicate';
    }
    if (isWrong) {
      return 'typed-key-wrong';
    }
    if (typedKey?.is_duplicate) {
      return 'typed-key-duplicate';
    }
    return 'typed-key-ok';
  }

  typedKeyIcons(typedKey: TypedKeyLog): AppIcon[] {
    if (this.isTypedKeyTappable(typedKey)) {
      return [AppIcon.effects];
    }

    const isWrong = this.isWrongTypedKey(typedKey);
    if (isWrong && typedKey?.is_duplicate) {
      return [AppIcon.duplicate, AppIcon.cancel];
    }
    if (isWrong) {
      return [AppIcon.cancel];
    }
    if (typedKey?.is_duplicate) {
      return [AppIcon.duplicate];
    }
    return [AppIcon.levelUp];
  }

  private getEffectsTags(effects: EffectLike[] | EffectLike | undefined): IconTag[] {
    const seen = new Set<string>();
    return Effects.normalize(effects)
      .flatMap((effect: EffectLike) => this.getEffectTags(effect))
      .filter(tag => {
        const id = `${tag.prefix ?? ""}|${tag.icon}|${tag.text}`;
        if (seen.has(id)) {
          return false;
        }
        seen.add(id);
        return true;
      });
  }

  private getEffectsHints(effects: EffectLike[] | EffectLike | undefined): HintPart[] {
    return Effects.normalize(effects)
      .flatMap((effect: EffectLike) => Effects.hints(effect));
  }


  private mapResult(result: TypedKeyResult): string {
    if (result.is_duplicate && result.wrong) {
      return "дубликат + ошибка";
    }
    if (result.is_duplicate) {
      return "дубликат";
    }
    if (result.wrong) {
      return "ошибка";
    }
    return "корректный";
  }

  private isWrongTypedKey(typedKey: TypedKeyLog): boolean {
    return typedKey?.type_ === KeyType.wrong;
  }

  private getTypedKeyId(typedKey: TypedKeyLog): string {
    return `${typedKey?.at ?? ''}:${typedKey?.text ?? ''}`;
  }

  private startResultTimer() {
    this.clearResultTimer();
    this.keyResultTimer = setTimeout(() => {
      this.closeResultKeyPanel()
    }, 60_000);
  }

  private clearResultTimer() {
    if (this.keyResultTimer) {
      clearTimeout(this.keyResultTimer);
      this.keyResultTimer = undefined;
    }
  }


  public closeResultKeyPanel() {
    this.clearResultTimer();
    this.keyResult = undefined;
    this.keyResultData = undefined;
    this.keySubmitError = undefined;
  }


  private startAutoRefreshTicker() {
    this.clearAutoRefreshTicker();
    this.autoRefreshTicker = setInterval(() => {
      this.tryAutoRefreshCurrentGame();
    }, 1000);
  }

  private clearAutoRefreshTicker() {
    if (this.autoRefreshTicker) {
      clearInterval(this.autoRefreshTicker);
      this.autoRefreshTicker = undefined;
    }

    this.lastAutoRefreshMark = undefined;
  }

  private tryAutoRefreshCurrentGame() {
    if (this.activeGame?.status !== "started") {
      this.lastAutoRefreshMark = undefined;
      return;
    }

    const hints = this.getCurrentHints();
    const refreshMark = hints && this.autoRefreshMark(hints);
    if (refreshMark === undefined) {
      this.lastAutoRefreshMark = undefined;
      return;
    }

    if (this.lastAutoRefreshMark === refreshMark) {
      return;
    }

    this.lastAutoRefreshMark = refreshMark;
    this.gameService.loadHints();

    if (this.activeGame?.id && this.canOpenSpyTab()) {
      this.gameService.loadSpyData(this.activeGame.id, true);
    }
  }

  /**
   * Changes a second after each full minute of any open level — when its next
   * hint can be out. Undefined while every level is in its first minute.
   */
  private autoRefreshMark(hints: CurrentHints): string | undefined {
    if (hints.is_finished) {
      // no level to count from, but the page still has to notice the game's end
      return `finished:${Math.floor(Date.now() / 60_000)}`;
    }

    const minutes = hints.branches
      .map(branch => Math.floor((Date.now() - Date.parse(branch.started_at) - 1000) / 60_000))
      .map(minute => minute >= 1 ? minute : 0);
    return minutes.some(minute => minute > 0) ? minutes.join(",") : undefined;
  }

  private startCountdownTicker() {
    this.clearCountdownTicker();
    this.countdownToStart = this.buildCountdown();
    this.reloadAfterWaiversStartReached();

    if (!this.activeGame?.start_at || this.isStartTimeReached()) {
      return;
    }

    this.countdownInterval = setInterval(() => {
      this.countdownToStart = this.buildCountdown();
      this.reloadAfterWaiversStartReached();
      if (!this.countdownToStart) {
        this.clearCountdownTicker();
      }
    }, 1000);
  }

  private reloadAfterWaiversStartReached() {
    if (
      this.activeGame?.status !== "getting_waivers"
      || !this.activeGame.id
      || this.waiversStartReloadedGameId === this.activeGame.id
      || !this.activeGame.start_at
      || Date.parse(this.activeGame.start_at) > Date.now()
    ) {
      return;
    }

    this.waiversStartReloadedGameId = this.activeGame.id;
    this.gameService.loadHints();
  }

  private clearCountdownTicker() {
    if (this.countdownInterval) {
      clearInterval(this.countdownInterval);
      this.countdownInterval = undefined;
    }
  }

  private isStartTimeReached(): boolean {
    if (!this.activeGame?.start_at) {
      return true;
    }

    return Date.parse(this.activeGame.start_at) <= Date.now();
  }

  private buildCountdown(): string | undefined {
    if (!this.activeGame?.start_at) {
      return undefined;
    }

    const startAtMs = Date.parse(this.activeGame.start_at);
    const totalSeconds = Math.floor(Math.max(startAtMs - Date.now(), 0) / 1000);

    if (totalSeconds <= 0) {
      return undefined;
    }

    const days = Math.floor(totalSeconds / 86400);
    const hours = Math.floor((totalSeconds % 86400) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    if (days > 0) {
      return `${days} дн. ${hours} ч.`;
    }

    if (hours > 0) {
      return `${hours} ч. ${minutes} мин.`;
    }

    return `${minutes} мин. ${seconds} сек.`;
  }

  private loadAuthorScenario(game: ActiveGame | undefined) {
    if (!game || !this.canViewScenario()) {
      this.authorScenario = undefined;
      this.isAuthorScenarioLoading = false;
      this.loadedScenarioGameId = undefined;
      return;
    }

    if (this.isAuthorScenarioLoading || this.loadedScenarioGameId === game.id) {
      return;
    }

    this.loadedScenarioGameId = game.id;
    this.isAuthorScenarioLoading = true;
    this.http.get<FullGame>(`/games/${game.id}`)
      .pipe(finalize(() => {
        this.isAuthorScenarioLoading = false;
      }))
      .subscribe({
        next: fullGame => {
          this.authorScenario = fullGame;
        },
        error: error => {
          this.debugLog.error("load author scenario", error);
          this.authorScenario = undefined;
          this.loadedScenarioGameId = undefined;
        }
      });
  }

  private startVisibilityWatcher() {
    this.stopVisibilityWatcher();

    const refresh = (source: string) => {
      this.logDebugInfo(`resume-refresh source=${source} visibility=${document.visibilityState} activeGame=${this.activeGame?.id ?? 'none'} status=${this.activeGame?.status ?? 'none'}`);
      this.gameService.loadHints();
      if (this.activeGame?.id && this.canOpenSpyTab()) {
        this.gameService.loadSpyData(this.activeGame.id, true);
      }
    };

    this.visibilityChangeHandler = () => {
      this.logDebugInfo(`event: visibilitychange -> ${document.visibilityState}`);
      if (document.visibilityState === 'visible') {
        refresh('visibilitychange');
      }
    };

    this.pageShowHandler = () => refresh('pageshow');
    this.windowFocusHandler = () => refresh('focus');

    document.addEventListener('visibilitychange', this.visibilityChangeHandler);
    window.addEventListener('pageshow', this.pageShowHandler);
    window.addEventListener('focus', this.windowFocusHandler);
  }

  private logDebugInfo(message: string) {
    this.debugLog.info(`game-play: ${message}`);
  }

  private stopVisibilityWatcher() {
    if (this.visibilityChangeHandler) {
      document.removeEventListener('visibilitychange', this.visibilityChangeHandler);
      this.visibilityChangeHandler = undefined;
    }

    if (this.pageShowHandler) {
      window.removeEventListener('pageshow', this.pageShowHandler);
      this.pageShowHandler = undefined;
    }

    if (this.windowFocusHandler) {
      window.removeEventListener('focus', this.windowFocusHandler);
      this.windowFocusHandler = undefined;
    }
  }
}
