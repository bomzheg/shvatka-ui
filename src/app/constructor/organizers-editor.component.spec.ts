import {ComponentFixture, TestBed} from "@angular/core/testing";
import {provideRouter} from "@angular/router";
import {of} from "rxjs";

import {OrganizersEditorComponent} from "./organizers-editor.component";
import {ConstructorService} from "./constructor.service";
import {TeamService} from "../team/team.service";
import {UserService} from "../auth/user.service";
import {NotificationsService} from "../notifications/notifications.service";
import {SnackbarService} from "../snackbar/snackbar.service";
import {GameOrganizer, OrgPlayer} from "./organizers.models";
import {Page} from "../games/games.service";
import {ActionRequest} from "../notifications/notifications.models";
import {PlayerProfile, PlayerStat} from "../team/team.models";

describe("OrganizersEditorComponent", () => {
  let fixture: ComponentFixture<OrganizersEditorComponent>;
  let component: OrganizersEditorComponent;
  let notifications: jasmine.SpyObj<NotificationsService>;

  const player: OrgPlayer = {id: 7, can_be_author: false, name_mention: "Вася"};
  const profile: PlayerProfile = {
    id: 7,
    username: "vasya",
    can_be_author: false,
    tg: {tg_id: 1, username: "vasya_tg", first_name: "Василий", last_name: null},
    player_in_team: null,
  };
  const stat = {id: 7, played_games: [{}, {}]} as unknown as PlayerStat;

  beforeEach(async () => {
    const constructorService = jasmine.createSpyObj<ConstructorService>(
      "ConstructorService", ["listOrganizers", "searchPlayers", "addOrganizer"]);
    constructorService.listOrganizers.and.returnValue(of({content: []} as never as Page<GameOrganizer>));
    const teamService = jasmine.createSpyObj<TeamService>("TeamService", ["getPlayer", "getPlayerStat"]);
    teamService.getPlayer.and.returnValue(of(profile));
    teamService.getPlayerStat.and.returnValue(of(stat));
    notifications = jasmine.createSpyObj<NotificationsService>("NotificationsService", ["createOrgInvite"]);
    notifications.createOrgInvite.and.returnValue(of({} as never as ActionRequest));

    await TestBed.configureTestingModule({
      imports: [OrganizersEditorComponent],
      providers: [
        provideRouter([]),
        {provide: ConstructorService, useValue: constructorService},
        {provide: TeamService, useValue: teamService},
        {provide: UserService, useValue: {getMe: () => null}},
        {provide: NotificationsService, useValue: notifications},
        {provide: SnackbarService, useValue: jasmine.createSpyObj("SnackbarService", ["success", "error"])},
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(OrganizersEditorComponent);
    component = fixture.componentInstance;
    component.gameId = 1;
    fixture.detectChanges();
  });

  it("labels the search and says where it looks", () => {
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector(".search-label")?.textContent).toContain("Любой игрок");
    const input = el.querySelector<HTMLInputElement>("#org-search-input");
    expect(input?.placeholder).toBe("Имя из Telegram, в движке или с форума");
  });

  it("shows the player's card in a modal before inviting", () => {
    component.selectPlayer(player);
    fixture.detectChanges();

    const modal: HTMLElement | null = fixture.nativeElement.querySelector("app-player-confirm-modal");
    expect(modal).not.toBeNull();
    expect(modal?.textContent).toContain("Василий @vasya_tg");
    expect(notifications.createOrgInvite).not.toHaveBeenCalled();

    component.addOrganizer();
    fixture.detectChanges();
    expect(notifications.createOrgInvite).toHaveBeenCalledWith(1, 7);
    expect(fixture.nativeElement.querySelector("app-player-confirm-modal")).toBeNull();
  });

  it("blocks inviting a player who is already an organizer", () => {
    component.organizers = [{org_id: 3, player, deleted: false} as never];
    component.selectPlayer(player);
    fixture.detectChanges();
    const modal: HTMLElement = fixture.nativeElement.querySelector("app-player-confirm-modal");
    expect(modal.textContent).toContain("Этот игрок уже организатор игры.");
    const confirm = modal.querySelector<HTMLButtonElement>(".pcm-button.primary");
    expect(confirm?.disabled).toBeTrue();
  });

  it("closes the modal on cancel without inviting", () => {
    component.selectPlayer(player);
    fixture.detectChanges();
    component.closeSelectedPlayer();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector("app-player-confirm-modal")).toBeNull();
    expect(notifications.createOrgInvite).not.toHaveBeenCalled();
  });
});
