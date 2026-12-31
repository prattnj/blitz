import { faCalendarDays, faChevronLeft } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import type { Game, LeagueId, RosterPlayer, Team } from '../../../shared/types.ts';
import { usePlayer, useSettings, useTeamPage, useTeamSchedule, useZone } from '../api.ts';
import { conferenceName, dayKey, divisionName, formatDay, gameTime } from '../format.ts';
import { Dialog, ErrorMessage, FavoriteButton, Headshot, Message, Page, Rank, Skeleton, Tabs, TeamLogo } from '../ui.tsx';

/** Header washed in the team color. */
function Hero({ color, action, children }: { color: string; action?: ReactNode; children?: ReactNode }) {
  const navigate = useNavigate();
  const { key } = useLocation();
  return (
    <header
      className="border-b border-line pt-[env(safe-area-inset-top)]"
      style={{ background: `linear-gradient(to bottom, color-mix(in oklab, ${color} 55%, var(--color-ground)), var(--color-ground))` }}
    >
      <div className="mx-auto max-w-7xl px-4 pb-5 lg:px-8">
        <div className="-mx-2.5 flex h-13 items-center justify-between">
          <button type="button" aria-label="Back" onClick={() => (key === 'default' ? navigate('/scores') : navigate(-1))} className="press grid size-11 place-items-center rounded-full hover:bg-white/10">
            <FontAwesomeIcon icon={faChevronLeft} />
          </button>
          {action}
        </div>
        {children}
      </div>
    </header>
  );
}

export function TeamScreen() {
  const { league = '', id = '' } = useParams();
  const { data, error, refetch } = useTeamPage(league, id);
  const [tab, setTab] = useState<'games' | 'roster'>('games');
  if (!data) {
    return (
      <>
        <Hero color="var(--color-raised)" />
        <Page>{error ? <ErrorMessage error={error} retry={refetch} /> : <Skeleton />}</Page>
      </>
    );
  }
  const { team, record, standing, coach, roster, recent, upcoming } = data;
  const place = standing ?? (team.division ? divisionName(team.division) : conferenceName(team.conference));
  return (
    <>
      <Hero color={team.color} action={<FavoriteButton team={team} />}>
        <div className="flex items-center gap-4">
          <TeamLogo src={team.logo} abbr={team.abbr} className="size-20 lg:size-24" />
          <div className="min-w-0">
            <h1 className="text-2xl leading-tight font-bold text-balance lg:text-3xl">{team.name}</h1>
            <p className="mt-1 text-ink/80">
              {record && <span className="font-semibold tabular-nums">{record}</span>}
              {record && place && ', '}
              {place}
            </p>
            {coach && <p className="text-sm text-ink/60">Coach {coach}</p>}
          </div>
        </div>
      </Hero>
      {/* Phones show one part at a time; there is room for both on a desktop. */}
      <div className="border-b border-line lg:hidden">
        <Tabs label="Team page" items={[{ id: 'games', label: 'Games' }, { id: 'roster', label: 'Roster' }]} value={tab} onChange={setTab} />
      </div>
      <Page>
        <div className="grid gap-8 lg:grid-cols-[2fr_3fr]">
          <div className={`min-w-0 space-y-8 ${tab === 'games' ? '' : 'max-lg:hidden'}`}>
            <Games title="Upcoming" teamId={team.id} games={upcoming} empty="No upcoming games on the schedule." />
            <Games title="Recent results" teamId={team.id} games={recent} empty="No results yet this season." />
            {/* The key closes the window when a row in it leads to another team. */}
            <FullSchedule key={`${team.league}:${team.id}`} team={team} />
          </div>
          <section className={`min-w-0 ${tab === 'roster' ? '' : 'max-lg:hidden'}`}>
            <h2 className="mb-3 text-lg font-bold">Roster</h2>
            {roster.length === 0 && <p className="card px-4 py-5 text-sm text-muted">The roster is not available right now.</p>}
            <div className="space-y-5">
              {roster.map((group) => (
                <div key={group.name}>
                  {roster.length > 1 && <h3 className="mb-2 text-sm font-semibold text-muted">{group.name}</h3>}
                  <ul className="card overflow-hidden sm:grid sm:grid-cols-2">
                    {group.players.map((p) => <RosterRow key={p.id} league={team.league} player={p} />)}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        </div>
      </Page>
    </>
  );
}

function Games({ title, teamId, games, empty }: { title: string; teamId: string; games: Game[]; empty: string }) {
  return (
    <section>
      <h2 className="mb-3 text-lg font-bold">{title}</h2>
      {games.length ? (
        <ul className="card divide-y divide-line overflow-hidden">
          {games.map((g) => <GameRow key={g.id} game={g} teamId={teamId} />)}
        </ul>
      ) : (
        <p className="card px-4 py-5 text-sm text-muted">{empty}</p>
      )}
    </section>
  );
}

function FullSchedule({ team }: { team: Team }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)} className="press flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-raised text-sm font-semibold text-volt-soft hover:bg-line">
        <FontAwesomeIcon icon={faCalendarDays} />
        See full schedule
      </button>
      {open && <ScheduleDialog team={team} onClose={() => setOpen(false)} />}
    </>
  );
}

