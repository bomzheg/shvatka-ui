import {Component, EventEmitter, Input, OnChanges, OnDestroy, Output, SimpleChanges} from "@angular/core";
import {RouterLink} from "@angular/router";
import {catchError, finalize, forkJoin, of, Subscription} from "rxjs";
import {TeamService} from "../team/team.service";
import {PlayerProfile, PlayerStat} from "../team/team.models";
import {memberEmoji} from "./role-emoji";

/** The fields every player search result carries. */
export interface PickedPlayer {
  id: number;
  name_mention: string;
  can_be_author: boolean;
}

/**
 * Confirmation modal shown after a player is picked from a search (issue
 * #163): a short card — Telegram, team, played games, approval, profile
 * link — so the right person gets invited. Extra fields of the action (role,
 * emoji, «add directly») are projected into it.
 */
@Component({
  selector: "app-player-confirm-modal",
  standalone: true,
  imports: [RouterLink],
  templateUrl: "./player-confirm-modal.component.html",
  styleUrl: "./player-confirm-modal.component.scss",
})
export class PlayerConfirmModalComponent implements OnChanges, OnDestroy {
  protected readonly memberEmoji = memberEmoji;

  @Input({required: true}) player!: PickedPlayer;
  /** Text of the confirm button. */
  @Input({required: true}) confirmLabel!: string;
  /** The action is running: the confirm button is disabled. */
  @Input() busy = false;
  /** Why the action can't be done for this player; shown and blocks confirm. */
  @Input() blockedReason: string | null = null;
  /** Where «Открыть профиль» leads; the public player card by default. */
  @Input() profileLink: (string | number)[] | null = null;

  @Output() confirmed = new EventEmitter<void>();
  @Output() cancelled = new EventEmitter<void>();

  profile: PlayerProfile | null = null;
  stat: PlayerStat | null = null;
  isLoading = false;

  private sub: Subscription | undefined;

  constructor(private teamService: TeamService) {
  }

  ngOnChanges(changes: SimpleChanges): void {
    const change = changes["player"];
    if (change && change.previousValue?.id !== change.currentValue?.id) {
      this.load(this.player.id);
    }
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  get link(): (string | number)[] {
    return this.profileLink ?? ["/players", this.player.id];
  }

  /** "Name Surname @username" of the player's Telegram account. */
  get tgLabel(): string | null {
    const tg = this.profile?.tg;
    if (!tg) {
      return null;
    }
    const fullName = [tg.first_name, tg.last_name].filter(Boolean).join(" ");
    const username = tg.username ? `@${tg.username}` : "";
    return [fullName, username].filter(Boolean).join(" ") || null;
  }

  private load(playerId: number): void {
    this.sub?.unsubscribe();
    this.profile = null;
    this.stat = null;
    this.isLoading = true;
    // The card is informational: a failed request just leaves its part out.
    this.sub = forkJoin({
      profile: this.teamService.getPlayer(playerId).pipe(catchError(() => of(null))),
      stat: this.teamService.getPlayerStat(playerId).pipe(catchError(() => of(null))),
    })
      .pipe(finalize(() => { this.isLoading = false; }))
      .subscribe(({profile, stat}) => {
        this.profile = profile;
        this.stat = stat;
      });
  }
}
