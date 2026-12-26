import type {
  BallRecord,
  ChatMessageRecord,
  InningsScorecard,
  InningsSummaryRecord,
  LeaderboardEntry,
  PredictionBucket,
  PredictionRecord,
  ScoreboardSnapshot,
  UserPublic,
} from '@krikbuzz/shared';

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') || '';

export function getWsUrl(matchId: string, since?: number | null): string {
  const explicit = (import.meta.env.VITE_WS_URL as string | undefined)?.trim();
  const base = explicit
    ? explicit.replace(/\/$/, '')
    : `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}/ws`;
  const params = new URLSearchParams({ matchId });
  if (typeof since === 'number' && Number.isFinite(since)) {
    params.set('since', String(since));
  }
  return `${base}?${params.toString()}`;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly payload?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(path: string, opts?: RequestInit, token?: string | null): Promise<T> {
  const headers: Record<string, string> = {
    ...(opts?.body ? { 'Content-Type': 'application/json' } : {}),
    ...(opts?.headers as Record<string, string> | undefined),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${API_BASE}${path}`, { ...opts, headers });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new ApiError(
      typeof data.error === 'string' ? data.error : `Request failed (${res.status})`,
      res.status,
      data,
    );
  }
  return data as T;
}

export const api = {
  signup(body: { email: string; password: string; name: string }) {
    return request<{ token: string; user: UserPublic }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },
  login(body: { email: string; password: string }) {
    return request<{ token: string; user: UserPublic }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },
  me(token: string) {
    return request<{ user: UserPublic }>('/api/auth/me', undefined, token);
  },
  getBallsSince(matchId: string, since = 0) {
    return request<{ balls: BallRecord[]; scoreboard: ScoreboardSnapshot }>(
      `/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}&limit=60`,
    );
  },
  getMatchDetail(matchId: string) {
    return request<{
      scoreboard: ScoreboardSnapshot;
      innings1Scorecard?: InningsScorecard;
      innings2Scorecard?: InningsScorecard;
      summaries: InningsSummaryRecord[];
    }>(
      `/api/matches/${encodeURIComponent(matchId)}`,
    );
  },
  getLeaderboard(matchId: string) {
    return request<{ leaderboard: LeaderboardEntry[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/leaderboard`,
    );
  },
  getMyPredictions(matchId: string, token: string) {
    return request<{ predictions: PredictionRecord[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions/me`,
      undefined,
      token,
    );
  },
  submitPrediction(matchId: string, body: { innings: number; over: number; bucket: PredictionBucket }, token: string) {
    return request<{ prediction: PredictionRecord }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions`,
      { method: 'POST', body: JSON.stringify(body) },
      token,
    );
  },
  getChat(matchId: string) {
    return request<{ messages: ChatMessageRecord[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`,
    );
  },
  sendChat(matchId: string, text: string, token: string) {
    return request<{ message: ChatMessageRecord }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`,
      { method: 'POST', body: JSON.stringify({ text }) },
      token,
    );
  },
  askMatch(matchId: string, question: string) {
    return request<{ answer: string; cached?: boolean; source?: string }>(
      `/api/matches/${encodeURIComponent(matchId)}/ask`,
      { method: 'POST', body: JSON.stringify({ question }) },
    );
  },
  simulateBall(
    matchId: string,
    body: { runsOffBat?: number; extraType?: string; isWicket?: boolean },
    token: string,
  ) {
    return request<{ ball: BallRecord; scoreboard: ScoreboardSnapshot }>(
      `/api/matches/${encodeURIComponent(matchId)}/simulate`,
      { method: 'POST', body: JSON.stringify(body) },
      token,
    );
  },
  getVapidKey() {
    return request<{ enabled: boolean; publicKey: string | null }>('/api/push/vapid-public-key');
  },
  subscribePush(sub: PushSubscriptionJSON, token?: string | null) {
    return request<{ subscribed: boolean }>(
      '/api/push/subscribe',
      { method: 'POST', body: JSON.stringify(sub) },
      token,
    );
  },
};
