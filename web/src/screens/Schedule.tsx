import { faChevronLeft, faChevronRight, faTrophy } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useState } from 'react';
import type { ScheduleEntry } from '../../../shared/types.ts';
import { useMeta, useSchedule, useSettings, useZone } from '../api.ts';
import { addDays, addMonths, dayKey, dayLabel, formatDay } from '../format.ts';
import { GameCard } from '../GameCard.tsx';
import { ErrorMessage, Page, ScreenHeader, TeamLogo } from '../ui.tsx';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function Schedule() {
  const zone = useZone();
  const today = dayKey(Date.now(), zone);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [picked, setPicked] = useState<string | null>(null);
  const { data, error, refetch } = useSchedule(month);
  const { leagues } = useMeta();
  const { favorites } = useSettings();

  const byDay = Map.groupBy(data?.entries ?? [], (e) => dayKey(e.game.start, zone));
  const first = `${month}-01`;
  const offset = new Date(`${first}T00:00:00Z`).getUTCDay();
  const length = Number(addDays(`${addMonths(month, 1)}-01`, -1).slice(8));
  const days = Array.from({ length }, (_, i) => addDays(first, i));

  const fallback = today.startsWith(month) ? today : (days.find((d) => byDay.has(d)) ?? first);
  const selected = picked?.startsWith(month) ? picked : fallback;
  const entries = byDay.get(selected) ?? [];
  const failed = data?.failed.map((id) => leagues.find((l) => l.id === id)!.name) ?? [];

  const move = (n: number) => {
    setMonth(addMonths(month, n));
    setPicked(null);
  };
  const arrow = 'press grid size-11 place-items-center rounded-full text-muted hover:bg-raised hover:text-ink';

  return (
    <>
      <ScreenHeader
        title="Schedule"
        action={
          month !== today.slice(0, 7) && (
            <button type="button" onClick={() => { setMonth(today.slice(0, 7)); setPicked(null); }} className="press h-9 rounded-full bg-raised px-4 text-sm font-semibold text-volt-soft">
              Today
            </button>
          )
        }
      />
      <Page>
        <div className="grid gap-6 lg:grid-cols-[3fr_2fr] lg:gap-8">
          <section className="min-w-0">
            <div className="mb-2 flex items-center justify-between">
              <button type="button" aria-label="Previous month" onClick={() => move(-1)} className={arrow}><FontAwesomeIcon icon={faChevronLeft} /></button>
              <h2 aria-live="polite" className="text-lg font-bold">{formatDay(first, { month: 'long', year: 'numeric' })}</h2>
              <button type="button" aria-label="Next month" onClick={() => move(1)} className={arrow}><FontAwesomeIcon icon={faChevronRight} /></button>
            </div>
            <div className="grid grid-cols-7 pb-1 text-center text-xs font-medium text-muted">
              {WEEKDAYS.map((d) => <abbr key={d} title={d} className="no-underline">{d.slice(0, 3)}</abbr>)}
            </div>
            <div className={`grid grid-cols-7 gap-1 transition-opacity lg:gap-1.5 ${data ? '' : 'opacity-50'}`}>
              {days.map((day, i) => (
                <Day
                  key={day}
                  day={day}
                  column={i === 0 ? offset + 1 : undefined}
                  entries={byDay.get(day) ?? []}
                  today={day === today}
                  selected={day === selected}
                  onSelect={() => setPicked(day)}
                />
              ))}
            </div>
            <p className="mt-3 text-xs text-muted">
              <FontAwesomeIcon icon={faTrophy} className="mr-1.5 text-gold" />
              Major postseason game.{' '}
              {favorites.length ? 'Logos mark games for your favorite teams.' : 'Add favorite teams in Settings to see their games here.'}
            </p>
          </section>

          <section className="min-w-0">
            <h2 className="mb-3 text-lg font-bold">{dayLabel(selected, today)}</h2>
            {error && !data ? (
              <ErrorMessage error={error} retry={refetch} />
            ) : (
              <div key={selected} className="screen-in space-y-2.5">
                {entries.map(({ game }) => <GameCard key={game.id} game={game} showLeague />)}
                {!entries.length && <p className="card px-4 py-5 text-sm text-muted">{data ? 'Nothing scheduled.' : 'Loading games.'}</p>}
              </div>
            )}
            {failed.length > 0 && <p role="status" className="mt-3 text-sm text-muted">{failed.join(', ')} games could not be loaded.</p>}
          </section>
        </div>
      </Page>
    </>
  );
}

function Day(props: { day: string; column?: number; entries: ScheduleEntry[]; today: boolean; selected: boolean; onSelect: () => void }) {
  const { day, column, entries, today, selected, onSelect } = props;
  const { favorites } = useSettings();
  const mine = entries
    .filter((e) => e.reason === 'favorite')
    .map(({ game }) => [game.home, game.away].find((s) => favorites.includes(`${game.league}:${s.teamId}`)) ?? game.home);
  const major = entries.some((e) => e.reason === 'major');
  // A cell on a phone fits two marks, counting the trophy and the overflow count.
  const room = major ? (mine.length > 1 ? 0 : 1) : mine.length > 2 ? 1 : 2;
  const hidden = mine.length - room;
  const count = entries.length ? `, ${entries.length} ${entries.length === 1 ? 'game' : 'games'}` : '';

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      aria-label={formatDay(day, { weekday: 'long', month: 'long', day: 'numeric' }) + count}
      style={column ? { gridColumnStart: column } : undefined}
      className={`press flex h-16 min-w-0 flex-col items-center gap-1 rounded-xl pt-1.5 lg:h-24 lg:pt-2.5 ${
        selected ? 'bg-volt/20 ring-1 ring-volt ring-inset' : entries.length ? 'bg-surface hover:bg-raised' : 'hover:bg-surface'
      }`}
    >
      <span className={`grid h-6 min-w-6 place-items-center rounded-full text-sm font-semibold tabular-nums ${today ? 'bg-volt text-white' : entries.length ? '' : 'text-muted'}`}>
        {Number(day.slice(8))}
      </span>
      <span className="flex items-center gap-0.5 lg:gap-1.5">
        {major && <FontAwesomeIcon icon={faTrophy} className="text-xs text-gold lg:text-base" />}
        {mine.slice(0, room).map((s, i) => <TeamLogo key={i} src={s.logo} abbr={s.abbr} className="size-5 lg:size-8" />)}
        {hidden > 0 && <span className="text-[10px] font-semibold text-muted">+{hidden}</span>}
      </span>
    </button>
  );
}
