import { useEffect, useRef, useState } from 'react';
import {
  ClipboardList,
  Flame,
  LogOut,
  MessageSquare,
  Sparkles,
  Trophy,
  User,
} from 'lucide-react';
import type { InningsScorecard } from '@krikbuzz/shared';
import { api } from './api';
import { AdminPanel } from './components/AdminPanel';
import { AskPanel } from './components/AskPanel';
import { AuthModal } from './components/AuthModal';
import { BallFeed } from './components/BallFeed';
import { ChatPanel } from './components/ChatPanel';
import { FloatingScoreboard } from './components/FloatingScoreboard';
import { InningsScorecardCard } from './components/InningsScorecard';
import { PredictionsPanel } from './components/PredictionsPanel';
import { Scoreboard } from './components/Scoreboard';
import { useAuth } from './hooks/useAuth';
import { useMatchSocket } from './hooks/useMatchSocket';

type MobileTab = 'feed' | 'predict' | 'chat' | 'ask';

const MATCH_ID = 'demo';

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function App() {
  const { user, token, setSession, logout } = useAuth();
  const {
    scoreboard,
    balls,
    chat,
    leaderboard,
    summaries,
    lastOverResult,
    connection,
    loading,
    error,
  } = useMatchSocket(MATCH_ID);

  const [tab, setTab] = useState<MobileTab>('feed');
  const [authOpen, setAuthOpen] = useState(false);
  const [pushAvailable, setPushAvailable] = useState(false);
  const [pushEnabled, setPushEnabled] = useState(false);
  const [vapidKey, setVapidKey] = useState<string | null>(null);
  const scoreboardAnchorRef = useRef<HTMLDivElement>(null);
  const [scrolledPastScoreboard, setScrolledPastScoreboard] = useState(false);
  const [miniDismissed, setMiniDismissed] = useState(false);
  const [innings1Card, setInnings1Card] = useState<InningsScorecard | null>(null);
  const [showInnings1Card, setShowInnings1Card] = useState(false);

  // Load 1st innings full scorecard during the 2nd innings / break / completion (hidden until user clicks button)
  useEffect(() => {
    if (!scoreboard) return;
    const available =
      scoreboard.innings === 2 ||
      scoreboard.status === 'innings_break' ||
      scoreboard.status === 'completed';
    if (!available) {
      setInnings1Card(null);
      setShowInnings1Card(false);
      return;
    }
    let cancelled = false;
    api
      .getMatchDetail(MATCH_ID)
      .then((res) => {
        if (!cancelled && res.innings1Scorecard) {
          setInnings1Card(res.innings1Scorecard);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [scoreboard?.innings, scoreboard?.status, scoreboard?.cycle]);

  // Show draggable floating scoreboard automatically when user scrolls past main scoreboard
  useEffect(() => {
    const el = scoreboardAnchorRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        const past = !entry.isIntersecting && entry.boundingClientRect.top < 0;
        setScrolledPastScoreboard(past);
        if (!past) setMiniDismissed(false); // Re-enable cleanly once back at top
      },
      { threshold: 0.15 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
    api
      .getVapidKey()
      .then((res) => {
        if (res.enabled && res.publicKey) {
          setPushAvailable(true);
          setVapidKey(res.publicKey);
        }
      })
      .catch(() => undefined);
  }, []);

  async function enablePush() {
    if (!vapidKey || !('serviceWorker' in navigator)) return;
    try {
      const reg = await navigator.serviceWorker.ready;
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') return;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidKey),
      });
      await api.subscribePush(sub.toJSON(), token);
      setPushEnabled(true);
    } catch {
      // ignore if user dismissed or unsupported browser
    }
  }

  return (
    <div className="min-h-screen bg-pitch-950 text-slate-100 pb-20 lg:pb-10">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 bg-pitch-950/90 backdrop-blur-md border-b border-slate-800/80">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-turf-500 flex items-center justify-center text-slate-950 font-black text-sm">
              K
            </div>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-bold tracking-tight text-white leading-none">
                Krikbuzz <span className="text-turf-400">Live</span>
              </h1>
              <p className="text-[11px] text-slate-400 truncate mt-0.5">
                {scoreboard ? `${scoreboard.battingTeam} vs ${scoreboard.bowlingTeam}` : 'Real-Time Match Centre'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {user ? (
              <div className="flex items-center gap-2">
                <span className="hidden sm:inline-flex items-center gap-1.5 text-xs bg-pitch-900 border border-slate-800 rounded-full px-3 py-1.5 text-slate-200">
                  <User className="w-3.5 h-3.5 text-turf-400" />
                  {user.name}
                  {user.role === 'admin' && (
                    <span className="text-[10px] uppercase font-bold text-amber-300">admin</span>
                  )}
                </span>
                <button
                  type="button"
                  onClick={logout}
                  aria-label="Log out"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-pitch-900 hover:bg-pitch-850 border border-slate-800 text-slate-300 transition"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Sign out</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAuthOpen(true)}
                className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-turf-500 hover:bg-turf-400 text-slate-950 transition"
              >
                Sign in
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-5xl mx-auto px-4 sm:px-6 pt-5 space-y-5">
        {error && (
          <div role="alert" className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-4 py-2.5 text-xs text-rose-200">
            {error} — showing cached data if available and retrying automatically.
          </div>
        )}

        <div ref={scoreboardAnchorRef}>
          <Scoreboard
            scoreboard={scoreboard}
            lastBall={balls[0]}
            recentBalls={balls}
            summaries={summaries}
            connection={connection}
            pushEnabled={pushEnabled}
            pushAvailable={pushAvailable}
            onEnablePush={enablePush}
          />
        </div>

        {/* Button to toggle 1st Innings Scorecard on demand */}
        {innings1Card && (
          <div className="space-y-3">
            <button
              type="button"
              onClick={() => setShowInnings1Card((v) => !v)}
              aria-expanded={showInnings1Card}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold bg-pitch-900 hover:bg-pitch-850 border border-slate-800 hover:border-turf-500/40 text-slate-100 transition shadow-sm"
            >
              <ClipboardList className="w-4 h-4 text-turf-400" />
              <span>
                {showInnings1Card ? 'Hide 1st Innings Scorecard' : 'View 1st Innings Scorecard'}
              </span>
              <span className="font-mono text-slate-400">
                {innings1Card.battingTeam} {innings1Card.runs}/{innings1Card.wickets}
              </span>
            </button>

            {showInnings1Card && (
              <InningsScorecardCard card={innings1Card} title="1st Innings Scorecard" defaultOpen />
            )}
          </div>
        )}

        {user?.role === 'admin' && token && <AdminPanel matchId={MATCH_ID} token={token} />}

        {/* Clean 2-column desktop layout: focused tabbed content + live chat sidebar */}
        <div className="grid grid-cols-1 lg:grid-cols-[1.55fr_1fr] gap-5 items-start">
          <div className="space-y-4">
            {/* Desktop Segmented Tabs */}
            <div
              className="hidden lg:inline-flex items-center gap-1 p-1 rounded-xl bg-pitch-900 border border-slate-800"
              role="tablist"
              aria-label="Match sections"
            >
              {(
                [
                  { id: 'feed', label: 'Live Commentary', icon: Flame },
                  { id: 'predict', label: 'Predictions & Board', icon: Trophy },
                  { id: 'ask', label: 'Ask AI', icon: Sparkles },
                ] as const
              ).map(({ id, label, icon: Icon }) => {
                const active = tab === id || (tab === 'chat' && id === 'feed');
                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setTab(id)}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition ${
                      active
                        ? 'bg-turf-500 text-slate-950'
                        : 'text-slate-400 hover:text-slate-100 hover:bg-pitch-850'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {label}
                  </button>
                );
              })}
            </div>

            <div className={tab === 'feed' ? 'block' : tab === 'chat' ? 'hidden lg:block' : 'hidden'}>
              <BallFeed balls={balls} loading={loading} />
            </div>

            <div className={tab === 'predict' ? 'block' : 'hidden'}>
              <PredictionsPanel
                matchId={MATCH_ID}
                scoreboard={scoreboard}
                leaderboard={leaderboard}
                lastOverResult={lastOverResult}
                user={user}
                token={token}
                onRequestAuth={() => setAuthOpen(true)}
              />
            </div>

            <div className={tab === 'ask' ? 'block' : 'hidden'}>
              <AskPanel matchId={MATCH_ID} />
            </div>
          </div>

          {/* Right Rail: Fan Chat (always visible on desktop, tabbed on mobile) */}
          <div className={tab === 'chat' ? 'block' : 'hidden lg:block lg:sticky lg:top-20'}>
            <ChatPanel
              matchId={MATCH_ID}
              messages={chat}
              user={user}
              token={token}
              onRequestAuth={() => setAuthOpen(true)}
            />
          </div>
        </div>
      </main>

      {/* Mobile Bottom Navigation */}
      <nav
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-pitch-950/95 backdrop-blur-md border-t border-slate-800"
        aria-label="Primary mobile navigation"
      >
        <div className="grid grid-cols-4 h-16">
          {(
            [
              { id: 'feed', label: 'Live', icon: Flame },
              { id: 'predict', label: 'Predict', icon: Trophy },
              { id: 'chat', label: 'Chat', icon: MessageSquare },
              { id: 'ask', label: 'Ask AI', icon: Sparkles },
            ] as const
          ).map(({ id, label, icon: Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`flex flex-col items-center justify-center gap-1 text-[11px] font-semibold transition ${
                  active ? 'text-turf-400' : 'text-slate-400 hover:text-slate-200'
                }`}
                aria-current={active ? 'page' : undefined}
              >
                <Icon className="w-5 h-5" />
                {label}
              </button>
            );
          })}
        </div>
      </nav>

      <FloatingScoreboard
        scoreboard={scoreboard}
        lastBall={balls[0]}
        visible={scrolledPastScoreboard && !miniDismissed}
        onDismiss={() => setMiniDismissed(true)}
        onJumpTop={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
      />

      <AuthModal open={authOpen} onClose={() => setAuthOpen(false)} onAuth={setSession} />
    </div>
  );
}
export default App;
