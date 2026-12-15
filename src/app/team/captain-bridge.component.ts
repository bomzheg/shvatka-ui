import {Component, OnDestroy, OnInit} from '@angular/core';
import {FormsModule} from '@angular/forms';
import {RouterLink} from '@angular/router';
import {HttpErrorResponse} from '@angular/common/http';
import {finalize} from 'rxjs';
import {TeamService} from './team.service';
import {UserService} from '../auth/user.service';
import {SnackbarService} from '../snackbar/snackbar.service';
import {NotificationsService} from '../notifications/notifications.service';
import {ShvatkaConfig} from '../app.config';
import {
  CaptainedTeam,
  PlayerProfile,
  PlayerSearchResult,
  TeamDetails,
  TeamMember,
  TeamMemberPermissions,
} from './team.models';
import {MatIcon} from "@angular/material/icon";
import {AppIcon} from "../ui/icons";
import {memberEmoji} from "../ui/role-emoji";
import {InfoNoticeComponent} from "../ui/info-notice.component";
import {PlayerConfirmModalComponent} from "../ui/player-confirm-modal.component";

export interface PermissionLabel {
  key: keyof TeamMemberPermissions;
  label: string;
}

@Component({
  selector: 'app-captain-bridge',
  standalone: true,
  imports: [FormsModule, MatIcon, RouterLink, InfoNoticeComponent, PlayerConfirmModalComponent],
  templateUrl: './captain-bridge.component.html',
  styleUrl: './captain-bridge.component.scss',
})
export class CaptainBridgeComponent implements OnInit, OnDestroy {
  protected readonly AppIcon = AppIcon;
  isLoading = false;
  playerProfile: PlayerProfile | null = null;
  team: TeamDetails | null = null;
  members: TeamMember[] = [];

  isTeamEditMode = false;
  editTeamName = '';
  editTeamDescription = '';
  isSavingTeam = false;

  createTeamName = '';
  createTeamDescription = '';
  isCreatingTeam = false;
  showWebOnlyTeamHint = false;

  editingMemberId: number | null = null;
  editMemberRole = '';
  editMemberEmoji = '';
  editMemberPermissions: TeamMemberPermissions = this.emptyPermissions();
  isSavingMember = false;

  removingMemberId: number | null = null;

  /** Teams the player captains — the current one included, when they play in it. */
  captainedTeams: CaptainedTeam[] = [];
  /** Ticked by default: a player is in one team at a time, so joining means leaving. */
  leaveCurrentTeam = true;
  joiningTeamId: number | null = null;

  transferringCaptaincyTo: number | null = null;

  searchQuery = '';
  searchResults: PlayerSearchResult[] = [];
  isSearching = false;
  selectedPlayer: PlayerSearchResult | null = null;
  addPlayerRole = '';
  addPlayerEmoji = '';
  isAddingPlayer = false;
  /** false (default) → send a team-join invite; true → add directly like before. */
  hardAddPlayer = false;

  readonly permissionLabels: PermissionLabel[] = [
    {key: 'can_manage_waivers', label: 'Подавать вейверы'},
    {key: 'can_manage_players', label: 'Управлять игроками'},
    {key: 'can_change_team_name', label: 'Переименовывать команду'},
    {key: 'can_add_players', label: 'Добавлять игроков'},
    {key: 'can_remove_players', label: 'Удалять игроков'},
  ];

