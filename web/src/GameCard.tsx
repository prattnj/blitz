import { faCaretLeft, faChartSimple, faChevronDown, faLocationDot, faTable, type IconDefinition } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router';
import type { Game, GameSide, Situation } from '../../shared/types.ts';
import { useMeta, useSettings, useZone } from './api.ts';
import { BoxScoreDialog, TeamStatsDialog } from './BoxScore.tsx';
import { gameTime, periodLabel } from './format.ts';
import { Rank, TeamLogo } from './ui.tsx';

const shortNote = (note: string) =>
  note.replace('College Football Playoff', 'CFP').replace(/^NCAA Men's Basketball Championship - /, '');

/** `showLeague` is for lists that mix leagues. */
export function GameCard({ game, showLeague, showRecords }: { game: Game; showLeague?: boolean; showRecords?: boolean }) {
  const settings = useSettings();
  const zone = useZone();
  const { leagues } = useMeta();
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<'box' | 'team' | null>(null);
  const detailsId = useId();

  const hasPeriods = game.home.periods.length > 0 || game.away.periods.length > 0;
  const started = game.state === 'live' || game.state === 'final';
  const expandable = started || game.venue !== null || game.note !== null;
  const status =
    game.state === 'pre' ? gameTime(game, zone, settings.hour12) : game.detail || (game.state === 'live' ? 'Live' : 'Final');
  const context = [showLeague && leagues.find((l) => l.id === game.league)?.name, game.note && shortNote(game.note)].filter(Boolean).join(' · ');

  const header = (
    <>
      <span className={`flex shrink-0 items-center gap-2 text-[13px] font-semibold ${game.state === 'live' ? 'text-live' : game.state === 'pre' ? 'text-volt-soft' : 'text-muted'}`}>
        {game.state === 'live' && <span className="live-dot" aria-label="Live" />}
        {status}
      </span>
      <span className="min-w-0 flex-1 truncate text-right text-xs text-muted">{context}</span>
      {expandable && (
        <FontAwesomeIcon icon={faChevronDown} className={`text-[11px] text-muted transition-transform duration-300 ${open ? 'rotate-180' : ''}`} />
      )}
    </>
  );
  const headerClass = 'flex w-full items-center gap-3 px-3.5 pt-3 pb-2 text-left';

  return (
    <article className="card overflow-hidden">
      {/* The button's ::after covers this whole area. Team links sit above it. */}
      <div className="relative transition-colors has-[>button:hover]:bg-raised/50">
        {expandable ? (
          <button type="button" aria-expanded={open} aria-controls={detailsId} onClick={() => setOpen(!open)} className={`${headerClass} rounded-t-[inherit] -outline-offset-2 after:absolute after:inset-0`}>
            {header}
          </button>
        ) : (
          <div className={headerClass}>{header}</div>
        )}
        <div className="px-1.5 pb-1.5">
          <SideRow game={game} side={game.away} other={game.home} showRecord={showRecords} />
          <SideRow game={game} side={game.home} other={game.away} showRecord={showRecords} />
        </div>
      </div>
      {expandable && (
        <div id={detailsId} inert={!open} className={`grid transition-[grid-template-rows] duration-300 ease-out ${open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}>
          <div className="overflow-hidden">
            <div className="space-y-3 border-t border-line px-3.5 py-3">
              {game.situation && <Drive situation={game.situation} team={game[game.situation.possession]} />}
              {hasPeriods && <LineScore game={game} />}
              {game.note && <p className="text-sm">{game.note}</p>}
              {game.venue && (
                <p className="flex items-center gap-2 text-xs text-muted">
                  <FontAwesomeIcon icon={faLocationDot} />
                  {game.venue}
                </p>
              )}
              {started && (
                <div className="space-y-2">
                  <DialogButton icon={faTable} label="See box score" onClick={() => setDialog('box')} />
                  <DialogButton icon={faChartSimple} label="See team stats" onClick={() => setDialog('team')} />
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      {dialog === 'box' && <BoxScoreDialog game={game} onClose={() => setDialog(null)} />}
      {dialog === 'team' && <TeamStatsDialog game={game} onClose={() => setDialog(null)} />}
    </article>
  );
}

function DialogButton({ icon, label, onClick }: { icon: IconDefinition; label: string; onClick: () => void }) {
  return (
    <button type="button" aria-haspopup="dialog" onClick={onClick} className="press flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-raised text-sm font-semibold text-volt-soft -outline-offset-2 hover:bg-line">
      <FontAwesomeIcon icon={icon} />
      {label}
    </button>
  );
}

function SideRow({ game, side, other, showRecord }: { game: Game; side: GameSide; other: GameSide; showRecord?: boolean }) {
  const { teamNames, showLogos } = useSettings();
  const decided = game.state === 'final' && side.score !== null && other.score !== null;
  const lost = decided && side.score! < other.score!;
  const won = decided && side.score! > other.score!;

  const team = (
    <>
      {showLogos && <TeamLogo src={side.logo} abbr={side.abbr} />}
      <span className="flex min-w-0 items-baseline gap-2">
        <span className={`truncate font-semibold ${lost ? 'text-muted' : ''}`}>
          <Rank value={side.rank} />
          {teamNames === 'abbr' ? side.abbr || side.name : side.name}
        </span>
        {showRecord && side.record && <span className="shrink-0 text-xs text-muted tabular-nums">{side.record}</span>}
      </span>
    </>
  );
  const className = 'flex h-11 min-w-0 items-center gap-3 rounded-lg px-2';
  return (
    <div className="flex items-center justify-between gap-1 pr-2">
      {side.teamId ? (
        <Link to={`/team/${game.league}/${side.teamId}`} className={`${className} press relative z-1 hover:bg-raised`}>
          {team}
        </Link>
      ) : (
        <div className={className}>{team}</div>
      )}
      {side.score !== null && (
        <span className="flex shrink-0 items-center gap-3">
          <Score value={side.score} lost={lost} />
          <span className="w-2 text-volt-soft">
            {won && <FontAwesomeIcon icon={faCaretLeft} title="Winner" />}
          </span>
        </span>
      )}
    </div>
  );
}

function Drive({ situation, team }: { situation: Situation; team: GameSide }) {
  const facts = [['Possession', team.abbr || team.name], ['Down', situation.down], ['Ball on', situation.spot]].filter(([, value]) => value);
  return (
    <dl className="grid grid-cols-3 gap-2 rounded-xl bg-raised px-3 py-2 text-center">
      {facts.map(([label, value]) => (
        <div key={label} className="flex min-w-0 flex-col">
          <dt className="text-xs text-muted">{label}</dt>
          <dd className="condensed truncate text-lg font-bold tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Score({ value, lost }: { value: number; lost: boolean }) {
  const previous = useRef(value);
  const changed = previous.current !== value;
  useEffect(() => {
    previous.current = value;
  }, [value]);
  // The key restarts the animation; `changed` keeps it from playing when the card first appears.
  return (
    <span key={value} className={`condensed text-2xl font-bold tabular-nums ${lost ? 'text-muted' : ''} ${changed ? 'score-changed' : ''}`}>
      {value}
    </span>
  );
}

function LineScore({ game }: { game: Game }) {
  const count = Math.max(game.home.periods.length, game.away.periods.length);
  const periods = Array.from({ length: count }, (_, i) => i);
  return (
    <div className="no-scrollbar overflow-x-auto">
      <table className="condensed w-full text-center text-sm tabular-nums">
        <thead className="text-xs text-muted">
          <tr>
            <th className="w-full text-left font-medium"><span className="sr-only">Team</span></th>
            {periods.map((i) => (
              <th key={i} className="min-w-6 px-1 font-medium">{periodLabel(game.league, i)}</th>
            ))}
            <th className="min-w-8 pl-2 font-medium">T</th>
          </tr>
        </thead>
        <tbody>
          {[game.away, game.home].map((side, row) => (
            <tr key={row}>
              <th className="py-0.5 pr-2 text-left font-semibold">{side.abbr || side.name}</th>
              {periods.map((i) => (
                <td key={i} className="px-1 text-muted">{side.periods[i] ?? '-'}</td>
              ))}
              <td className="pl-2 font-bold">{side.score ?? '-'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
