import {TestBed} from '@angular/core/testing';

import {GameChartPartComponent} from './game_chart.part.component';
import {
  FullGame,
  GameStat,
  Level,
  LevelTime,
  Player,
  Scenario,
  Team,
  TimeHint,
} from "../domain/game.models";

const AUTHOR = new Player('author', 1, true);
const START = '2024-01-01T12:00:00Z';

function level(numberInGame: number, hintMinutes: number[]): Level {
  const hints = hintMinutes.map(m => new TimeHint(m, []));
  return new Level(numberInGame + 1, `lvl-${numberInGame}`, AUTHOR, new Scenario(`s-${numberInGame}`, hints, []), 1, numberInGame);
}

function game(levels: Level[]): FullGame {
  return new FullGame(1, AUTHOR, 'Game', 'complete', START, levels);
}

function team(id: number, name: string): Team {
  return new Team(id, name, new Player(`cap-${id}`, id, true), null);
}

/** Minutes after START. */
function at(minutes: number): Date {
  return new Date(Date.parse(START) + minutes * 60_000);
}

/** Levels entered at these minutes one after another; the last one is left at the finish, if any. */
function levelTimes(t: Team, starts: number[], finish: number | null = null): LevelTime[] {
  return starts.map((start, i) => {
    const left = i + 1 < starts.length ? starts[i + 1] : finish;
    return new LevelTime(i, game([]), t, i, `lvl-${i}`, at(start), left === null ? null : at(left));
  });
}

function stat(entries: Record<string, LevelTime[]>): GameStat {
  return new GameStat(entries as unknown as Map<number, LevelTime[]>);
}

function makeComponent(): GameChartPartComponent {
  return TestBed.configureTestingModule({imports: [GameChartPartComponent]})
    .createComponent(GameChartPartComponent).componentInstance;
}

