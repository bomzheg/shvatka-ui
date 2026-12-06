import {Component, OnDestroy, OnInit} from '@angular/core';
import {FormsModule} from '@angular/forms';
import {ActivatedRoute, Router, RouterLink} from '@angular/router';
import {HttpErrorResponse} from '@angular/common/http';
import {catchError, forkJoin, of} from 'rxjs';
import {AdminService} from './admin.service';
import {AdminPlayerDetails, AdminPlayerListItem, WaiverPoint} from './admin.models';
import {AdminMergeTimelineComponent, TimelineState} from './admin-merge-timeline.component';
import {TeamService} from '../team/team.service';
import {PlayerStat, PlayerTg, TeamPlayerHistory} from '../team/team.models';
import {SnackbarService} from '../snackbar/snackbar.service';

/** One side (primary or secondary) of the player merge preview. */
interface MergeSide {
  query: string;
  results: AdminPlayerListItem[];
  searching: boolean;
  detail: AdminPlayerDetails | null;
  stat: PlayerStat | null;
  loading: boolean;
}

function emptySide(): MergeSide {
  return {query: '', results: [], searching: false, detail: null, stat: null, loading: false};
}

@Component({
  selector: 'app-admin-merge-players',
  standalone: true,
  imports: [FormsModule, RouterLink, AdminMergeTimelineComponent],
  templateUrl: './admin-merge-players.component.html',
  styleUrl: './admin-merge-players.component.scss',
})
export class AdminMergePlayersComponent implements OnInit, OnDestroy {
  primary: MergeSide = emptySide();
  secondary: MergeSide = emptySide();

  confirmChecked = false;
  isMerging = false;

  timelineEditorOpen = false;
  timelineLoading = false;
  waiverPoints: WaiverPoint[] = [];
  /** Snapshot of both players' combined history taken when the editor opens (prefill for the rows). */
  timelineHistory: TeamPlayerHistory[] = [];
  timelineState: TimelineState | null = null;
  timelineServerError: string | null = null;

  private searchTimers: {primary?: ReturnType<typeof setTimeout>; secondary?: ReturnType<typeof setTimeout>} = {};

  constructor(
    private adminService: AdminService,
    private teamService: TeamService,
    private snackbar: SnackbarService,
    private router: Router,
    private route: ActivatedRoute,
  ) {}

  /** `?primary=<id>&secondary=<id>` preselect both sides (deep link from a merge request). */
  ngOnInit(): void {
    const params = this.route.snapshot.queryParamMap;
    const primary = Number(params.get('primary'));
    const secondary = Number(params.get('secondary'));
    if (Number.isInteger(primary) && primary > 0) {
      this.selectById('primary', primary);
    }
    if (Number.isInteger(secondary) && secondary > 0) {
      this.selectById('secondary', secondary);
    }
  }

  ngOnDestroy(): void {
    if (this.searchTimers.primary) clearTimeout(this.searchTimers.primary);
    if (this.searchTimers.secondary) clearTimeout(this.searchTimers.secondary);
  }

  side(role: 'primary' | 'secondary'): MergeSide {
    return role === 'primary' ? this.primary : this.secondary;
  }

  onQueryChange(role: 'primary' | 'secondary', value: string): void {
    const side = this.side(role);
    side.query = value;
    if (this.searchTimers[role]) clearTimeout(this.searchTimers[role]);
    const query = value.trim();
    if (!query) {
      side.results = [];
      return;
    }
    this.searchTimers[role] = setTimeout(() => this.search(role, query), 350);
  }

  select(role: 'primary' | 'secondary', player: AdminPlayerListItem): void {
    this.loadPlayer(role, player.id, player.username || player.name_mention);
  }

  private selectById(role: 'primary' | 'secondary', playerId: number): void {
    this.loadPlayer(role, playerId, `#${playerId}`);
  }

  private loadPlayer(role: 'primary' | 'secondary', playerId: number, queryLabel: string): void {
    const side = this.side(role);
    side.results = [];
    side.query = queryLabel;
    side.loading = true;
    side.detail = null;
    side.stat = null;
    this.confirmChecked = false;
    this.closeTimelineEditor();

    forkJoin({
      detail: this.adminService.getPlayer(playerId),
      stat: this.teamService.getPlayerStat(playerId).pipe(catchError(() => of(null))),
    }).subscribe({
      next: ({detail, stat}) => {
        side.loading = false;
        side.detail = detail;
        side.stat = stat;
        side.query = detail.username || detail.name_mention;
      },
      error: () => {
        side.loading = false;
        this.snackbar.error('Не удалось загрузить данные игрока');
      },
    });
  }

  clear(role: 'primary' | 'secondary'): void {
    if (role === 'primary') {
      this.primary = emptySide();
    } else {
      this.secondary = emptySide();
    }
    this.confirmChecked = false;
    this.closeTimelineEditor();
  }

  get bothSelected(): boolean {
    return this.primary.detail !== null && this.secondary.detail !== null;
  }

  get sameId(): boolean {
    return this.bothSelected && this.primary.detail!.id === this.secondary.detail!.id;
  }

  /** Pre-merge hints for conditions the server is known to reject or trip over. */
  get warnings(): string[] {
    if (!this.bothSelected || this.sameId) return [];
    const warnings: string[] = [];
    if (this.secondary.detail!.tg) {
      warnings.push('У вливаемого игрока привязан telegram — сервер отклонит слияние. Сначала перепривяжите его telegram другому игроку или этому основному.');
    }
    if (this.primary.detail!.forum && this.secondary.detail!.forum) {
      warnings.push('У обоих игроков есть форумный аккаунт — сервер отклонит слияние.');
    }
    if (!this.timelineEditorOpen && this.historiesOverlap()) {
      warnings.push('Истории команд пересекаются по времени — автоматическое слияние не сработает. Соберите таймлайн вручную.');
    }
    return warnings;
  }

