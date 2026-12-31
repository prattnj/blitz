import {
  faBaseball, faBasketball, faFootball, faHockeyPuck, faRotateRight, faStar, faTriangleExclamation, faXmark, type IconDefinition,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { LeagueId, Team } from '../../shared/types.ts';
import { useFavorites } from './api.ts';

export const LEAGUE_ICONS: Record<LeagueId, IconDefinition> = {
  nfl: faFootball,
  mlb: faBaseball,
  nba: faBasketball,
  nhl: faHockeyPuck,
  ncaab: faBasketball,
  ncaaf: faFootball,
};

export interface TabItem<T extends string> {
  id: T;
  label: string;
  icon?: IconDefinition;
}

/** A row of tabs that scrolls sideways, with an indicator that slides to the active one. */
export function Tabs<T extends string>(props: {
  label: string;
  items: TabItem<T>[];
  value: T;
  onChange: (id: T) => void;
  variant?: 'line' | 'pill';
}) {
  const { label, items, value, onChange, variant = 'line' } = props;
  const list = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ left: number; width: number } | null>(null);
  const ids = items.map((i) => i.id).join();

  useLayoutEffect(() => {
    const root = list.current;
    const active = root?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!root || !active) return setBox(null);
    const measure = () => setBox({ left: active.offsetLeft, width: active.offsetWidth });
    measure();
    root.scrollTo({ left: active.offsetLeft - (root.clientWidth - active.offsetWidth) / 2, behavior: 'smooth' });
    // Widths change once the font loads.
    const observer = new ResizeObserver(measure);
    observer.observe(active);
    return () => observer.disconnect();
  }, [value, ids]);

  const line = variant === 'line';
  return (
    <div ref={list} role="group" aria-label={label} className="no-scrollbar relative flex overflow-x-auto">
      {box && (
        <span
          aria-hidden
          style={{ width: box.width, translate: `${box.left}px 0` }}
          className={`absolute left-0 transition-[translate,width] duration-300 ease-out ${
            line ? 'bottom-0 h-[3px] rounded-t-full bg-volt' : 'inset-y-1 rounded-full bg-volt/20 ring-1 ring-volt/60 ring-inset'
          }`}
        />
      )}
      {items.map((item) => {
        const active = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            aria-current={active}
            onClick={() => onChange(item.id)}
            className={`press relative flex shrink-0 items-center gap-2 font-semibold whitespace-nowrap -outline-offset-2 ${
              line ? 'h-12 px-3.5 text-[15px]' : 'h-10 px-3.5 text-[13px]'
            } ${active ? 'text-ink' : 'text-muted hover:text-ink'}`}
          >
            {item.icon && <FontAwesomeIcon icon={item.icon} className={active ? 'text-volt-soft' : ''} />}
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

export function ScreenHeader({ title, action, children }: { title: string; action?: ReactNode; children?: ReactNode }) {
  return (
    <header className="sticky top-0 z-20 border-b border-line bg-ground/90 pt-[env(safe-area-inset-top)] backdrop-blur-lg">
      <div className="mx-auto max-w-7xl lg:px-4">
        <div className="flex h-13 items-center justify-between px-4">
          <h1 className="text-xl font-bold">{title}</h1>
          {action}
        </div>
        {children && <div className="lg:px-1">{children}</div>}
      </div>
    </header>
  );
}

export function Page({ children, narrow }: { children: ReactNode; narrow?: boolean }) {
  return <main className={`screen-in mx-auto px-4 py-4 lg:px-8 lg:py-6 ${narrow ? 'max-w-3xl' : 'max-w-7xl'}`}>{children}</main>;
}

export function Message({ icon, title, children }: { icon: IconDefinition; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-16 text-center">
      <span className="mb-4 grid size-14 place-items-center rounded-2xl bg-raised text-xl text-volt-soft">
        <FontAwesomeIcon icon={icon} />
      </span>
      <h2 className="text-lg font-semibold">{title}</h2>
      {children && <div className="mt-1.5 max-w-sm text-sm text-muted">{children}</div>}
    </div>
  );
}

export function ErrorMessage({ error, retry }: { error: Error; retry: () => void }) {
  return (
    <Message icon={faTriangleExclamation} title="Could not load this">
      <p>{error.message}</p>
      <button type="button" onClick={retry} className={`${buttonClass} mt-5`}>
        <FontAwesomeIcon icon={faRotateRight} /> Try again
      </button>
    </Message>
  );
}

export const buttonClass =
  'press inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-volt px-5 text-sm font-semibold text-white hover:bg-[#3a86ff] disabled:opacity-50';

export function Skeleton({ rows = 5, className = 'h-28' }: { rows?: number; className?: string }) {
  return (
    <div role="status" aria-label="Loading" className="space-y-3">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={`card skeleton ${className}`} style={{ animationDelay: `${i * 90}ms` }} />
      ))}
    </div>
  );
}

/** Falls back to the abbreviation when there is no image. */
export function TeamLogo({ src, abbr, className = 'size-7' }: { src: string; abbr: string; className?: string }) {
  const [broken, setBroken] = useState<string | null>(null);
  if (!src || broken === src) {
    return (
      <span aria-hidden className={`${className} condensed grid shrink-0 place-items-center rounded-full bg-raised text-[9px] font-bold text-muted`}>
        {abbr.slice(0, 3)}
      </span>
    );
  }
  return <img src={src} alt="" loading="lazy" onError={() => setBroken(src)} className={`${className} shrink-0 object-contain`} />;
}

/** A window over the page. Rendering it opens it; Escape, the backdrop and the close button all call `onClose`. */
export function Dialog(props: {
  title: string; status?: string; live?: boolean; className: string; onClose: () => void; children: ReactNode;
}) {
  const { title, status, live, className, onClose, children } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
      className={`dialog card m-auto w-[calc(100%-1.5rem)] overflow-hidden p-0 text-ink backdrop:bg-black/70 ${className}`}
    >
      <div className="flex h-[min(82dvh,46rem)] flex-col">
        <header className="flex items-center gap-2 py-2 pr-2 pl-4">
          <h2 id={titleId} className="text-lg font-bold">{title}</h2>
          <span className={`min-w-0 flex-1 truncate text-[13px] font-semibold ${live ? 'text-live' : 'text-muted'}`}>{status}</span>
          <button type="button" aria-label="Close" onClick={() => dialog.current?.close()} className="press grid size-11 place-items-center rounded-full text-muted hover:bg-raised hover:text-ink">
            <FontAwesomeIcon icon={faXmark} />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

/** A college team's poll position, shown small before its name. */
export function Rank({ value }: { value: number | null }) {
  if (value === null) return null;
  return (
    <span className="mr-1.5 text-xs font-medium text-muted">
      <span className="sr-only">Ranked </span>
      {value}
      <span className="sr-only">, </span>
    </span>
  );
}

export function Headshot({ src, className }: { src: string | null; className: string }) {
  const [broken, setBroken] = useState(false);
  return (
    <span className={`${className} grid shrink-0 place-items-center overflow-hidden rounded-full bg-raised`}>
      {src && !broken ? (
        <img src={src} alt="" loading="lazy" onError={() => setBroken(true)} className="size-full object-cover" />
      ) : (
        <svg viewBox="0 0 24 24" aria-hidden className="size-full fill-line">
          <circle cx="12" cy="9.5" r="4" />
          <path d="M4 24c0-5 3.6-8 8-8s8 3 8 8z" />
        </svg>
      )}
    </span>
  );
}

export function FavoriteButton({ team }: { team: Team }) {
  const { isFavorite, toggle } = useFavorites();
  const on = isFavorite(team);
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={`Favorite ${team.name}`}
      onClick={() => toggle(team)}
      className={`press grid size-11 shrink-0 place-items-center rounded-full text-lg ${on ? 'text-volt-soft' : 'text-muted/60 hover:text-muted'}`}
    >
      <FontAwesomeIcon icon={faStar} className={on ? 'star-on' : ''} />
    </button>
  );
}