describe('GameChartPartComponent', () => {
  it('reports no data when stat is empty', () => {
    const c = makeComponent();
    c.stat = undefined;
    c.levels = [];
    expect(c.hasData()).toBeFalse();
  });

  it('builds one series per team plus integer level ticks', () => {
    const a = team(1, 'Alpha');
    const b = team(2, 'Bravo');
    const c = makeComponent();
    c.levels = [level(0, [0, 30]), level(1, [0]), level(2, [0])];
    c.gameStartAt = START;
    c.stat = stat({
      '1': levelTimes(a, [0, 20, 50]),
      '2': levelTimes(b, [0, 40]),
    });

    const model = c.model;
    expect(model.hasData).toBeTrue();
    expect(model.series.map(s => s.teamName)).toEqual(['Alpha', 'Bravo']);
    // Highest level reached is number 2 -> displayed level 3.
    expect(model.yTicks.map(t => t.label)).toEqual(['1', '2', '3']);
    // Distinct colours per team.
    expect(model.series[0].color).not.toBe(model.series[1].color);
  });

  it('places x gridlines on round clock times anchored at start_at', () => {
    const a = team(1, 'Alpha');
    // Game starts at a ragged minute; ~3h span ticks on half hours.
    const startAt = '2024-01-01T09:37:00';
    const start = Date.parse(startAt);
    const c = makeComponent();
    c.levels = [level(0, [0]), level(1, [0])];
    c.gameStartAt = startAt;
    c.stat = stat({
      '1': [
        new LevelTime(0, game([]), a, 0, 'lvl-0', new Date(start), new Date(start + 190 * 60_000)),
        new LevelTime(1, game([]), a, 1, 'lvl-1', new Date(start + 190 * 60_000), null),
      ],
    });

    const labels = c.model.xTicks.map(t => t.label);
    // First tick is the next round clock time after 09:37, then every half hour.
    expect(labels[0]).toBe('10:00');
    expect(labels.slice(0, 3)).toEqual(['10:00', '10:30', '11:00']);
  });

  it('ignores the minute-0 prompt when drawing hint stairs', () => {
    const a = team(1, 'Alpha');
    // Level 0 has a prompt at 0 and a real hint at 10 min; team stays 30 min.
    const withHint = makeComponent();
    withHint.levels = [level(0, [0, 10]), level(1, [0])];
    withHint.gameStartAt = START;
    withHint.stat = stat({'1': levelTimes(a, [0, 30])});

    const noHint = makeComponent();
    noHint.levels = [level(0, [0]), level(1, [0])];
    noHint.gameStartAt = START;
    noHint.stat = stat({'1': levelTimes(a, [0, 30])});

    // The extra (minute-10) hint adds two stair vertices; the minute-0 one does not.
    const segments = (d: string) => d.split(/(?=[ML])/).length;
    expect(segments(withHint.model.series[0].d)).toBe(segments(noHint.model.series[0].d) + 2);
  });

  it('records level spans and fired hints for the hover tooltip', () => {
    const a = team(1, 'Alpha');
    const c = makeComponent();
    // Level 0 has a real hint at 10 min; team spends 30 min there, then moves on.
    c.levels = [level(0, [0, 10]), level(1, [0])];
    c.gameStartAt = START;
    c.stat = stat({
      '1': levelTimes(a, [0, 30]),
    });

    const spans = c.model.series[0].spans;
    expect(spans[0].level).toBe(1);
    expect(spans[0].startMin).toBe(0);
    expect(spans[0].endMin).toBe(30);
    expect(spans[0].firedHints.length).toBe(1);
    expect(spans[0].firedHints[0].minute).toBe(10);
    expect(spans[0].firedHints[0].atMin).toBe(10);
    // Last span (level 2) has no exit time and no fired hints.
    expect(spans[1].level).toBe(2);
    expect(spans[1].endMin).toBeUndefined();
  });

  it('draws the finish as a step above the last level', () => {
    const c = makeComponent();
    c.levels = [level(0, [0]), level(1, [0, 10])];
    c.gameStartAt = START;
    c.stat = stat({'1': levelTimes(team(1, 'Alpha'), [0, 30], 50)});

    const model = c.model;
    expect(model.yTicks.map(t => t.label)).toEqual(['1', '2', '3']);
    const [, last, finish] = model.series[0].spans;
    expect([last.level, last.startMin, last.endMin]).toEqual([2, 30, 50]);
    expect(last.firedHints.length).toBe(1);
    expect([finish.level, finish.startMin, finish.endMin]).toEqual([3, 50, undefined]);
  });

  it('isolates / multi-selects / clears teams from the legend', () => {
    const a = team(1, 'Alpha');
    const b = team(2, 'Bravo');
    const c = team(3, 'Charlie');
    const cmp = makeComponent();
    cmp.levels = [level(0, [0]), level(1, [0])];
    cmp.gameStartAt = START;
    cmp.stat = stat({
      '1': levelTimes(a, [0, 10]),
      '2': levelTimes(b, [0, 20]),
      '3': levelTimes(c, [0, 30]),
    });

    // No selection: everything visible.
    expect([1, 2, 3].every(id => cmp.isVisible(id))).toBeTrue();
    expect(cmp.hasSelection()).toBeFalse();

    // Plain click isolates one team.
    cmp.onLegendClick(1, new MouseEvent('click'));
    expect(cmp.isVisible(1)).toBeTrue();
    expect(cmp.isVisible(2)).toBeFalse();
    expect(cmp.isVisible(3)).toBeFalse();

    // Ctrl+click adds a second team.
    cmp.onLegendClick(3, new MouseEvent('click', {ctrlKey: true}));
    expect(cmp.isVisible(1)).toBeTrue();
    expect(cmp.isVisible(3)).toBeTrue();
    expect(cmp.isVisible(2)).toBeFalse();

    // Ctrl+click an active team removes it again.
    cmp.onLegendClick(3, new MouseEvent('click', {ctrlKey: true}));
    expect(cmp.isVisible(3)).toBeFalse();

    // Plain click on the (now sole) selected team clears the filter -> all shown.
    cmp.onLegendClick(1, new MouseEvent('click'));
    expect(cmp.hasSelection()).toBeFalse();
    expect([1, 2, 3].every(id => cmp.isVisible(id))).toBeTrue();
  });

  it('drops hints the team never reached before leveling up', () => {
    const a = team(1, 'Alpha');
    // Hint scheduled at 40 min but the team solves the level after 20 min.
    const c = makeComponent();
    c.levels = [level(0, [0, 40]), level(1, [0])];
    c.gameStartAt = START;
    c.stat = stat({'1': levelTimes(a, [0, 20])});

    const noHint = makeComponent();
    noHint.levels = [level(0, [0]), level(1, [0])];
    noHint.gameStartAt = START;
    noHint.stat = stat({'1': levelTimes(a, [0, 20])});

    expect(c.model.series[0].d).toBe(noHint.model.series[0].d);
  });
});
