import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { api } from '../api';

interface Props {
  matchId: string;
  token: string;
}

export function AdminPanel({ matchId, token }: Props) {
  const [busy, setBusy] = useState(false);

  async function trigger(body: { runsOffBat?: number; extraType?: string; isWicket?: boolean }) {
    setBusy(true);
    try {
      await api.simulateBall(matchId, body, token);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl bg-amber-500/5 border border-amber-500/25 p-3">
      <div className="flex items-center gap-2 text-xs font-semibold text-amber-300 mb-2">
        <ShieldCheck className="w-4 h-4" />
        Admin Simulator Controls
      </div>
      <div className="flex flex-wrap gap-1.5">
        {[
          { label: 'Dot', body: { runsOffBat: 0 } },
          { label: '1', body: { runsOffBat: 1 } },
          { label: '4', body: { runsOffBat: 4 } },
          { label: '6', body: { runsOffBat: 6 } },
          { label: 'Wide', body: { runsOffBat: 0, extraType: 'wd' } },
          { label: 'Wicket', body: { runsOffBat: 0, isWicket: true } },
        ].map((btn) => (
          <button
            key={btn.label}
            type="button"
            disabled={busy}
            onClick={() => void trigger(btn.body)}
            className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-200 disabled:opacity-50 transition"
          >
            {btn.label}
          </button>
        ))}
      </div>
    </section>
  );
}
