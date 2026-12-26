import { useEffect, useRef, useState } from 'react';
import type {
  BallRecord,
  ChatMessageRecord,
  InningsSummaryRecord,
  LeaderboardEntry,
  ScoreboardSnapshot,
  WsMessage,
} from '@krikbuzz/shared';
import { api, getWsUrl } from '../api';

export type ConnectionState = 'connecting' | 'live' | 'reconnecting' | 'offline';

const SNAPSHOT_STORAGE_KEY = (id: string) => `krikbuzz_snapshot_${id}`;

function readCachedSnapshot(matchId: string): ScoreboardSnapshot | null {
  try {
    const raw = localStorage.getItem(SNAPSHOT_STORAGE_KEY(matchId));
    return raw ? (JSON.parse(raw) as ScoreboardSnapshot) : null;
  } catch {
    return null;
  }
}

function writeCachedSnapshot(matchId: string, sb: ScoreboardSnapshot): void {
  try {
    localStorage.setItem(SNAPSHOT_STORAGE_KEY(matchId), JSON.stringify(sb));
  } catch {
    // ignore storage quota errors
  }
}

export function useMatchSocket(matchId: string) {
  const [scoreboard, setScoreboard] = useState<ScoreboardSnapshot | null>(() => readCachedSnapshot(matchId));
  const [balls, setBalls] = useState<BallRecord[]>([]);
  const [chat, setChat] = useState<ChatMessageRecord[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [summaries, setSummaries] = useState<InningsSummaryRecord[]>([]);
  const [lastOverResult, setLastOverResult] = useState<{
    innings: number;
    over: number;
    actualRuns: number;
    winningBucket: string;
  } | null>(null);
  const [connection, setConnection] = useState<ConnectionState>('connecting');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const lastSeqRef = useRef<number>(0);

  useEffect(() => {
    let active = true;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let attempt = 0;

    async function bootstrap() {
      try {
        const [detailRes, chatRes, lbRes] = await Promise.all([
          api.getMatchDetail(matchId),
          api.getChat(matchId),
          api.getLeaderboard(matchId),
        ]);
        if (!active) return;

        // Always fetch the latest 60 balls even when demo has run for hours (seq > 60)
        const startSince = Math.max(0, detailRes.scoreboard.lastSeq - 60);
        const { balls: initialBalls, scoreboard: initialSb } = await api.getBallsSince(matchId, startSince);
        if (!active) return;

        const latest = initialBalls.slice(-60);
        if (latest.length > 0) {
          // Record newest seq BEFORE reversing (never mutate before reading!)
          lastSeqRef.current = latest[latest.length - 1].seq;
        } else {
          lastSeqRef.current = initialSb.lastSeq;
        }
        setBalls([...latest].reverse());
        setScoreboard(initialSb);
        writeCachedSnapshot(matchId, initialSb);
        setChat(chatRes.messages);
        setLeaderboard(lbRes.leaderboard);
        setSummaries(detailRes.summaries);
        setError(null);
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to reach live match server');
        if (!navigator.onLine) setConnection('offline');
      } finally {
        if (active) setLoading(false);
      }
    }

    function connectWs() {
      if (!active) return;
      if (!navigator.onLine) {
        setConnection('offline');
        return;
      }

      setConnection(attempt === 0 ? 'connecting' : 'reconnecting');
      const socket = new WebSocket(getWsUrl(matchId, lastSeqRef.current));
      ws = socket;

      socket.onopen = () => {
        if (!active) return;
        attempt = 0;
        setConnection('live');
        setError(null);
      };

      socket.onmessage = (event) => {
        if (!active) return;
        let msg: WsMessage;
        try {
          msg = JSON.parse(String(event.data)) as WsMessage;
        } catch {
          return;
        }

        if (msg.type === 'ball') {
          // Strict client-side dedupe by monotonic seq
          if (msg.seq <= lastSeqRef.current) return;
          lastSeqRef.current = msg.seq;

          setScoreboard(msg.scoreboard);
          writeCachedSnapshot(matchId, msg.scoreboard);
          setBalls((prev) => {
            if (prev.some((b) => b.seq === msg.seq)) return prev;
            return [msg.ball, ...prev].slice(0, 60);
          });
        } else if (msg.type === 'commentary') {
          setBalls((prev) =>
            prev.map((b) =>
              b.seq === msg.seq ? { ...b, commentary: msg.text, commentarySource: msg.source } : b,
            ),
          );
        } else if (msg.type === 'chat') {
          setChat((prev) => {
            if (prev.some((c) => c.id === msg.message.id)) return prev;
            return [...prev, msg.message].slice(-80);
          });
        } else if (msg.type === 'prediction_scored') {
          setLeaderboard(msg.leaderboard);
          setLastOverResult({
            innings: msg.innings,
            over: msg.over,
            actualRuns: msg.actualRuns,
            winningBucket: msg.winningBucket,
          });
        } else if (msg.type === 'innings_summary') {
          setSummaries((prev) => {
            const filtered = prev.filter((s) => !(s.cycle === msg.summary.cycle && s.innings === msg.summary.innings));
            return [...filtered, msg.summary];
          });
        } else if (msg.type === 'snapshot') {
          setScoreboard(msg.scoreboard);
          writeCachedSnapshot(matchId, msg.scoreboard);
          setLeaderboard(msg.leaderboard);
          setSummaries(msg.summaries);
          if (msg.recentChat.length > 0) setChat(msg.recentChat);
        } else if (msg.type === 'cycle_reset') {
          setScoreboard(msg.scoreboard);
          writeCachedSnapshot(matchId, msg.scoreboard);
          setSummaries([]);
        }
      };

      socket.onclose = () => {
        if (!active) return;
        attempt += 1;
        setConnection(navigator.onLine ? 'reconnecting' : 'offline');
        const delay = Math.min(8000, 600 * 2 ** Math.min(attempt, 4)) + Math.floor(Math.random() * 400);
        reconnectTimer = window.setTimeout(connectWs, delay);
      };

      socket.onerror = () => {
        socket.close();
      };
    }

    const onOnline = () => {
      if (ws?.readyState !== WebSocket.OPEN) connectWs();
    };
    const onOffline = () => setConnection('offline');

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    void bootstrap().then(() => connectWs());

    return () => {
      active = false;
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      if (reconnectTimer !== null) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [matchId]);

  return {
    scoreboard,
    balls,
    chat,
    leaderboard,
    summaries,
    lastOverResult,
    connection,
    loading,
    error,
    setLeaderboard,
  };
}
