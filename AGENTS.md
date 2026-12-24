# AGENTS.md

Guidance for AI agents (and humans) working in this repository.

## Project overview

**Shvatka UI** is the web front-end for the Shvatka quest/game platform. It is a
single-page application built with **Angular 17** using **standalone components**
(no `NgModule`s) and **Angular Material**. It talks to a separate backend REST API
and CDN, supports running inside a **Telegram Mini App**, light/dark theming, and
web push notifications.

- Language: **TypeScript** (strict mode)
- Framework: **Angular 17** (standalone components, `bootstrapApplication`)
- UI kit: **Angular Material** + **CDK**
- Reactive: **RxJS**
- Tests: **Karma + Jasmine**
- Build/deploy: **Docker** (multi-stage) → **nginx**
- UI text is primarily in **Russian** — keep user-facing strings in Russian to match.

## Common commands

```bash
npm install          # install dependencies
npm start            # ng serve, dev server at http://localhost:4200
npm run build        # production build into dist/shvatka
npm run watch        # development build, rebuild on change
npm test             # run unit tests via Karma/Jasmine (needs Chrome)
```

There is **no lint script configured** and **no e2e** set up. `ng test` launches
a real Chrome via `karma-chrome-launcher`; in headless/CI environments Chrome must
be available (set `CHROME_BIN` and use a headless launcher).

## Repository layout

```
src/
  main.ts                       # bootstrapApplication(AppComponent, appConfig)
  index.html
  styles.scss, styles/          # global styles + shared SCSS mixins
  environments/                 # environment.ts (runtime), environment.development.ts
  assets/
    env.js / env.template.js    # runtime config injected by nginx via envsubst
    frontend-version.json       # build metadata written during Docker build
    scenario/                   # sample scenario fixture
  push-sw.js                    # push notification service worker
  app/
    app.config.ts               # ApplicationConfig providers + ShvatkaConfig
    app.routes.ts               # route table
    app.component.*             # root shell (header, version footer, debug)
    domain/game.models.ts       # domain model classes/enums (Game, Level, Scenario, ...)
    http/
      http.adapter.ts           # thin wrapper over HttpClient (base URL, credentials, auth gating)
      error.handler.ts          # GlobalErrorHandler -> snackbar messages
    auth/                       # auth + login forms, one-time-token, user/auth state
    game/ games/                # game detail + games list (+ services)
    game_play/                  # live game play (largest component)
    game_log.part/ hint.part/   # presentational "part" sub-components
    effects.part/ game_scenario.part/
    header/ home/ profile/      # shell + pages
    push/ snackbar/ theme/ version/   # cross-cutting services
```

### Naming note
Folders use a mix of conventions: kebab-style (`game_play`) plus a `.part` suffix
for presentational sub-components (`hint.part`, `effects.part`, `game_log.part`).
Files follow Angular's `name.component.ts` / `name.service.ts`. The `.part`
components are dumb/presentational pieces composed by larger feature components.

## Architecture & conventions

- **Standalone components only.** Each component declares its own `imports`. There
  are no shared modules; import `CommonModule`, Material modules, and child
  components directly.
- **Services are `providedIn: "root"` singletons.** Inject via constructor.
- **HTTP goes through `HttpAdapter`**, not `HttpClient` directly. It:
  - prefixes `ShvatkaConfig.apiUrl`,
  - sends `withCredentials: true` for authenticated calls (`postWithoutCookies`
    is the exception used for login),
  - **short-circuits known protected URLs to a synthetic 401** when
    `AuthStateService` says the user is unauthenticated (see `isProtectedUrl`).
  When you add an endpoint that requires auth, update `isProtectedUrl` so it fails
  fast instead of hitting the server.
- **Errors flow to `GlobalErrorHandler`** (registered as Angular `ErrorHandler`),
  which renders user-facing messages via `SnackbarService` in **Russian**. A 401
  opens the login form via `AuthService.showLoginForm()`. Backend errors are
  expected as `{ type, text, description, docUrl }`; read them with
  `readApiError` (`http/api-error.ts`) rather than poking at `err.error`, and map
  new known `type` codes in `knownErrorTranslations`.
