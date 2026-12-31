import { faCaretDown, faCaretUp, faRankingStar } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useState } from 'react';
import { Link } from 'react-router';
import type { LeagueId, Poll, StandingRow } from '../../../shared/types.ts';
import { teamKey, useSettings, useStandings } from '../api.ts';
import { conferenceName, divisionName } from '../format.ts';
import { useLeagueSelection } from '../leagueTabs.tsx';
import { ErrorMessage, Message, Page, ScreenHeader, Skeleton, Tabs, TeamLogo } from '../ui.tsx';

export function Standings() {
  const { league, conference, tabs } = useLeagueSelection('standings');
  return (
    <>
      <ScreenHeader title="Standings">{tabs}</ScreenHeader>
      <Page key={`${league}-${conference}`}>
        {league && league !== 'favorites' ? (
          <LeagueStandings league={league} conference={conference} />
        ) : (
          <Message icon={faRankingStar} title="All leagues are hidden">
            <p>Turn a league back on in Settings to see its standings.</p>
          </Message>
        )}
      </Page>
    </>
  );
}

function LeagueStandings({ league, conference }: { league: LeagueId; conference: string | null }) {
  // A full Division I table would mean little, so "All" shows the poll as well.
  const { data, error, refetch } = useStandings(league, conference === 'all' || conference === 'top25');
  if (!data) return error ? <ErrorMessage error={error} retry={refetch} /> : <Skeleton rows={2} className="h-72" />;
  if (data.kind === 'poll') return <PollTable league={league} poll={data.poll} />;
  if (!data.rows.length) {
    return (
      <Message icon={faRankingStar} title="No standings yet">
        <p>They will appear once the season is under way.</p>
      </Message>
    );
  }
  return conference ? (
    <ConferenceStandings league={league} rows={data.rows.filter((r) => r.team.conference === conference)} />
  ) : (
    <ProStandings league={league} rows={data.rows} />
  );
}

type View = 'division' | 'conference' | 'league';
const chosenViews = new Map<LeagueId, View>();

function ProStandings({ league, rows }: { league: LeagueId; rows: StandingRow[] }) {
  const [view, setView] = useState<View>(chosenViews.get(league) ?? (league === 'nba' ? 'conference' : 'division'));
  const groupOf = (r: StandingRow) =>
    view === 'league' ? 'Overall' : view === 'conference' ? conferenceName(r.team.conference) : divisionName(r.team.division ?? r.team.conference);
  const sorted = [...rows].sort((a, b) => a.team.conference.localeCompare(b.team.conference) || (a.team.division ?? '').localeCompare(b.team.division ?? ''));
  const groups = Map.groupBy(sorted, groupOf);
  return (
    <>
      <div className="-mx-1 mb-4">
        <Tabs
          variant="pill"
          label="Group by"
          items={[
            { id: 'division', label: 'Division' },
            { id: 'conference', label: league === 'mlb' ? 'League' : 'Conference' },
            { id: 'league', label: league === 'mlb' ? 'All of MLB' : 'Overall' },
          ]}
          value={view}
          onChange={(v) => {
            chosenViews.set(league, v);
            setView(v);
          }}
        />
      </div>
      <div className={`grid gap-5 ${view === 'league' ? '' : 'lg:grid-cols-2'}`}>
        {[...groups].map(([name, list]) => (
          <Table key={name} title={name} league={league} rows={list} />
        ))}
      </div>
    </>
  );
}

function ConferenceStandings({ league, rows }: { league: LeagueId; rows: StandingRow[] }) {
  const groups = Map.groupBy(
    [...rows].sort((a, b) => (a.team.division ?? '').localeCompare(b.team.division ?? '')),
    (r) => r.team.division ?? conferenceName(r.team.conference),
  );
  return (
    <div className="space-y-5">
      {[...groups].map(([name, list]) => (
        <Table key={name} title={name} league={league} rows={list} college />
      ))}
    </div>
  );
}

const recordPct = (record: string | null) => {
  const [w = 0, l = 0, t = 0] = (record ?? '').split('-').map(Number);
  return w + l + t ? (w + t / 2) / (w + l + t) : -1;
};

interface Column {
  label: string;
  title: string;
  /** Hidden on narrow screens. */
  wide?: boolean;
  strong?: boolean;
  value: (row: StandingRow, leader: StandingRow) => string | number;
}

const pct = (n: number) => n.toFixed(3).replace(/^0/, '');
const W: Column = { label: 'W', title: 'Wins', value: (r) => r.wins };
const L: Column = { label: 'L', title: 'Losses', value: (r) => r.losses };
const PCT: Column = { label: 'PCT', title: 'Win percentage', strong: true, value: (r) => pct(r.pct) };
const GB: Column = {
  label: 'GB',
  title: 'Games back',
  value: (r, first) => {
    const back = (first.wins - r.wins + (r.losses - first.losses)) / 2;
    return back === 0 ? '-' : back;
  },
};
const DIFF: Column = {
  label: 'DIFF',
  title: 'Scoring margin',
  wide: true,
  value: (r) => {
    if (r.scored === null || r.allowed === null) return '-';
    const diff = r.scored - r.allowed;
    const text = Number.isInteger(diff) ? String(diff) : diff.toFixed(1);
    return diff > 0 ? `+${text}` : text;
  },
};
const STRK: Column = { label: 'STRK', title: 'Streak', wide: true, value: (r) => r.streak ?? '-' };
const CONF: Column = { label: 'CONF', title: 'Conference record', value: (r) => r.confRecord ?? '-' };

