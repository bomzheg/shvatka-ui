import {ComponentFixture, TestBed} from '@angular/core/testing';
import {provideHttpClient} from '@angular/common/http';
import {provideRouter} from '@angular/router';

import {GameLogPartComponent} from './game_log.part.component';
import {
  BonusEvent,
  BonusSource,
  FullGame,
  GameStat,
  KeyTime,
  KeyType,
  LevelTime,
  Player,
  Team,
} from "../domain/game.models";
import {AppIcon} from "../ui/icons";

const AUTHOR = new Player('author', 1, true);
const START = '2024-01-01T12:00:00Z';
const GAME = new FullGame(1, AUTHOR, 'Game', 'complete', START, []);

/** Minutes after START. */
function at(minutes: number): Date {
  return new Date(Date.parse(START) + minutes * 60_000);
}

function team(id: number, name: string): Team {
  return new Team(id, name, new Player(`cap-${id}`, id, true), null);
}

/** Levels entered at these minutes one after another; the last one is left at the finish, if any. */
function levelTimes(t: Team, starts: number[], finish: number | null = null): LevelTime[] {
  return starts.map((start, i) => {
    const left = i + 1 < starts.length ? starts[i + 1] : finish;
    return new LevelTime(i, GAME, t, i, null, at(start), left === null ? null : at(left));
  });
}

function bonus(minutes: number, levelNumber: number | null, atMinutes = 1): BonusEvent {
  return new BonusEvent(
    at(atMinutes).toISOString(),
    {id: 'e1', bonus_minutes: minutes},
    BonusSource.key,
    'SHBONUS',
    null,
    levelNumber,
  );
}

function stat(
  levelTimes: Record<string, LevelTime[]>,
  bonuses: Record<string, BonusEvent[]> = {},
): GameStat {
  return new GameStat(
    levelTimes as unknown as Map<number, LevelTime[]>,
    bonuses as unknown as Map<number, BonusEvent[]>,
  );
}

function makeComponent(): GameLogPartComponent {
  return TestBed.configureTestingModule({imports: [GameLogPartComponent]})
    .createComponent(GameLogPartComponent).componentInstance;
}