- **A hint that explains a rule links to the documentation.** Info blocks next to
  a form or a list are `<app-info-notice doc="CREATE_TEAM">`
  (`ui/info-notice.component.ts`); with a `doc` it renders «Подробнее: <page
  title>» under the text, and a hint that spans two pages takes them both
  (`[doc]="['CREATE_TEAM', 'MOVE_CHAT']"`). The value is a `DocPage` **member name** from the
  engine (`shvatka/core/utils/doc_pages.py`), never a path — `DocsService`
  fetches the urls and titles once from `GET /docs/pages` and caches them. So
  the ui holds no docs configuration and survives a page being renamed; a name
  the engine doesn't know simply renders no link. Never build a docs url here.
- **An error that carries a `docUrl` shows it.** The backend puts a link to the
  documentation page explaining the rule into the error body; show such errors
  with `snackbar.errorWithDoc(message, docUrl)`, which offers the page as the
  snackbar's «Справка» action (a snackbar is text-only, so the action button is
  the only place a link can go). Only http(s) urls are ever opened — see
  `isSafeDocUrl`.
- **A scenario travels as YAML.** The editor writes and reads the whole scenario
  as a document (`constructor/scenario-yaml.ts`) in exactly the keys the API
  takes — in a text area on the page, and as a file — so it can be edited by hand
  or moved to another game. Media never travels in it: only file guids and names,
  and `relinkFileGuids` points the hints at the files of the game they land in,
  matching by name. `js-yaml` is imported dynamically and must stay out of the
  initial bundle.
- **The constructor autosaves a server draft** (engine SHEP-0016). The form is
  written to `/games/my/{id}/draft` 3 s after the last interaction by
  `DraftAutosave` (`constructor/draft-autosave.ts`), carrying the draft
  `version` as an optimistic lock (409 → the conflict banner). Only «Сохранить
  сценарий» turns it into levels. `localStorage` (`LocalDraftStore`) holds a
  draft only while the server can't be reached (no answer or 5xx — never a
  4xx), and logout clears it. Admin mode has no drafts. The editor calls
  `touch()` on any interaction and the autosave compares a snapshot — don't
  wire change tracking into individual fields.
- **The editor shows how it differs from the saved scenario** the same way: a
  snapshot compared on interaction (`scenario-diff.ts`), levels matched by id,
  fields and blocks highlighted, a collapsed level marked in its caption, and a
  one-column YAML diff (`line-diff.ts`) on demand. A new field of the level
  form needs a flag in `LevelDiff` to be highlighted.