function ScheduleDialog({ team, onClose }: { team: Team; onClose: () => void }) {
  const { data, error, refetch } = useTeamSchedule(team.league, team.id);
  return (
    <Dialog title={`${team.shortName} schedule`} status={data?.season} className="max-w-xl" onClose={onClose}>
      {data?.games.length ? (
        <SeasonGames games={data.games} teamId={team.id} />
      ) : (
        <div className="overflow-y-auto border-t border-line p-4">
          {data ? (
            <Message icon={faCalendarDays} title="No schedule yet">
              <p>Games have not been announced for this season.</p>
            </Message>
          ) : error ? (
            <ErrorMessage error={error} retry={refetch} />
          ) : (
            <Skeleton rows={6} className="h-12" />
          )}
        </div>
      )}
    </Dialog>
  );
}

function SeasonGames({ games, teamId }: { games: Game[]; teamId: string }) {
  const zone = useZone();
  const list = useRef<HTMLDivElement>(null);
  const months = Map.groupBy(games, (g) => dayKey(g.start, zone).slice(0, 7));

  // Seasons run up to 162 games, so open at the current or next one.
  useLayoutEffect(() => {
    const next = games.findIndex((g) => g.state === 'live' || (g.state === 'pre' && Date.parse(g.start) > Date.now() - 86_400_000));
    const box = list.current;
    const row = box?.querySelectorAll('li')[next];
    // scrollIntoView would also scroll the window's title out of sight.
    if (box && row) box.scrollTop += row.getBoundingClientRect().top - box.getBoundingClientRect().top - (box.clientHeight - row.clientHeight) / 2;
    // Only when the window opens, not on each refresh.
  }, []);

  return (
    <div ref={list} className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain border-t border-line">
      {[...months].map(([month, monthGames]) => (
        <section key={month}>
          <h3 className="sticky top-0 z-10 border-b border-line bg-raised px-3.5 py-1.5 text-xs font-semibold text-muted">
            {formatDay(`${month}-01`, { month: 'long', year: 'numeric' })}
          </h3>
          <ul className="divide-y divide-line border-b border-line">
            {monthGames.map((g) => <GameRow key={g.id} game={g} teamId={teamId} />)}
          </ul>
        </section>
      ))}
    </div>
  );
}

function GameRow({ game, teamId }: { game: Game; teamId: string }) {
  const zone = useZone();
  const { hour12, showLogos, teamNames } = useSettings();
  const day = dayKey(game.start, zone);
  const atHome = game.home.teamId === teamId;
  const [own, opponent] = atHome ? [game.home, game.away] : [game.away, game.home];

  const content = (
    <>
      <span className="w-9 shrink-0 text-[13px] whitespace-nowrap text-muted tabular-nums sm:w-17">
        <span className="hidden sm:inline">{formatDay(day, { weekday: 'short' })}, </span>
        {formatDay(day, { month: 'numeric', day: 'numeric' })}
      </span>
      <span className="w-5 shrink-0 text-center text-xs text-muted">{atHome ? 'vs.' : '@'}</span>
      {showLogos && <TeamLogo src={opponent.logo} abbr={opponent.abbr} className="size-6" />}
      <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
        <span className="truncate font-semibold">
          <Rank value={opponent.rank} />
          {teamNames === 'abbr' ? opponent.abbr || opponent.name : opponent.name}
        </span>
        {opponent.record && <span className="shrink-0 text-xs text-muted tabular-nums">{opponent.record}</span>}
      </span>
      {game.state === 'pre' ? (
        <span className="shrink-0 text-[13px] text-muted tabular-nums">{gameTime(game, zone, hour12)}</span>
      ) : own.score === null || opponent.score === null ? (
        <span className="shrink-0 text-[13px] text-muted">{game.detail}</span>
      ) : (
        <Result league={game.league} live={game.state === 'live'} own={own.score} other={opponent.score} />
      )}
    </>
  );
  const className = 'flex h-12 items-center gap-2 px-3.5';
  return (
    <li>
      {opponent.teamId ? (
        <Link to={`/team/${game.league}/${opponent.teamId}`} className={`${className} -outline-offset-2 hover:bg-raised`}>{content}</Link>
      ) : (
        <div className={className}>{content}</div>
      )}
    </li>
  );
}