describe('GameLogPartComponent bonuses', () => {
  const gryffindor = team(1, 'Gryffindor');
  const slytherin = team(2, 'Slytherin');

  /** Gryffindor: level 0 took 20 min, level 1 took 10 min, finished at 30. */
  function singleTeamStat(bonuses: BonusEvent[] = []): GameStat {
    return stat(
      {
        1: levelTimes(gryffindor, [0, 20], 30),
      },
      bonuses.length ? {1: bonuses} : {},
    );
  }

  function componentWith(bonuses: BonusEvent[] = []): GameLogPartComponent {
    const component = makeComponent();
    component.gameStartAt = START;
    component.isCompleted = true;
    component.stat = singleTeamStat(bonuses);
    return component;
  }

  it('shows raw times by default', () => {
    const component = componentWith([bonus(5, 0)]);
    expect(component.timeMode).toBe('raw');
    expect(component.durationCell(component.pivotData[0], 0)).toBe('00:20:00');
  });

  it('hides the mode switch and total column when there are no bonuses', () => {
    const component = componentWith();
    expect(component.hasAnyBonus()).toBeFalse();
    expect(component.showTotalColumn()).toBeFalse();
  });

  it('subtracts a bonus from the level duration', () => {
    const component = componentWith([bonus(5, 0)]);
    component.setTimeMode('adjusted');
    expect(component.durationCell(component.pivotData[0], 0)).toBe('00:15:00');
  });

  it('adds a penalty to the level duration', () => {
    const component = componentWith([bonus(-5, 0)]);
    component.setTimeMode('adjusted');
    expect(component.durationCell(component.pivotData[0], 0)).toBe('00:25:00');
  });

  it('sums a bonus and a penalty on the same level', () => {
    const component = componentWith([bonus(5, 0), bonus(-3, 0)]);
    component.setTimeMode('adjusted');
    expect(component.durationCell(component.pivotData[0], 0)).toBe('00:18:00');
  });

  it('keeps a duration negative when the bonus exceeds it', () => {
    const component = componentWith([bonus(15, 1)]);
    component.setTimeMode('adjusted');
    expect(component.durationCell(component.pivotData[0], 1)).toBe('-00:05:00');
  });

  it('renders the arithmetic in expression mode', () => {
    const component = componentWith([bonus(5, 0), bonus(-3, 0)]);
    component.setTimeMode('expression');
    expect(component.durationCell(component.pivotData[0], 0)).toBe('00:20:00-00:05:00+00:03:00');
  });

  it('folds many bonuses into one bonus and one penalty term', () => {
    const component = componentWith([
      bonus(3, 0),
      bonus(-2, 0),
      bonus(10, 0),
      bonus(-2, 0),
      bonus(2, 0),
    ]);
    component.setTimeMode('expression');
    // 15 minutes of bonus, 4 of penalty — three parts, not six
    expect(component.durationCell(component.pivotData[0], 0)).toBe('00:20:00-00:15:00+00:04:00');
  });

  it('drops the penalty term when there are only bonuses', () => {
    const component = componentWith([bonus(3, 0), bonus(2, 0)]);
    component.setTimeMode('expression');
    expect(component.durationCell(component.pivotData[0], 0)).toBe('00:20:00-00:05:00');
  });

  it('drops the bonus term when there are only penalties', () => {
    const component = componentWith([bonus(-3, 0), bonus(-2, 0)]);
    component.setTimeMode('expression');
    expect(component.durationCell(component.pivotData[0], 0)).toBe('00:20:00+00:05:00');
  });

  it('cycles one cell through grouped, collapsed, full', () => {
    const component = componentWith([bonus(3, 0), bonus(10, 0), bonus(-2, 0)]);
    component.setTimeMode('expression');
    const row = () => component.pivotData[0];
    const key = component.cellKey(row(), 'dur', 0);
    expect(component.durationCell(row(), 0)).toBe('00:20:00-00:13:00+00:02:00');

    component.onExpressionCellClick(key);
    // 20 minutes minus a net 11 minutes of bonus
    expect(component.durationCell(row(), 0)).toBe('00:09:00');

    component.onExpressionCellClick(key);
    expect(component.durationCell(row(), 0)).toBe('00:20:00-00:03:00-00:10:00+00:02:00');

    component.onExpressionCellClick(key);
    expect(component.durationCell(row(), 0)).toBe('00:20:00-00:13:00+00:02:00');
  });

  it('leaves the other cells alone when one is clicked', () => {
    const component = componentWith([bonus(5, 0), bonus(3, 1)]);
    component.setTimeMode('expression');
    const row = () => component.pivotData[0];
    component.onExpressionCellClick(component.cellKey(row(), 'dur', 0));

    expect(component.durationCell(row(), 0)).toBe('00:15:00');
    // level 1 and the same level in the other table keep the table-wide detail
    expect(component.durationCell(row(), 1)).toBe('00:10:00-00:03:00');
    expect(component.absoluteCell(row(), 0)).toContain('-00:05:00');
    expect(component.expressionDetail).toBe('grouped');
  });

  it('the table-wide buttons reset per-cell overrides', () => {
    const component = componentWith([bonus(5, 0)]);
    component.setTimeMode('expression');
    const row = () => component.pivotData[0];
    const key = component.cellKey(row(), 'dur', 0);
    component.onExpressionCellClick(key);
    expect(component.detailOf(key)).toBe('collapsed');

    component.setExpressionDetail('full');
    expect(component.detailOf(key)).toBe('full');
    expect(component.durationCell(row(), 0)).toBe('00:20:00-00:05:00');
  });

  it('the table-wide buttons drive every cell at once', () => {
    const component = componentWith([bonus(5, 0), bonus(3, 1)]);
    component.setTimeMode('expression');
    const row = () => component.pivotData[0];
    component.setExpressionDetail('collapsed');
    expect(component.durationCell(row(), 0)).toBe('00:15:00');
    expect(component.durationCell(row(), 1)).toBe('00:07:00');
  });

  it('groups the total the same way, so a long game stays three parts', () => {
    const component = componentWith([bonus(5, 0), bonus(3, 1), bonus(-2, 0), bonus(-1, 1)]);
    component.setTimeMode('expression');
    expect(component.totalCell(component.pivotData[0], 'dur')).toBe('00:30:00-00:08:00+00:03:00');
  });

  it('only treats cells as clickable in expression mode', () => {
    const component = componentWith([bonus(5, 0)]);
    const key = component.cellKey(component.pivotData[0], 'dur', 0);
    expect(component.isExpressionCell()).toBeFalse();
    component.onExpressionCellClick(key);
    expect(component.detailOf(key)).toBe('grouped');

    component.setTimeMode('expression');
    expect(component.isExpressionCell()).toBeTrue();
    component.onExpressionCellClick(key);
    expect(component.detailOf(key)).toBe('collapsed');
  });

  it('leaves untouched levels alone in expression mode', () => {
    const component = componentWith([bonus(5, 0)]);
    component.setTimeMode('expression');
    expect(component.durationCell(component.pivotData[0], 1)).toBe('00:10:00');
  });

  it('applies bonuses cumulatively to the wall-clock table', () => {
    const component = componentWith([bonus(5, 0), bonus(3, 1)]);
    const row = component.pivotData[0];
    const rawLevel1 = component.absoluteCell(row, 1);
    component.setTimeMode('adjusted');
    // level 0's closing shifts by its own bonus only, level 1's by both
    expect(component.comparableAbsoluteMs(row, 0)).toBe(
      (row.absoluteTimeMs.get(0) ?? 0) - 5 * 60_000,
    );
    expect(component.comparableAbsoluteMs(row, 1)).toBe(
      (row.absoluteTimeMs.get(1) ?? 0) - 8 * 60_000,
    );
    expect(component.absoluteCell(row, 1)).not.toBe(rawLevel1);
  });

  it('counts a bonus without a level towards the total only', () => {
    const component = componentWith([bonus(5, 0), bonus(7, null)]);
    const row = component.pivotData[0];
    expect(row.bonusMs.get(0)).toBe(5 * 60_000);
    expect(row.totalBonusMs).toBe(12 * 60_000);
    component.setTimeMode('adjusted');
    // 30 minutes of game in total, minus 12 minutes of bonuses
    expect(component.totalCell(row, 'dur')).toBe('00:18:00');
  });

  it('counts a bonus of a game key towards the total only, named as the game\'s', () => {
    const gameKey = new BonusEvent(
      at(25).toISOString(),
      {id: 'e2', bonus_minutes: 3},
      BonusSource.game_key,
      'SHGAME',
      null,
      null,
    );
    const component = componentWith([bonus(5, 0), gameKey]);
    const row = component.pivotData[0];
    expect(row.bonusMs.get(1)).toBeUndefined();
    expect(row.totalBonusMs).toBe(8 * 60_000);
    expect(component.cellTitle([gameKey])).toContain('ключ игры SHGAME');
    expect(component.cellTitle([bonus(5, 0)])).toContain('(ключ SHBONUS)');
  });

  it('shows a game key in the key log as a correct bonus key', () => {
    const component = makeComponent();
    const key = new KeyTime(
      'SHGAME', KeyType.game_bonus, false, at(25).toISOString(), 1, AUTHOR, gryffindor,
    );
    expect(component.keyTypeIcon(key)).toBe(AppIcon.bonus);
    expect(component.keyTypeClass(key)).toBe('key-type-correct');
  });

  it('shows the total column only outside raw mode', () => {
    const component = componentWith([bonus(5, 0)]);
    expect(component.showTotalColumn()).toBeFalse();
    component.setTimeMode('adjusted');
    expect(component.showTotalColumn()).toBeTrue();
  });

  it('lets bonuses change who wins', () => {
    // Slytherin finishes later but got a bonus bigger than the gap
    const component = makeComponent();
    component.gameStartAt = START;
    component.isCompleted = true;
    component.stat = stat(
      {
        1: levelTimes(gryffindor, [0], 30),
        2: levelTimes(slytherin, [0], 40),
      },
      {2: [bonus(15, 0)]},
    );
    expect(component.pivotData.map(row => row.teamName)).toEqual(['Gryffindor', 'Slytherin']);

    component.setTimeMode('adjusted');
    expect(component.pivotData.map(row => row.teamName)).toEqual(['Slytherin', 'Gryffindor']);
  });

  it('describes each bonus in the cell tooltip regardless of mode', () => {
    const component = componentWith([bonus(5, 0)]);
    const title = component.levelCellTitle(component.pivotData[0], 0);
    expect(title).toContain('бонус 5 мин.');
    expect(title).toContain('SHBONUS');
  });

  it('lists teams with bonuses on the bonuses tab', () => {
    const component = componentWith([bonus(5, 0)]);
    expect(component.bonusRows().map(row => row.teamName)).toEqual(['Gryffindor']);
    expect(component.showBonusesTab()).toBeFalse();
    component.setCompletedTab('bonuses');
    expect(component.showBonusesTab()).toBeTrue();
    expect(component.showPivotTable()).toBeFalse();
  });
});

