import { faChartSimple, faTable, type IconDefinition } from '@fortawesome/free-solid-svg-icons';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { BoxScore, BoxScoreTable, Game, GameSide, LeagueId, StatGroup } from '../../shared/types.ts';
import { ApiError, useBoxScore, useMeta } from './api.ts';
import { Dialog, ErrorMessage, Message, Skeleton, Tabs, TeamLogo } from './ui.tsx';

export function BoxScoreDialog({ game, onClose }: { game: Game; onClose: () => void }) {
  return (
    <GameDialog title="Box score" icon={faTable} className="max-w-3xl" game={game} onClose={onClose}>
      {(box) => (box.away.tables.length || box.home.tables.length ? <PlayerStats box={box} league={game.league} /> : null)}
    </GameDialog>
  );
}

export function TeamStatsDialog({ game, onClose }: { game: Game; onClose: () => void }) {
  const { teams } = useMeta();
  const colorOf = (side: GameSide) =>
    teams.find((t) => t.league === game.league && t.id === side.teamId)?.color ?? 'var(--color-muted)';
  const colors = { away: colorOf(game.away), home: colorOf(game.home) };
  return (
    <GameDialog title="Team stats" icon={faChartSimple} className="max-w-xl" game={game} colors={colors} onClose={onClose}>
      {(box) => (box.stats.length ? <TeamStats groups={box.stats} game={game} colors={colors} /> : null)}
    </GameDialog>
  );
}

interface Colors {
  away: string;
  home: string;
}

/** Lightened as needed, because many teams are navy or black. */
const barColor = (color: string) => ({ backgroundColor: `oklch(from ${color} max(l, 0.6) c h)` });

/** `children` returns null when the game has nothing to show. */
function GameDialog({ title, icon, className, game, colors, onClose, children }: {
  title: string; icon: IconDefinition; className: string; game: Game; colors?: Colors; onClose: () => void; children: (box: BoxScore) => ReactNode;
}) {
  const { data, error, refetch } = useBoxScore(game);
  const content = data && children(data);
  return (
    <Dialog
      title={title}
      status={game.detail || (game.state === 'live' ? 'Live' : 'Final')}
      live={game.state === 'live'}
      className={className}
      onClose={onClose}
    >
      <div className="grid grid-cols-2 gap-px border-y border-line bg-line">
        <TeamScore side={game.away} color={colors?.away} />
        <TeamScore side={game.home} color={colors?.home} />
      </div>
      {content ?? (
        <div className="overflow-y-auto p-4">
          {data || (error instanceof ApiError && error.status === 404) ? (
            <Message icon={icon} title={`No ${title.toLowerCase()}`}>
              <p>Statistics have not been published for this game.</p>
            </Message>
          ) : error ? (
            <ErrorMessage error={error} retry={refetch} />
          ) : (
            <Skeleton rows={4} className="h-20" />
          )}
        </div>
      )}
    </Dialog>
  );
}

function TeamScore({ side, color }: { side: GameSide; color?: string }) {
  return (
    <div className="relative flex min-w-0 items-center gap-2.5 bg-surface px-4 py-2.5">
      <TeamLogo src={side.logo} abbr={side.abbr} />
      <span className="min-w-0 flex-1 truncate font-semibold">{side.name}</span>
      <span className="condensed text-2xl font-bold tabular-nums">{side.score}</span>
      {color && <span className="absolute inset-x-0 bottom-0 h-0.5 bg-volt-soft" style={barColor(color)} />}
    </div>
  );
}

function PlayerStats({ box, league }: { box: BoxScore; league: LeagueId }) {
  const items = (['away', 'home'] as const).filter((s) => box[s].tables.length).map((s) => ({ id: s, label: box[s].name }));
  const [choice, setChoice] = useState<'away' | 'home'>('away');
  const tab = items.some((i) => i.id === choice) ? choice : items[0]!.id;
  return (
    <>
      <div className="shrink-0 border-b border-line">
        <Tabs label="Statistics" items={items} value={tab} onChange={setChoice} />
      </div>
      <div key={tab} className="screen-in min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain py-4">
        {box[tab].tables.map((table, i) => <PlayerTable key={table.title ?? i} table={table} league={league} />)}
      </div>
    </>
  );
}