  private searchTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private teamService: TeamService,
    private userService: UserService,
    private snackbar: SnackbarService,
    private notificationsService: NotificationsService,
    private config: ShvatkaConfig,
  ) {}

  async ngOnInit(): Promise<void> {
    if (!this.userService.isUserLoaded()) {
      await this.userService.loadMe();
    }
    if (this.userService.isUserLoaded()) {
      this.loadProfile();
      this.loadCaptainedTeams();
    }
  }

  ngOnDestroy(): void {
    if (this.searchTimer) {
      clearTimeout(this.searchTimer);
    }
  }

  get isAuthenticated(): boolean {
    return this.userService.isUserLoaded();
  }

  get userId(): number | undefined {
    return this.userService.getMe()?.id;
  }

  get canCreateTeam(): boolean {
    return (this.playerProfile?.can_be_author ?? this.userService.getMe()?.can_be_author) === true;
  }

  get botUsername(): string {
    return this.config.botUsername;
  }

  get botLink(): string {
    return `https://t.me/${this.config.botUsername}`;
  }

  get currentMember(): TeamMember | null {
    const id = this.userId;
    if (id === undefined) return null;
    return this.members.find(m => m.id === id) ?? null;
  }

  isCaptain(): boolean {
    return !!this.team?.captain && this.team.captain.id === this.userId;
  }

  /** Captained teams the player does not play in — the ones a join button acts on. */
  get joinableCaptainedTeams(): CaptainedTeam[] {
    return this.captainedTeams.filter(t => !t.is_current);
  }

  /**
   * The section is worth a place on the page only while something can be done
   * there: a captain of the one team they play in has nothing to join.
   */
  get showCaptainedTeams(): boolean {
    return this.joinableCaptainedTeams.length > 0;
  }

  /** True while the player is in some team — then joining another means leaving it. */
  get hasCurrentTeam(): boolean {
    return this.captainedTeams.some(t => t.is_current) || !!this.team;
  }

  canTransferCaptaincyTo(member: TeamMember): boolean {
    return this.isCaptain() && !this.isCaptainMember(member);
  }

  hasAnyPermission(): boolean {
    const p = this.currentMember?.permissions;
    if (!p) return false;
    return p.can_manage_waivers || p.can_manage_players || p.can_change_team_name
      || p.can_add_players || p.can_remove_players;
  }

  get pageTitle(): string {
    if (!this.team) return 'Моя команда';
    if (this.isCaptain() || this.hasAnyPermission()) return 'Капитанский мостик';
    if (this.currentMember) return 'Моя команда';
    return `Команда ${this.team.name}`;
  }

  get sortedMembers(): TeamMember[] {
    const captainId = this.team?.captain?.id;
    const myId = this.userId;
    return [...this.members].sort((a, b) => {
      const aCap = a.id === captainId ? 0 : 1;
      const bCap = b.id === captainId ? 0 : 1;
      if (aCap !== bCap) return aCap - bCap;
      return (a.id === myId ? 0 : 1) - (b.id === myId ? 0 : 1);
    });
  }

  canEditTeamName(): boolean {
    return this.isCaptain() || !!this.currentMember?.permissions.can_change_team_name;
  }

  canAddPlayers(): boolean {
    return this.isCaptain() || !!this.currentMember?.permissions.can_add_players;
  }

  canRemovePlayers(): boolean {
    return this.isCaptain() || !!this.currentMember?.permissions.can_remove_players;
  }

  canManagePlayers(): boolean {
    return this.isCaptain() || !!this.currentMember?.permissions.can_manage_players;
  }

  canRemoveMember(member: TeamMember): boolean {
    if (member.id === this.userId) return true;
    return this.canRemovePlayers();
  }

  isSelf(member: TeamMember): boolean {
    return member.id === this.userId;
  }

  isCaptainMember(member: TeamMember): boolean {
    return this.team?.captain?.id === member.id;
  }

  getMemberDisplayName(member: TeamMember): string {
    return member.username ?? `#${member.id}`;
  }

  memberEmoji(member: TeamMember): string {
    return memberEmoji(member.emoji, member.role);
  }

  getPermissionValue(key: keyof TeamMemberPermissions): boolean {
    return this.editMemberPermissions[key];
  }

  setPermissionValue(key: keyof TeamMemberPermissions, value: boolean): void {
    this.editMemberPermissions[key] = value;
  }

  getMemberPermission(member: TeamMember, key: keyof TeamMemberPermissions): boolean {
    return member.permissions[key];
  }

  loadProfile(): void {
    const id = this.userId;
    if (!id) return;

    this.isLoading = true;
    this.teamService.getPlayer(id)
      .pipe(finalize(() => { this.isLoading = false; }))
      .subscribe({
        next: (profile) => {
          this.playerProfile = profile;
          this.team = null;
          this.members = [];
          if (profile.player_in_team) {
            // the profile embeds the team without its captain, and this screen
            // names them — so ask for the team itself
            this.loadTeam(profile.player_in_team.team.id);
          }
        },
        error: (err) => {
          if (err instanceof HttpErrorResponse && err.status === 404) {
            return;
          }
          this.snackbar.error('Не удалось загрузить профиль игрока');
        },
      });
  }

  /** Load a team with its captain, then its members. */
  private loadTeam(teamId: number): void {
    this.teamService.getTeam(teamId).subscribe({
      next: (team) => {
        this.team = team;
        this.loadMembers(teamId);
      },
      error: () => { this.snackbar.error('Не удалось загрузить команду'); },
    });
  }

  loadMembers(teamId: number): void {
    this.teamService.getTeamPlayers(teamId)
      .subscribe({
        next: (res) => { this.members = res.items; },
        error: () => { this.snackbar.error('Не удалось загрузить список участников'); },
      });
  }

  loadCaptainedTeams(): void {
    this.teamService.getCaptainedTeams().subscribe({
      next: (res) => { this.captainedTeams = res.items; },
      // a player who captains nothing is the normal case, so failing here is
      // not worth a snackbar over the rest of the page
      error: () => { this.captainedTeams = []; },
    });
  }

  joinCaptainedTeam(team: CaptainedTeam): void {
    if (this.joiningTeamId !== null) return;
    const leaving = this.hasCurrentTeam && this.leaveCurrentTeam;
    const question = leaving
      ? `Перейти в команду «${team.name}»? Вы покинете текущую команду.`
      : `Вступить в команду «${team.name}»?`;
    if (!confirm(question)) return;

    this.joiningTeamId = team.id;
    this.teamService.joinCaptainedTeam(team.id, leaving)
      .pipe(finalize(() => { this.joiningTeamId = null; }))
      .subscribe({
        next: () => {
          this.snackbar.success(`Вы в команде «${team.name}»`);
          this.loadProfile();
          this.loadCaptainedTeams();
        },
        error: (err) => {
          const backendError = (err as {error?: {type?: string; description?: string}} | null)?.error;
          if (backendError?.type === 'PlayerAlreadyInTeam' && !leaving) {
            this.snackbar.error('Сначала выйдите из текущей команды — отметьте галочку');
            return;
          }
          const description = typeof backendError?.description === 'string' && backendError.description
            ? backendError.description
            : null;
          this.snackbar.error(description ?? 'Не удалось вступить в команду');
        },
      });
  }

  transferCaptaincy(member: TeamMember): void {
    if (!this.team || this.transferringCaptaincyTo !== null) return;
    const name = this.getMemberDisplayName(member);
    if (!confirm(
      `Передать капитанство игроку ${name}? Вы перестанете быть капитаном команды «${this.team.name}».`,
    )) return;

    const teamId = this.team.id;
    this.transferringCaptaincyTo = member.id;
    this.teamService.changeCaptain(teamId, member.id)
      .pipe(finalize(() => { this.transferringCaptaincyTo = null; }))
      .subscribe({
        next: (updated) => {
          this.team = updated;
          this.snackbar.success(`${name} — новый капитан команды`);
          this.loadMembers(teamId);
          this.loadCaptainedTeams();
        },
        error: (err) => {
          const backendError = (err as {error?: {description?: string}} | null)?.error;
          const description = typeof backendError?.description === 'string' && backendError.description
            ? backendError.description
            : null;
          this.snackbar.error(description ?? 'Не удалось передать капитанство');
        },
      });
  }

  createTeam(): void {
    const name = this.createTeamName.trim();
    if (!name) {
      this.snackbar.error('Название команды не может быть пустым');
      return;
    }

    this.isCreatingTeam = true;
    this.teamService.createTeam(name, this.createTeamDescription.trim() || null)
      .pipe(finalize(() => { this.isCreatingTeam = false; }))
      .subscribe({
        next: (created) => {
          this.team = created;
          this.createTeamName = '';
          this.createTeamDescription = '';
          this.showWebOnlyTeamHint = true;
          this.loadMembers(created.id);
          this.loadCaptainedTeams();
          this.snackbar.success(`Команда «${created.name}» создана`);
        },
        error: (err) => {
          const backendError = err?.error;
          const description = typeof backendError?.description === 'string' && backendError.description
            ? backendError.description
            : null;
          this.snackbar.error(description ?? 'Не удалось создать команду');
        },
      });
  }

  dismissWebOnlyTeamHint(): void {
    this.showWebOnlyTeamHint = false;
  }

  startEditTeam(): void {
    if (!this.team) return;
    this.editTeamName = this.team.name;
    this.editTeamDescription = this.team.description ?? '';
    this.isTeamEditMode = true;
  }

  cancelEditTeam(): void {
    this.isTeamEditMode = false;
  }

  saveTeam(): void {
    if (!this.team || !this.editTeamName.trim()) {
      this.snackbar.error('Название команды не может быть пустым');
      return;
    }

    this.isSavingTeam = true;
    this.teamService.updateTeam(
      this.team.id,
      this.editTeamName.trim(),
      this.editTeamDescription.trim() || null,
    )
      .pipe(finalize(() => { this.isSavingTeam = false; }))
      .subscribe({
        next: (updated) => {
          this.team = updated;
          this.isTeamEditMode = false;
          this.snackbar.success('Команда обновлена');
        },
        error: () => { this.snackbar.error('Не удалось обновить команду'); },
      });
  }

  startEditMember(member: TeamMember): void {
    this.editingMemberId = member.id;
    this.editMemberRole = member.role;
    this.editMemberEmoji = this.memberEmoji(member);
    this.editMemberPermissions = {...member.permissions};
  }

  cancelEditMember(): void {
    this.editingMemberId = null;
  }

  saveMember(): void {
    if (!this.team || this.editingMemberId === null) return;

    this.isSavingMember = true;
    const updates: {role?: string; emoji?: string | null; permissions?: Partial<TeamMemberPermissions>} = {
      role: this.editMemberRole.trim() || undefined,
      emoji: this.editMemberEmoji.trim() || null,
    };
    if (this.canManagePlayers()) {
      updates.permissions = this.editMemberPermissions;
    }

    this.teamService.updateMember(this.team.id, this.editingMemberId, updates)
      .pipe(finalize(() => { this.isSavingMember = false; }))
      .subscribe({
        next: (updated) => {
          const idx = this.members.findIndex(m => m.id === this.editingMemberId);
          if (idx >= 0) this.members = [...this.members.slice(0, idx), updated, ...this.members.slice(idx + 1)];
          this.editingMemberId = null;
          this.snackbar.success('Участник обновлён');
        },
        error: () => { this.snackbar.error('Не удалось обновить участника'); },
      });
  }

  removeMember(member: TeamMember): void {
    if (!this.team) return;
    const message = this.isSelf(member)
      ? 'Покинуть команду?'
      : `Исключить ${this.getMemberDisplayName(member)} из команды?`;
    if (!confirm(message)) return;

    this.removingMemberId = member.id;
    this.teamService.removeMember(this.team.id, member.id)
      .pipe(finalize(() => { this.removingMemberId = null; }))
      .subscribe({
        next: () => {
          if (this.isSelf(member)) {
            this.team = null;
            this.members = [];
            this.playerProfile = null;
            this.loadCaptainedTeams();
            this.snackbar.success('Вы покинули команду');
          } else {
            this.members = this.members.filter(m => m.id !== member.id);
            this.snackbar.success(`${this.getMemberDisplayName(member)} исключён из команды`);
          }
        },
        error: () => { this.snackbar.error('Не удалось выполнить операцию'); },
      });
  }

  onSearchQueryChange(query: string): void {
    this.searchQuery = query;
    if (this.searchTimer) clearTimeout(this.searchTimer);
    if (!query.trim()) {
      this.searchResults = [];
      this.selectedPlayer = null;
      return;
    }
    this.searchTimer = setTimeout(() => { this.performSearch(query.trim()); }, 350);
  }

  performSearch(query: string): void {
    this.isSearching = true;
    this.teamService.searchPlayers(query)
      .pipe(finalize(() => { this.isSearching = false; }))
      .subscribe({
        next: (res) => { this.searchResults = res.items; },
        error: () => { this.snackbar.error('Не удалось найти игроков'); },
      });
  }

  /** Open the confirmation modal with the player's card. */
  selectPlayer(player: PlayerSearchResult): void {
    this.selectedPlayer = player;
    this.searchResults = [];
  }

  /** Close the modal, keeping the query so another result can be picked. */
  closeSelectedPlayer(): void {
    this.selectedPlayer = null;
  }

  /** Whether the selected player already plays in this team. */
  get selectedIsMember(): boolean {
    const id = this.selectedPlayer?.id;
    return id != null && this.members.some(m => m.id === id);
  }

  addPlayer(): void {
    if (!this.team) return;
    if (!this.selectedPlayer) {
      this.snackbar.error('Выберите игрока из списка');
      return;
    }
    if (this.hardAddPlayer) {
      this.hardAddSelectedPlayer();
    } else {
      this.inviteSelectedPlayer();
    }
  }

  private inviteSelectedPlayer(): void {
    if (!this.team || !this.selectedPlayer) return;
    const invited = this.selectedPlayer;

    this.isAddingPlayer = true;
    this.notificationsService.createTeamJoinInvite(
      this.team.id,
      invited.id,
      this.addPlayerRole.trim() || undefined,
      this.addPlayerEmoji.trim() || undefined,
    )
      .pipe(finalize(() => { this.isAddingPlayer = false; }))
      .subscribe({
        next: () => {
          this.resetAddPlayerForm();
          this.snackbar.success(`Приглашение отправлено: ${invited.name_mention}`);
        },
        error: (err) => { this.handleAddPlayerError(err, 'Не удалось отправить приглашение'); },
      });
  }

  private hardAddSelectedPlayer(): void {
    if (!this.team || !this.selectedPlayer) return;

    this.isAddingPlayer = true;
    this.teamService.addPlayer(
      this.team.id,
      this.selectedPlayer.id,
      this.addPlayerRole.trim() || undefined,
      this.addPlayerEmoji.trim() || undefined,
    )
      .pipe(finalize(() => { this.isAddingPlayer = false; }))
      .subscribe({
        next: (member) => {
          this.members = [...this.members, member];
          this.resetAddPlayerForm();
          this.snackbar.success(`${this.getMemberDisplayName(member)} добавлен в команду`);
        },
        error: (err) => { this.handleAddPlayerError(err, 'Не удалось добавить игрока'); },
      });
  }

  private resetAddPlayerForm(): void {
    this.selectedPlayer = null;
    this.searchQuery = '';
    this.addPlayerRole = '';
    this.addPlayerEmoji = '';
  }

  private handleAddPlayerError(err: unknown, fallback: string): void {
    const backendError = (err as {error?: {type?: string; description?: string}} | null)?.error;
    if (backendError?.type === 'PlayerAlreadyInTeam') {
      this.snackbar.error('Этот игрок уже состоит в команде');
      return;
    }
    const description = typeof backendError?.description === 'string' && backendError.description
      ? backendError.description
      : null;
    this.snackbar.error(description ?? fallback);
  }

  private emptyPermissions(): TeamMemberPermissions {
    return {
      can_manage_waivers: false,
      can_manage_players: false,
      can_change_team_name: false,
      can_add_players: false,
      can_remove_players: false,
    };
  }
}