describe('GameLogPartComponent bonuses rendering', () => {
  const gryffindor = team(1, 'Gryffindor');

  function renderWith(bonuses: BonusEvent[]): ComponentFixture<GameLogPartComponent> {
    const fixture = TestBed.configureTestingModule({
      imports: [GameLogPartComponent],
      providers: [provideHttpClient(), provideRouter([])],
    }).createComponent(GameLogPartComponent);
    fixture.componentInstance.gameStartAt = START;
    fixture.componentInstance.isCompleted = true;
    fixture.componentInstance.statDetailsOpen = true;
    fixture.componentInstance.stat = stat(
      {1: levelTimes(gryffindor, [0, 20], 30)},
      bonuses.length ? {1: bonuses} : {},
    );
    fixture.detectChanges();
    return fixture;
  }

  /** Cells of the time-on-level table — the second pivot. */
  function durationCells(fixture: ComponentFixture<GameLogPartComponent>): string[] {
    const tables = fixture.nativeElement.querySelectorAll('.pivot-table');
    const cells = tables[tables.length - 1].querySelectorAll('tbody td:not(.team-name-cell)');
    return [...cells].map((cell: Element) => (cell.textContent ?? '').trim());
  }

  it('renders no mode switch when the game had no bonuses', () => {
    const fixture = renderWith([]);
    expect(fixture.nativeElement.querySelector('.time-mode-btn')).toBeNull();
    expect(durationCells(fixture)).toEqual(['00:20:00', '00:10:00']);
  });

  it('renders the mode switch and marks the selected mode active', () => {
    const fixture = renderWith([bonus(5, 0)]);
    const buttons = fixture.nativeElement.querySelectorAll('.time-mode-btn');
    expect(buttons.length).toBe(3);
    expect(buttons[0].classList).toContain('stat-tab-active');
    expect(buttons[1].classList).not.toContain('stat-tab-active');

    buttons[1].click();
    fixture.detectChanges();
    expect(buttons[0].classList).not.toContain('stat-tab-active');
    expect(buttons[1].classList).toContain('stat-tab-active');
  });

  it('updates the cells and adds the total column when switching mode', () => {
    const fixture = renderWith([bonus(5, 0)]);
    expect(durationCells(fixture)).toEqual(['00:20:00', '00:10:00']);

    fixture.nativeElement.querySelectorAll('.time-mode-btn')[1].click();
    fixture.detectChanges();
    // the third cell is the total column: 30 minutes of game minus a 5 minute bonus
    expect(durationCells(fixture)).toEqual(['00:15:00', '00:10:00', '00:25:00']);
    expect(fixture.nativeElement.querySelector('.total-cell')).not.toBeNull();
  });

  it('marks a bonus cell so it stands out', () => {
    const fixture = renderWith([bonus(-5, 0)]);
    const tables = fixture.nativeElement.querySelectorAll('.pivot-table');
    const cell = tables[tables.length - 1].querySelector('tbody td:not(.team-name-cell)');
    expect(cell.classList).toContain('has-penalty');
    expect(cell.getAttribute('title')).toContain('штраф 5 мин.');
  });

  it('cycles only the clicked cell', () => {
    const fixture = renderWith([bonus(3, 0), bonus(10, 0), bonus(-2, 0), bonus(4, 1)]);
    fixture.componentInstance.setTimeMode('expression');
    fixture.detectChanges();

    const cells = () => {
      const tables = fixture.nativeElement.querySelectorAll('.pivot-table');
      return [...tables[tables.length - 1].querySelectorAll('tbody td.expression-cell')];
    };
    const textAt = (i: number) => (cells()[i].textContent ?? '').trim();
    expect(textAt(0)).toBe('00:20:00-00:13:00+00:02:00');
    expect(textAt(1)).toBe('00:10:00-00:04:00');

    cells()[0].click();
    fixture.detectChanges();
    expect(textAt(0)).toBe('00:09:00');
    expect(textAt(1)).toBe('00:10:00-00:04:00');

    cells()[0].click();
    fixture.detectChanges();
    expect(textAt(0)).toBe('00:20:00-00:03:00-00:10:00+00:02:00');
    expect(textAt(1)).toBe('00:10:00-00:04:00');

    cells()[0].click();
    fixture.detectChanges();
    expect(textAt(0)).toBe('00:20:00-00:13:00+00:02:00');
  });

  it('offers table-wide detail buttons only in expression mode', () => {
    const fixture = renderWith([bonus(5, 0), bonus(3, 1)]);
    expect(fixture.nativeElement.querySelector('.detail-row')).toBeNull();

    fixture.componentInstance.setTimeMode('expression');
    fixture.detectChanges();
    const buttons = fixture.nativeElement.querySelectorAll('.detail-row .time-mode-btn');
    expect([...buttons].map((b: Element) => (b.textContent ?? '').trim()))
      .toEqual(['только итог', 'кратко', 'полностью']);

    // "полностью" expands every cell at once
    buttons[2].click();
    fixture.detectChanges();
    const tables = fixture.nativeElement.querySelectorAll('.pivot-table');
    const cells = [...tables[tables.length - 1].querySelectorAll('tbody td.expression-cell')];
    expect((cells[0].textContent ?? '').trim()).toBe('00:20:00-00:05:00');
    expect((cells[1].textContent ?? '').trim()).toBe('00:10:00-00:03:00');
    expect(buttons[2].classList).toContain('stat-tab-active');
  });

  it('marks cells clickable only while showing an expression', () => {
    const fixture = renderWith([bonus(5, 0)]);
    expect(fixture.nativeElement.querySelector('.expression-cell')).toBeNull();
    fixture.componentInstance.setTimeMode('expression');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.expression-cell')).not.toBeNull();
  });

  it('renders the bonuses tab with every event', () => {
    const fixture = renderWith([bonus(5, 0), bonus(-3, 1)]);
    fixture.componentInstance.setCompletedTab('bonuses');
    fixture.detectChanges();
    const rows = fixture.nativeElement.querySelectorAll('.pivot-table tbody tr');
    expect(rows.length).toBe(2);
    expect(rows[0].textContent).toContain('+5');
    expect(rows[1].textContent).toContain('-3');
    expect(fixture.nativeElement.querySelector('.bonus-total').textContent).toContain('00:02:00');
  });
});