/** This team's score always comes first. */
function Result({ league, live, own, other }: { league: LeagueId; live: boolean; own: number; other: number }) {
  const scoreWidth = league === 'nhl' || league === 'mlb' ? 'min-w-10' : 'min-w-14';
  const letter = own > other ? 'W' : own < other ? 'L' : 'T';
  return (
    <span className="flex shrink-0 items-center gap-2.5">
      {live ? (
        <span className="live-dot" role="img" aria-label="Live" />
      ) : (
        <span className={`font-bold ${letter === 'W' ? 'text-volt-soft' : 'text-muted'}`}>{letter}</span>
      )}
      <span className={`condensed ${scoreWidth} text-right text-lg font-bold tabular-nums`}>{own}-{other}</span>
    </span>
  );
}

function RosterRow({ league, player }: { league: LeagueId; player: RosterPlayer }) {
  const facts = [player.position, player.height, player.weight].filter(Boolean).join(', ');
  return (
    <li className="-mt-px border-t border-line">
      <Link to={`/player/${league}/${player.id}`} className="flex h-15 items-center gap-3 px-3.5 -outline-offset-2 hover:bg-raised">
        <Headshot src={player.headshot} className="size-10" />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{player.name}</span>
          <span className="block truncate text-xs text-muted">{facts}</span>
        </span>
        <span className="condensed text-lg font-bold text-muted tabular-nums">{player.jersey}</span>
      </Link>
    </li>
  );
}

export function PlayerScreen() {
  const { league = '', id = '' } = useParams();
  const { data, error, refetch } = usePlayer(league, id);
  if (!data) {
    return (
      <>
        <Hero color="var(--color-raised)" />
        <Page narrow>{error ? <ErrorMessage error={error} retry={refetch} /> : <Skeleton rows={2} />}</Page>
      </>
    );
  }
  const { name, jersey, position, headshot, team, facts, stats, statsTitle } = data;
  return (
    <>
      <Hero color={team?.color ?? 'var(--color-raised)'}>
        <div className="mx-auto flex max-w-3xl items-center gap-4 lg:-mt-4 lg:px-8">
          <Headshot src={headshot} className="size-24" />
          <div className="min-w-0">
            <h1 className="text-2xl leading-tight font-bold text-balance lg:text-3xl">{name}</h1>
            <p className="mt-1 text-ink/80">{[jersey && `No. ${jersey}`, position].filter(Boolean).join(', ')}</p>
            {team && (
              <Link to={`/team/${league}/${team.id}`} className="inline-block py-1 text-sm font-semibold underline decoration-ink/40 underline-offset-4 hover:decoration-ink">
                {team.name}
              </Link>
            )}
          </div>
        </div>
      </Hero>
      <Page narrow>
        <div className="space-y-8">
          {stats.length > 0 && (
            <section>
              <h2 className="mb-3 text-lg font-bold">{statsTitle ?? 'Stats'}</h2>
              <dl className="grid grid-cols-3 gap-2.5 sm:grid-cols-4">
                {stats.map((s) => (
                  <div key={s.label} className="card flex flex-col px-3 py-3 text-center">
                    <dt className="order-2 text-xs text-muted">{s.label}</dt>
                    <dd className="condensed text-2xl font-bold tabular-nums">{s.value}</dd>
                    {s.rank && <dd className="order-3 mt-0.5 text-xs text-volt-soft">{s.rank}</dd>}
                  </div>
                ))}
              </dl>
            </section>
          )}
          <section>
            <h2 className="mb-3 text-lg font-bold">Details</h2>
            <dl className="card divide-y divide-line">
              {facts.map((f) => (
                <div key={f.label} className="flex justify-between gap-6 px-4 py-3">
                  <dt className="text-muted">{f.label}</dt>
                  <dd className="text-right font-medium">{f.value}</dd>
                </div>
              ))}
              {!facts.length && <p className="px-4 py-5 text-sm text-muted">No details are listed for this player.</p>}
            </dl>
          </section>
        </div>
      </Page>
    </>
  );
}