function PlayerTable({ table, league }: { table: BoxScoreTable; league: LeagueId }) {
  const nameCell = 'sticky left-0 z-10 bg-surface py-0 pr-3 pl-4 text-left';
  return (
    <section>
      {table.title && <h3 className="mb-1 px-4 text-sm font-semibold">{table.title}</h3>}
      <div className="overflow-x-auto">
        <table className="w-full text-sm whitespace-nowrap tabular-nums">
          <thead className="text-xs text-muted">
            <tr>
              <th className={`${nameCell} h-8 font-medium`}>Player</th>
              {table.columns.map((c, i) => <th key={i} className="px-2 text-right font-medium last:pr-4">{c}</th>)}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, i) => (
              <tr key={row.id ?? i} className="border-t border-line">
                <th className={`${nameCell} font-medium`}>
                  <span className="flex h-10 max-w-40 items-center gap-1.5 sm:max-w-56">
                    {row.id ? (
                      <Link to={`/player/${league}/${row.id}`} className="flex h-full min-w-0 items-center -outline-offset-2 hover:underline">
                        <span className="truncate">{row.name}</span>
                      </Link>
                    ) : (
                      <span className="truncate">{row.name}</span>
                    )}
                    {row.position && <span className="text-xs text-muted">{row.position}</span>}
                  </span>
                </th>
                {row.values.map((v, j) => <td key={j} className="px-2 text-right last:pr-4">{v}</td>)}
              </tr>
            ))}
          </tbody>
          {table.totals && (
            <tfoot>
              <tr className="border-t border-line font-semibold">
                <th className={`${nameCell} h-10`}>Total</th>
                {table.totals.map((v, i) => <td key={i} className="px-2 text-right last:pr-4">{v}</td>)}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {table.didNotPlay.length > 0 && (
        <p className="border-t border-line px-4 pt-3 text-xs text-muted">Did not play: {table.didNotPlay.join(', ')}</p>
      )}
    </section>
  );
}

function TeamStats({ groups, game, colors }: { groups: StatGroup[]; game: Game; colors: Colors }) {
  return (
    <div className="screen-in relative min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain px-4 py-4">
      {groups.map((group) => (
        <section key={group.title}>
          <h3 className="mb-1 text-sm font-semibold text-muted">{group.title}</h3>
          <table className="w-full table-fixed tabular-nums">
            <colgroup>
              <col className="w-1/4" />
              <col />
              <col className="w-1/4" />
            </colgroup>
            <thead className="sr-only">
              <tr>
                <th>{game.away.name}</th>
                <th>Statistic</th>
                <th>{game.home.name}</th>
              </tr>
            </thead>
            {group.rows.map((row) => {
              const value = row.sub ? 'text-sm text-muted' : 'condensed pt-2.5 text-lg font-bold';
              return (
                <tbody key={row.label}>
                  <tr>
                    <td className={`${value} text-left`}>{row.away}</td>
                    <th className={row.sub ? 'py-0.5 text-[13px] font-normal text-muted' : 'pt-2.5 text-sm font-semibold'}>{row.label}</th>
                    <td className={`${value} text-right`}>{row.home}</td>
                  </tr>
                  {!row.sub && (
                    <tr aria-hidden>
                      <td colSpan={3} className="pt-1 pb-1.5">
                        <Comparison share={row.awayShare} colors={colors} />
                      </td>
                    </tr>
                  )}
                </tbody>
              );
            })}
          </table>
        </section>
      ))}
    </div>
  );
}

function Comparison({ share, colors }: { share: number | null; colors: Colors }) {
  if (share === null) return <div className="h-1.5 rounded-full bg-raised" />;
  const part = (size: number, color: string) =>
    size > 0 && <div className="rounded-full bg-volt-soft transition-[flex-grow] duration-500" style={{ flex: `${size} 0 0%`, ...barColor(color) }} />;
  return (
    <div className="flex h-1.5 gap-1">
      {part(share, colors.away)}
      {part(1 - share, colors.home)}
    </div>
  );
}
