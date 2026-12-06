import {Component} from "@angular/core";
import {ComponentFixture, TestBed} from "@angular/core/testing";
import {provideRouter} from "@angular/router";
import {of, throwError} from "rxjs";

import {PickedPlayer, PlayerConfirmModalComponent} from "./player-confirm-modal.component";
import {TeamService} from "../team/team.service";
import {PlayerProfile, PlayerStat} from "../team/team.models";

@Component({
  standalone: true,
  imports: [PlayerConfirmModalComponent],
  template: `
    <app-player-confirm-modal
      [player]="player"
      [blockedReason]="blocked"
      [profileLink]="link"
      confirmLabel="Пригласить"
      (confirmed)="confirmed = confirmed + 1"
      (cancelled)="cancelled = cancelled + 1"
    ><input class="projected" name="role"/></app-player-confirm-modal>
  `,
})
class HostComponent {
  player: PickedPlayer = {id: 7, name_mention: "Вася", can_be_author: false};
  blocked: string | null = null;
  link: (string | number)[] | null = null;
  confirmed = 0;
  cancelled = 0;
}

describe("PlayerConfirmModalComponent", () => {
  let fixture: ComponentFixture<HostComponent>;
  let host: HostComponent;
  let teamService: jasmine.SpyObj<TeamService>;

  const profile: PlayerProfile = {
    id: 7,
    username: "vasya",
    can_be_author: false,
    tg: {tg_id: 1, username: "vasya_tg", first_name: "Василий", last_name: null},
    player_in_team: {
      id: 1,
      team: {id: 2, name: "Ночные совы", description: null, captain: {id: 9, can_be_author: true, name_mention: "Кэп"}},
      date_joined: "2026-01-01",
      role: "captain",
      emoji: "🦉",
    },
  };
  const stat = {id: 7, played_games: [{}, {}, {}]} as unknown as PlayerStat;

  function el(): HTMLElement {
    return fixture.nativeElement;
  }

  beforeEach(async () => {
    teamService = jasmine.createSpyObj<TeamService>("TeamService", ["getPlayer", "getPlayerStat"]);
    teamService.getPlayer.and.returnValue(of(profile));
    teamService.getPlayerStat.and.returnValue(of(stat));
    await TestBed.configureTestingModule({
      imports: [HostComponent],
      providers: [provideRouter([]), {provide: TeamService, useValue: teamService}],
    }).compileComponents();
    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
    fixture.detectChanges();
  });

  it("shows the player's card and the projected fields", () => {
    const text = el().textContent ?? "";
    expect(text).toContain("Вася");
    expect(text).toContain("Василий @vasya_tg");
    expect(text).toContain("🦉 Ночные совы");
    expect(text).toContain("3");
    expect(el().querySelector(".author-note")).toBeNull();
    expect(el().querySelector("input.projected")).not.toBeNull();
    expect(el().querySelector(".profile-link")?.getAttribute("href")).toBe("/players/7");
  });

  it("notes that the player can create teams and games", () => {
    host.player = {...host.player, can_be_author: true};
    fixture.detectChanges();
    expect(el().querySelector(".author-note")?.textContent).toContain("Может создавать команды и писать игры");
  });

  it("leaves out what failed to load", () => {
    teamService.getPlayer.and.returnValue(throwError(() => new Error("boom")));
    host.player = {id: 8, name_mention: "Петя", can_be_author: false};
    fixture.detectChanges();
    const text = el().textContent ?? "";
    expect(text).not.toContain("Telegram");
    expect(text).toContain("без команды");
  });

  it("links to the given profile route", () => {
    host.link = ["/admin/players", 7];
    fixture.detectChanges();
    expect(el().querySelector(".profile-link")?.getAttribute("href")).toBe("/admin/players/7");
  });

  it("emits confirm and cancel", () => {
    el().querySelector<HTMLButtonElement>(".pcm-button.primary")?.click();
    el().querySelector<HTMLButtonElement>(".pcm-button:not(.primary)")?.click();
    el().querySelector<HTMLElement>(".pcm-overlay")?.click();
    expect(host.confirmed).toBe(1);
    expect(host.cancelled).toBe(2);
  });

  it("shows why the action is blocked and disables confirm", () => {
    host.blocked = "Этот игрок уже в команде.";
    fixture.detectChanges();
    expect(el().textContent).toContain("Этот игрок уже в команде.");
    expect(el().querySelector<HTMLButtonElement>(".pcm-button.primary")?.disabled).toBeTrue();
  });
});
