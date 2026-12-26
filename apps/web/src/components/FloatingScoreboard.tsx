import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { ArrowUp, GripVertical, X } from 'lucide-react';
import { buildBallTag, type BallRecord, type ScoreboardSnapshot } from '@krikbuzz/shared';

interface Props {
  scoreboard: ScoreboardSnapshot | null;
  lastBall: BallRecord | undefined;
  visible: boolean;
  onDismiss: () => void;
  onJumpTop: () => void;
}

interface Position {
  x: number;
  y: number;
}

const STORAGE_KEY = 'krikbuzz_mini_sb_pos';
const MARGIN = 12;

function clampPosition(pos: Position, elWidth: number, elHeight: number): Position {
  const maxX = Math.max(MARGIN, window.innerWidth - elWidth - MARGIN);
  const maxY = Math.max(MARGIN, window.innerHeight - elHeight - MARGIN);
  return {
    x: Math.min(maxX, Math.max(MARGIN, pos.x)),
    y: Math.min(maxY, Math.max(MARGIN, pos.y)),
  };
}

function getDefaultPosition(): Position {
  if (typeof window === 'undefined') return { x: 16, y: 76 };
  return {
    x: Math.max(MARGIN, window.innerWidth - 268),
    y: 72,
  };
}

function loadSavedPosition(): Position {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Position>;
      if (
        typeof parsed.x === 'number' &&
        typeof parsed.y === 'number' &&
        Number.isFinite(parsed.x) &&
        Number.isFinite(parsed.y)
      ) {
        return clampPosition({ x: parsed.x, y: parsed.y }, 256, 86);
      }
    }
  } catch {
    // ignore storage errors
  }
  return getDefaultPosition();
}

function lastBallChipStyle(ball: BallRecord): string {
  if (ball.isWicket) return 'bg-rose-500 text-white';
  if (ball.runsOffBat === 6) return 'bg-indigo-500 text-white';
  if (ball.runsOffBat === 4) return 'bg-turf-500 text-slate-950';
  if (ball.extraType === 'wd' || ball.extraType === 'nb') return 'bg-amber-400 text-slate-950';
  if (ball.totalRuns === 0) return 'bg-slate-700 text-slate-200';
  return 'bg-sky-500/20 text-sky-200 border border-sky-400/30';
}

export function FloatingScoreboard({ scoreboard, lastBall, visible, onDismiss, onJumpTop }: Props) {
  const cardRef = useRef<HTMLDivElement>(null);
  const dragOffsetRef = useRef<{ dx: number; dy: number } | null>(null);
  const [pos, setPos] = useState<Position>(() => loadSavedPosition());
  const posRef = useRef<Position>(pos);
  const [dragging, setDragging] = useState(false);

  // Re-clamp inside viewport on resize or when appearing
  useEffect(() => {
    if (!visible) return;
    const syncBounds = () => {
      const rect = cardRef.current?.getBoundingClientRect();
      const w = rect?.width ?? 256;
      const h = rect?.height ?? 86;
      setPos((prev) => {
        const clamped = clampPosition(prev, w, h);
        posRef.current = clamped;
        return clamped;
      });
    };
    syncBounds();
    window.addEventListener('resize', syncBounds);
    return () => window.removeEventListener('resize', syncBounds);
  }, [visible]);

  if (!visible || !scoreboard) return null;

  function onPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    // Ignore drag start when clicking action buttons
    if ((e.target as HTMLElement).closest('button')) return;
    const rect = cardRef.current?.getBoundingClientRect();
    if (!rect) return;
    dragOffsetRef.current = { dx: e.clientX - rect.left, dy: e.clientY - rect.top };
    setDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function onPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    if (!dragOffsetRef.current) return;
    const rect = cardRef.current?.getBoundingClientRect();
    const w = rect?.width ?? 256;
    const h = rect?.height ?? 86;
    const next = clampPosition(
      { x: e.clientX - dragOffsetRef.current.dx, y: e.clientY - dragOffsetRef.current.dy },
      w,
      h,
    );
    posRef.current = next;
    setPos(next);
  }

  function onPointerUp(e: ReactPointerEvent<HTMLDivElement>) {
    if (!dragOffsetRef.current) return;
    dragOffsetRef.current = null;
    setDragging(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore if pointer already released
    }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(posRef.current));
    } catch {
      // ignore storage errors
    }
  }

  const lastTag = lastBall ? buildBallTag(lastBall) : null;

  return (
    <div
      ref={cardRef}
      role="region"
      aria-label="Floating live scoreboard — drag to reposition"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      style={{
        left: `${pos.x}px`,
        top: `${pos.y}px`,
        touchAction: 'none',
      }}
      className={`fixed z-40 w-[256px] select-none rounded-2xl bg-pitch-900/95 backdrop-blur-md border transition-shadow ${
        dragging
          ? 'cursor-grabbing border-turf-400 shadow-2xl shadow-black/70 ring-1 ring-turf-400/40'
          : 'cursor-grab border-slate-700/90 shadow-xl shadow-black/50 hover:border-slate-600'
      }`}
    >
      <div className="flex items-center justify-between gap-2 px-3 pt-2.5 pb-1">
        <div className="flex items-center gap-1.5 min-w-0">
          <GripVertical className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
          <span className="w-2 h-2 rounded-full bg-turf-400 animate-pulse shrink-0" aria-hidden="true" />
          <span className="text-[11px] font-semibold text-slate-200 truncate">
            {scoreboard.battingTeam}
          </span>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={onJumpTop}
            aria-label="Scroll back to full scoreboard"
            title="Back to top"
            className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition"
          >
            <ArrowUp className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Hide floating scoreboard"
            title="Hide"
            className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 px-3 pb-2.5 pt-0.5">
        <div className="flex items-baseline gap-2">
          <span className="text-xl font-bold tabular-nums text-white leading-none">
            {scoreboard.runs}/{scoreboard.wickets}
          </span>
          <span className="text-xs font-medium tabular-nums text-slate-400">
            ({scoreboard.overs})
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[11px] font-mono text-slate-400 tabular-nums">
            RR {scoreboard.runRate.toFixed(1)}
          </span>
          {lastBall && lastTag && (
            <span
              className={`w-6 h-6 rounded-full flex items-center justify-center font-mono font-bold text-[10px] ${lastBallChipStyle(lastBall)}`}
              title={`Last ball: ${lastTag}`}
            >
              {lastTag}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
