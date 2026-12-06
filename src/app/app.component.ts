import {Component, Inject, OnInit} from '@angular/core';
import {MatIconRegistry} from '@angular/material/icon';
import {APP_BASE_HREF, CommonModule, DOCUMENT} from '@angular/common';
import {NavigationEnd, Router, RouterLink, RouterOutlet} from '@angular/router';
import {HeaderComponent} from "./header/header.component";
import {UploadPromptComponent} from "./constructor/upload-prompt.component";
import {environment} from "../environments/environment";
import {DomSanitizer} from "@angular/platform-browser";
import {ThemeService} from "./theme/theme.service";
import {filter} from "rxjs";
import {VersionInfo, VersionService} from "./version/version.service";
import {PushService} from "./push/push.service";
import {NotificationsService} from "./notifications/notifications.service";
import {UserService} from "./auth/user.service";
import {registerAppIcons} from "./ui/icons";
import {ExclusivePlaybackService} from "./ui/exclusive-playback.service";

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, RouterOutlet, RouterLink, HeaderComponent, UploadPromptComponent],
  providers: [
    {provide: APP_BASE_HREF, useValue: environment.baseHref}
  ],
  templateUrl: './app.component.html',
  styleUrl: './app.component.scss',
})
export class AppComponent implements OnInit {
  title = 'shvatka';
  frontendVersion: VersionInfo | undefined;
  backendVersion: VersionInfo | undefined;
  showDebugInfo = false;
  debugInfo = "";
  isOneTimeTokenRoute = false;
  private readonly window: (Window & typeof globalThis) | undefined;

  constructor(
    private matIconRegistry: MatIconRegistry,
    domSanitizer:DomSanitizer,
    private themeService: ThemeService,
    private versionService: VersionService,
    private router: Router,
    private pushService: PushService,
    private notificationsService: NotificationsService,
    private userService: UserService,
    private exclusivePlayback: ExclusivePlaybackService,
    @Inject(DOCUMENT) private document: Document,
  ) {
    this.matIconRegistry.addSvgIcon(
      "account-circle",
      domSanitizer.bypassSecurityTrustResourceUrl('/assets/account_circle.svg')
    );
    registerAppIcons(this.matIconRegistry, domSanitizer);
    this.themeService.getMode();
    this.window = this.document.defaultView ?? undefined;
  }

  ngOnInit() {
    this.updateOneTimeTokenRouteFlag();
    this.router.events.pipe(filter(event => event instanceof NavigationEnd)).subscribe(() => this.updateOneTimeTokenRouteFlag());

    this.versionService.getFrontendVersion().subscribe(version => this.frontendVersion = version);
    this.versionService.getBackendVersion().subscribe(version => this.backendVersion = version);
    this.debugInfo = this.window?.sessionStorage.getItem("debug-log") ?? "";

    // Registers the push service worker and, if permission is already granted,
    // refreshes the saved subscription. Never prompts for permission on load.
    this.pushService.init();
    // Keeps the unread-notifications counter (bell + app icon badge) fresh
    // when the tab becomes visible or a push arrives while the app is open.
    this.notificationsService.init();
    // Starting one audio/video pauses any other one that is playing.
    this.exclusivePlayback.init();
  }

  isAdmin() {
    return this.userService.isAdmin();
  }

  toggleDebugInfo() {
    this.showDebugInfo = !this.showDebugInfo;
    this.debugInfo = this.window?.sessionStorage.getItem("debug-log") ?? "";
  }



  private updateOneTimeTokenRouteFlag() {
    const pathname = this.window?.location?.pathname ?? this.router.url.split('?')[0];
    this.isOneTimeTokenRoute = pathname.endsWith('/auth/one-time-token');
  }

  formatVersionShort(version: VersionInfo | undefined): string {
    if (!version) {
      return "n/a";
    }

    const ref = version.vcs_name;
    const hash = version.vcs_hash ? version.vcs_hash.slice(0, 8) : "unknown";
    return ref ? `${ref}@${hash}` : hash;
  }

  formatVersionTime(version: VersionInfo | undefined): string {
    if (!version) {
      return "";
    }

    return version.build_at || version.commit_at || "";
  }
}