- **The editor shows one section at a time** (issue #171): tabs «Настройки»
  (the default), «Уровни», «Ключи игры», «Файлы», «YAML», the open one kept in `?tab=` with
  `Location.replaceState` (no router navigation, so no leave guard). Panels are
  `[hidden]`, never removed, so forms keep their state. The draft notices, the
  validation errors and the save bar stay outside the tabs. The tab row is the shared
  `<app-tab-bar>` (`ui/tab-bar.component.ts`). The editor's styles are split
  per tab where a tab has many of its own (`game-editor-files.scss`): the
  production build allows a component stylesheet 10 kB.
- **A validation error says where it is fixed.** `validateScenario` returns
  `ScenarioError`s carrying their tab and level position; the level card shows
  its own errors, the list under the tabs leads to each one, and once something
  was found the scenario is rechecked on every interaction. A new rule picks a
  section, and a rule about a level goes through `levelError`.
- **The game keys travel in the scenario document** (engine SHEP-0020), under
  `game_wide.conditions`: EFFECTS_KEY conditions of the whole game, edited on
  the «Ключи игры» tab with the level's effects editor (`[allowLevelUp]="false"`).
  Every game the api answers with (`FullGame`) carries them as `game_wide`, so
  the editor reads them with the game and saves, drafts and exports them with
  the rest of the scenario, and every view of a scenario (the preview, the
  game card's «Сценарий» and «Ключи и таймеры») shows them through
  `gameKeyConditions`. A document or draft without `game_wide` keeps the
  editor's game keys, as the server keeps its own.
- **A refused scenario lists every broken rule.** The backend answers
  `ScenarioErrors` with them in `properties.errors`; read them with
  `readScenarioErrors` (`http/api-error.ts`) and show each one, never only the
  joined message.
- **A level is renamed through its modal, never by editing the id in place**
  (engine SHEP-0017 phase 3). The scenario names levels and nothing else, so
  the editor records each rename of a saved level in `__changes__.level_rename`
  (`constructor/level-rename.ts`): it travels in the draft and with the save,
  and the server keeps the renamed level's row instead of making it a free
  one. The YAML export leaves it out; an import replaces it.
- **Runtime configuration** comes from `window.env` (`environment.ts`), populated
  at container start by nginx (`envsubst` over `assets/env.template.js`). Do **not**
  hardcode API/CDN/bot values; read them through `ShvatkaConfig`. Local dev values
  live in `environment.development.ts`.
- **Domain models** are plain classes in `domain/game.models.ts`. Some include
  static factories/normalizers (e.g. `HintPart.create`, `Effects.normalize`) to
  cope with loosely-typed backend payloads. Prefer extending these helpers over
  scattering `any` handling across components.
- **Theming** is handled by `ThemeService` (`system`/`light`/`dark`), persisted in
  `localStorage`, synced with the OS media query and Telegram WebApp chrome. Theme
  is applied via `data-theme` / `color-scheme` on `<html>`; style with those hooks.
- **A per-device preference lives in `localStorage`, not on the account.** Theme,
  the dismissed push prompt and the push settings are all of that shape. When a
  preference has to reach the push service worker (which cannot read
  `localStorage`), the app posts it there and the worker keeps its own copy in
  Cache Storage — see `push/push-settings.service.ts` and `src/push-sw.js`. The
  mapping from what the player picks to what the worker applies stays in the app:
  the worker is handed the outcome, never the vocabulary.
- **Telegram Mini App**: code reads `window.Telegram.WebApp` defensively
  (optional-chaining everything). Preserve that defensiveness.

## Coding style

- Follow `.editorconfig`: 2-space indent, LF, UTF-8, trim trailing whitespace.
- TypeScript is **strict** (`tsconfig.json`): `strict`, `noImplicitOverride`,
  `noImplicitReturns`, `noFallthroughCasesInSwitch`,
  `noPropertyAccessFromIndexSignature`, plus Angular `strictTemplates`. Keep it
  compiling cleanly under these — don't loosen them.
- Match the existing import style (double quotes are common in app code; the root
  files vary). Mirror the file you're editing rather than reformatting wholesale.
- Avoid introducing new `any`. The codebase has a few deliberate `any`s at the
  backend boundary; don't expand the blast radius.

## Testing

- Specs live next to source as `*.spec.ts` (Jasmine `describe`/`it`,
  `TestBed.configureTestingModule`). Coverage is partial — services and a few
  components are tested.
- When changing a service with a spec (`game`, `games`, `game_play`, `auth`,
  components with specs), update/extend its spec.
- Run `npm test` before pushing logic changes. If Chrome isn't available, say so
  rather than skipping silently.

## CI / build / deploy

- `.github/workflows/build.yaml` builds and pushes a Docker image to Docker Hub on
  pushes to `master`/`test` and on `*.*.*` tags. **It does not run tests or build
  the app outside Docker** — a broken `npm test` won't fail CI today.
- `.github/workflows/claude-code.yml` runs Claude Code when `@claude` is mentioned in
  an issue, a comment or a review (auth: `CLAUDE_CODE_OAUTH_TOKEN` secret).
- The `Dockerfile` writes `src/assets/frontend-version.json` (vcs hash/name, commit
  & build timestamps) which the footer displays via `VersionService`.

## Git / PR conventions for agents

- Develop on the assigned feature branch; never push to `master` without explicit
  permission.
- Keep commits focused and messages descriptive.
- Open PRs as **drafts** by default.
- Don't commit secrets or real environment values. `assets/env.js` is runtime-
  generated; treat `environment.development.ts` host IPs as local-only.

## Gotchas

- `ng test` requires a browser; CI does not catch test breakage — verify locally.
- Auth gating is duplicated knowledge: protected routes exist both in the backend
  and in `HttpAdapter.isProtectedUrl`. Keep them in sync.
- User-facing strings are Russian; don't accidentally introduce English copy.
- **Comments and doc comments are English**, in contrast to the user-facing
  strings around them.
- `game_play.component.ts` is large (~700 lines) — read it fully before editing.
