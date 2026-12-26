import { useState, type FormEvent } from 'react';
import { Eye, EyeOff, X } from 'lucide-react';
import type { UserPublic } from '@krikbuzz/shared';
import { api } from '../api';

interface Props {
  open: boolean;
  onClose: () => void;
  onAuth: (token: string, user: UserPublic) => void;
}

export function AuthModal({ open, onClose, onAuth }: Props) {
  const [mode, setMode] = useState<'login' | 'signup'>('signup');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  function switchMode(next: 'login' | 'signup') {
    setMode(next);
    setShowPassword(false);
    setError(null);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res =
        mode === 'signup'
          ? await api.signup({ email, password, name })
          : await api.login({ email, password });
      onAuth(res.token, res.user);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-title"
    >
      <div className="w-full max-w-sm rounded-2xl bg-pitch-900 border border-white/15 p-5 shadow-2xl">
        <div className="flex items-center justify-between mb-4">
          <h2 id="auth-title" className="text-lg font-bold text-white">
            {mode === 'signup' ? 'Join Krikbuzz Live' : 'Welcome back'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sign in dialog"
            className="p-1.5 rounded-lg hover:bg-white/10 text-slate-400"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-pitch-950 border border-white/10 mb-4 text-xs font-semibold">
          <button
            type="button"
            onClick={() => switchMode('signup')}
            className={`py-1.5 rounded-lg transition ${mode === 'signup' ? 'bg-turf-500 text-slate-950' : 'text-slate-400'}`}
          >
            Sign up
          </button>
          <button
            type="button"
            onClick={() => switchMode('login')}
            className={`py-1.5 rounded-lg transition ${mode === 'login' ? 'bg-turf-500 text-slate-950' : 'text-slate-400'}`}
          >
            Log in
          </button>
        </div>

        <form onSubmit={submit} className="space-y-3">
          {mode === 'signup' && (
            <div>
              <label className="block text-xs text-slate-300 mb-1" htmlFor="auth-name">Name</label>
              <input
                id="auth-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Shubham"
                className="w-full rounded-xl bg-pitch-950 border border-white/10 px-3 py-2 text-sm text-white"
              />
            </div>
          )}

          <div>
            <label className="block text-xs text-slate-300 mb-1" htmlFor="auth-email">Email</label>
            <input
              id="auth-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="fan@krikbuzz.live"
              className="w-full rounded-xl bg-pitch-950 border border-white/10 px-3 py-2 text-sm text-white"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-300 mb-1" htmlFor="auth-pass">Password</label>
            <div className="relative">
              <input
                id="auth-pass"
                type={showPassword ? 'text' : 'password'}
                required
                minLength={6}
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 6 characters"
                className="w-full rounded-xl bg-pitch-950 border border-white/10 pl-3 pr-10 py-2 text-sm text-white placeholder:text-slate-500"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                aria-pressed={showPassword}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {error && (
            <div role="alert" className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-xl bg-turf-500 hover:bg-turf-400 text-slate-950 font-bold py-2.5 text-sm disabled:opacity-50 transition"
          >
            {loading ? 'Please wait…' : mode === 'signup' ? 'Create Fan Account' : 'Log In'}
          </button>
        </form>
      </div>
    </div>
  );
}