describe('GameLogPartComponent finish', () => {
  const gryffindor = team(1, 'Gryffindor');
  const slytherin = team(2, 'Slytherin');

  it('puts a finished team above the one still on the last level', () => {
    const component = makeComponent();
    component.stat = stat({
      1: levelTimes(gryffindor, [0, 10]),
      2: levelTimes(slytherin, [0, 20], 30),
    });

    expect(component.sortedStatEntries.map(([teamId]) => teamId)).toEqual(['2', '1']);
    expect(component.pivotData.map(row => row.teamName)).toEqual(['Slytherin', 'Gryffindor']);
    const [finished, playing] = component.sortedStatEntries.map(([, times]) => times);
    expect(component.getCurrentLevelLabel(finished)).toBe('финиш');
    expect(component.getLevelStartedAtTitle(finished)).toContain('Команда финишировала');
    expect(component.getCurrentLevelLabel(playing)).toBe('2');
    expect(component.getLevelStartedAtTitle(playing)).toContain('Уровень начался');
  });

  it('gives no time to a level the team never left', () => {
    const component = makeComponent();
    component.stat = stat({1: levelTimes(gryffindor, [0, 10])});

    expect(component.allLevelNumbers).toEqual([0]);
  });

  it('sums the visits to one level of a routed game', () => {
    const visit = (id: number, level: number, start: number, left: number) =>
      new LevelTime(id, GAME, gryffindor, level, null, at(start), at(left));
    const component = makeComponent();
    component.stat = stat({
      1: [visit(1, 0, 0, 10), visit(2, 2, 10, 25), visit(3, 0, 25, 30), visit(4, 2, 30, 35)],
    });

    const row = component.pivotData[0];
    expect(row.durations.get(0)).toBe('00:15:00');
    expect(row.durations.get(2)).toBe('00:20:00');
    expect(row.finishMs).toBe(at(35).getTime());
  });
});