function columnsFor(league: LeagueId, college: boolean): Column[] {
  if (college) {
    return [
      { ...CONF, strong: true },
      { label: 'ALL', title: 'Overall record', value: (r) => `${r.wins}-${r.losses}` },
      { ...PCT, strong: false },
      DIFF,
      STRK,
    ];
  }
  if (league === 'nfl') return [W, L, { label: 'T', title: 'Ties', value: (r) => r.other ?? 0 }, PCT, { ...CONF, wide: true }, DIFF, STRK];
  if (league === 'nhl') {
    return [
      { label: 'GP', title: 'Games played', wide: true, value: (r) => r.wins + r.losses + (r.other ?? 0) },
      W,
      L,
      { label: 'OTL', title: 'Overtime losses', value: (r) => r.other ?? 0 },
      { label: 'PTS', title: 'Points', strong: true, value: (r) => r.points ?? '-' },
      DIFF,
      STRK,
    ];
  }
  return [W, L, PCT, GB, DIFF, STRK];
}

function Table({ title, league, rows, college = false }: { title: string; league: LeagueId; rows: StandingRow[]; college?: boolean }) {
  const { showLogos, favorites, teamNames } = useSettings();
  const sorted = [...rows].sort(
    (a, b) =>
      (college ? recordPct(b.confRecord) - recordPct(a.confRecord) : 0) ||
      (league === 'nhl' ? (b.points ?? 0) - (a.points ?? 0) : 0) ||
      b.pct - a.pct ||
      b.wins - a.wins,
  );
  // Leave out figures the source does not supply.
  const columns = columnsFor(league, college).filter(
    (c) => !((c.label === 'STRK' && rows.every((r) => !r.streak)) || (c.label === 'CONF' && !college && rows.every((r) => !r.confRecord))),
  );
  return (
    <section className="card h-fit overflow-hidden">
      <table className="w-full table-auto text-right text-[15px] tabular-nums">
        <caption className="px-4 pt-3.5 pb-1 text-left text-base font-bold">{title}</caption>
        <thead className="text-[11px] text-muted">
          <tr>
            <th className="py-2 pl-4 text-left font-medium" colSpan={2}><span className="sr-only">Team</span></th>
            {columns.map((c) => (
              <th key={c.label} scope="col" className={`px-2 font-medium last:pr-4 ${c.wide ? 'hidden sm:table-cell' : ''}`}>
                <abbr title={c.title} className="no-underline">{c.label}</abbr>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((row, i) => (
            <tr key={row.team.id} className={`border-t border-line ${favorites.includes(teamKey(row.team)) ? 'bg-volt/10' : ''}`}>
              <td className="min-w-10 pr-2 pl-4 text-left text-xs text-muted">{i + 1}</td>
              <th scope="row" className="w-full max-w-0 text-left font-semibold">
                <Link to={`/team/${league}/${row.team.id}`} className="flex h-12 items-center gap-2.5 -outline-offset-2 hover:text-volt-soft">
                  {showLogos && <TeamLogo src={row.team.logo} abbr={row.team.abbr} className="size-6" />}
                  <span className="truncate">{teamNames === 'abbr' ? row.team.abbr : row.team.shortName}</span>
                </Link>
              </th>
              {columns.map((c) => (
                <td key={c.label} className={`px-2 whitespace-nowrap last:pr-4 ${c.strong ? 'font-bold' : 'text-muted'} ${c.wide ? 'hidden sm:table-cell' : ''}`}>
                  {c.value(row, sorted[0]!)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function PollTable({ league, poll }: { league: LeagueId; poll: Poll }) {
  if (!poll.teams.length) {
    return (
      <Message icon={faRankingStar} title="No rankings yet">
        <p>The first poll has not been released.</p>
      </Message>
    );
  }
  return (
    <section className="card mx-auto max-w-3xl overflow-hidden">
      <h2 className="px-4 pt-3.5 pb-2 text-base font-bold">{poll.name}</h2>
      {!poll.isAp && <p className="px-4 pb-3 text-sm text-muted">The AP poll is not available right now, so this is the closest substitute.</p>}
      <ol>
        {poll.teams.map(({ rank, previous, record, team }, i) => {
          const content = (
            <>
              <span className="condensed w-7 text-center text-xl font-bold tabular-nums">{rank}</span>
              <TeamLogo src={team.logo} abbr={team.name} />
              <span className="min-w-0 flex-1 truncate font-semibold">{team.name}</span>
              <span className="text-sm text-muted tabular-nums">{record}</span>
              <Movement rank={rank} previous={previous} />
            </>
          );
          const className = 'flex h-13 items-center gap-3 px-3 -outline-offset-2';
          return (
            <li key={team.id ?? `${team.name}-${i}`} className="border-t border-line">
              {team.id ? (
                <Link to={`/team/${league}/${team.id}`} className={`${className} hover:bg-raised`}>{content}</Link>
              ) : (
                <div className={className}>{content}</div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function Movement({ rank, previous }: { rank: number; previous: number | null }) {
  const className = 'flex w-10 items-center justify-end gap-1 text-xs font-semibold tabular-nums';
  if (!previous) return <span className={`${className} text-volt-soft`}>New</span>;
  const change = previous - rank;
  if (!change) return <span className={`${className} text-muted`}>-</span>;
  return (
    <span className={`${className} ${change > 0 ? 'text-volt-soft' : 'text-muted'}`}>
      <FontAwesomeIcon icon={change > 0 ? faCaretUp : faCaretDown} title={change > 0 ? 'Up' : 'Down'} />
      {Math.abs(change)}
    </span>
  );
}