  get canShowTimelineButton(): boolean {
    return this.bothSelected && !this.sameId && !this.timelineEditorOpen && !this.timelineLoading;
  }

  /** Load waiver points of both players and open the manual timeline editor. */
  openTimelineEditor(): void {
    if (!this.bothSelected || this.sameId || this.timelineLoading || this.timelineEditorOpen) return;
    this.timelineLoading = true;
    forkJoin({
      primary: this.adminService.getWaiverPoints(this.primary.detail!.id),
      secondary: this.adminService.getWaiverPoints(this.secondary.detail!.id),
    }).subscribe({
      next: ({primary, secondary}) => {
        this.timelineLoading = false;
        // The merge validates against the union of both players' points; dedupe shared games.
        const seen = new Set<string>();
        this.waiverPoints = [...primary.items, ...secondary.items]
          .filter((point) => {
            const key = `${point.game.id}:${point.team.id}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          })
          .sort((a, b) => Date.parse(a.at_since) - Date.parse(b.at_since));
        this.timelineHistory = [...(this.primary.stat?.team_history ?? []), ...(this.secondary.stat?.team_history ?? [])];
        this.timelineEditorOpen = true;
      },
      error: () => {
        this.timelineLoading = false;
        this.snackbar.error('Не удалось загрузить вейверы игроков');
      },
    });
  }

  closeTimelineEditor(): void {
    this.timelineEditorOpen = false;
    this.timelineLoading = false;
    this.waiverPoints = [];
    this.timelineHistory = [];
    this.timelineState = null;
    this.timelineServerError = null;
  }

  onTimelineChange(state: TimelineState): void {
    this.timelineState = state;
    this.timelineServerError = null;
  }

  get canMerge(): boolean {
    if (!this.bothSelected || this.sameId || !this.confirmChecked || this.isMerging) return false;
    return !this.timelineEditorOpen || (this.timelineState?.valid ?? false);
  }

  tgLabel(tg: PlayerTg): string {
    if (tg.username) return '@' + tg.username;
    const name = [tg.first_name, tg.last_name].filter(Boolean).join(' ');
    return name || String(tg.tg_id);
  }

  historyLabel(entry: TeamPlayerHistory): string {
    const team = entry.team?.name ?? 'команда удалена';
    const from = entry.date_joined?.slice(0, 10) ?? '?';
    const to = entry.date_left ? entry.date_left.slice(0, 10) : 'по настоящее время';
    return `${team}: ${from} — ${to}${entry.role ? `, ${entry.role}` : ''}`;
  }

  merge(): void {
    if (!this.canMerge) return;
    const primaryId = this.primary.detail!.id;
    const secondaryId = this.secondary.detail!.id;
    const timeline = this.timelineEditorOpen ? this.timelineState!.items : undefined;

    this.isMerging = true;
    this.adminService.mergePlayers(primaryId, secondaryId, timeline).subscribe({
      next: () => {
        this.isMerging = false;
        this.snackbar.success('Игроки объединены');
        this.router.navigate(['/admin/players', primaryId]);
      },
      error: (err) => {
        this.isMerging = false;
        if (this.timelineEditorOpen) {
          // Keep the editor open and show the rejection next to it so the admin can fix the timeline.
          this.timelineServerError = this.mergeErrorMessage(err);
        } else if (this.isIncompatibleHistories(err)) {
          this.snackbar.error('Истории команд несовместимы — соберите таймлайн вручную');
          this.openTimelineEditor();
        } else {
          this.snackbar.error(this.mergeErrorMessage(err));
        }
      },
    });
  }

  private search(role: 'primary' | 'secondary', query: string): void {
    const side = this.side(role);
    side.searching = true;
    // Merge candidates are often archived players (no tg/email), so search both.
    this.adminService.listPlayers({username: query, name: query, active: true, archive: true}).subscribe({
      next: (res) => {
        side.searching = false;
        side.results = res.items;
      },
      error: () => {
        side.searching = false;
        this.snackbar.error('Не удалось выполнить поиск игроков');
      },
    });
  }

  private historiesOverlap(): boolean {
    const a = this.primary.stat?.team_history ?? [];
    const b = this.secondary.stat?.team_history ?? [];
    for (const x of a) {
      const xStart = Date.parse(x.date_joined);
      const xEnd = x.date_left ? Date.parse(x.date_left) : Infinity;
      for (const y of b) {
        const yStart = Date.parse(y.date_joined);
        const yEnd = y.date_left ? Date.parse(y.date_left) : Infinity;
        if (xStart < yEnd && yStart < xEnd) {
          return true;
        }
      }
    }
    return false;
  }

  private isIncompatibleHistories(err: unknown): boolean {
    return err instanceof HttpErrorResponse
      && err.status === 422
      && typeof err.error === 'object'
      && String(err.error?.text ?? '').includes('team histories are not compatible');
  }

  private mergeErrorMessage(err: unknown): string {
    if (err instanceof HttpErrorResponse) {
      const description = typeof err.error === 'object' ? String(err.error?.description ?? '') : '';
      if (err.status === 422) {
        return description || 'Сервер отклонил слияние: проверьте telegram вливаемого и форумные аккаунты';
      }
      if (err.status === 404) {
        return 'Игрок не найден';
      }
      if (err.status === 500) {
        return description || 'Не удалось объединить автоматически (истории команд пересекаются)';
      }
    }
    return 'Не удалось объединить игроков';
  }
}
