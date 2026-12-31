import { faCalendarXmark, faStar } from '@fortawesome/free-solid-svg-icons';
import { useState } from 'react';
import { Link } from 'react-router';
import type { Game } from '../../../shared/types.ts';
import { useMeta, useScores, useSettings, useZone } from '../api.ts';
import { dayKey, dayLabel } from '../format.ts';
import { GameCard } from '../GameCard.tsx';
import { useLeagueSelection, type LeagueTab } from '../leagueTabs.tsx';
import { buttonClass, ErrorMessage, Message, Page, ScreenHeader, Skeleton } from '../ui.tsx';

export function Scores() {
  const { league, conference, tabs } = useLeagueSelection('scores');
  const { favorites } = useSettings();
  const noFavorites = league === 'favorites' && favorites.length === 0;
  return (
    <>
      <ScreenHeader title="Scores">{tabs}</ScreenHeader>
      <Page key={`${league}-${conference}`}>
        {noFavorites ? (
          <Message icon={faStar} title="No favorite teams yet">
            <p>Pick your teams in Settings and their games will show up here.</p>
            <Link to="/settings" className={`${buttonClass} mt-5`}>Choose teams</Link>
          </Message>
        ) : (
          <ScoreList league={league!} conference={conference === 'all' ? null : conference} />
        )}
      </Page>
    </>
  );
}

function ScoreList({ league, conference }: { league: LeagueTab; conference: string | null }) {
  const { data, error, refetch } = useScores(league, conference);
  const { leagues } = useMeta();
  if (!data) return error ? <ErrorMessage error={error} retry={refetch} /> : <Skeleton />;

  const failed = data.failed.map((id) => leagues.find((l) => l.id === id)!.name);
  const total = data.today.length + data.past.length + data.future.length;
  if (!total) {
    return failed.length ? (
      <ErrorMessage error={new Error(`${failed.join(', ')} scores are unavailable right now.`)} retry={refetch} />
    ) : (
      <Message icon={faCalendarXmark} title="No games this week">
        <p>Nothing in the last seven days or the next seven.</p>
      </Message>
    );
  }
  const showLeague = league === 'favorites';
  return (
    <>
      {(error || failed.length > 0) && (
        <p role="status" className="mb-4 rounded-xl bg-raised px-4 py-3 text-sm text-muted">
          {error ? 'Could not refresh. These scores may be out of date.' : `${failed.join(', ')} scores are unavailable right now.`}
        </p>
      )}
      <div className="space-y-8 lg:grid lg:grid-cols-3 lg:gap-6 lg:space-y-0">
        <Section title="Today" games={data.today} limit={20} empty="No games today." showLeague={showLeague} />
        <Section title="Past 7 days" games={data.past} limit={8} empty="No games in the last week." showLeague={showLeague} grouped />
        <Section title="Next 7 days" games={data.future} limit={8} empty="No games in the next week." showLeague={showLeague} grouped />
      </div>
    </>
  );
}

function Section(props: { title: string; games: Game[]; limit: number; empty: string; showLeague: boolean; grouped?: boolean }) {
  const { title, games, limit, empty, showLeague, grouped } = props;
  const zone = useZone();
  const [all, setAll] = useState(false);
  const today = dayKey(Date.now(), zone);
  const shown = all ? games : games.slice(0, limit);
  const days = Map.groupBy(shown, (g) => (grouped ? dayKey(g.start, zone) : ''));

  return (
    <section className="min-w-0">
      <h2 className="mb-3 flex items-baseline justify-between text-lg font-bold">
        {title}
        {games.length > 0 && <span className="text-sm font-medium text-muted tabular-nums">{games.length}</span>}
      </h2>
      {games.length === 0 && <p className="card px-4 py-5 text-sm text-muted">{empty}</p>}
      <div className="space-y-5">
        {[...days].map(([day, list]) => (
          <div key={day} className="space-y-2.5">
            {day && <h3 className="text-sm font-semibold text-muted">{dayLabel(day, today)}</h3>}
            {list.map((g) => (
              <GameCard key={g.id} game={g} showLeague={showLeague} showRecords />
            ))}
          </div>
        ))}
      </div>
      {games.length > shown.length && (
        <button type="button" onClick={() => setAll(true)} className="press mt-3 h-11 w-full rounded-xl bg-raised text-sm font-semibold text-volt-soft">
          Show all {games.length} games
        </button>
      )}
    </section>
  );
}
