import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Send, ShieldAlert } from 'lucide-react';
import type { ChatMessageRecord, UserPublic } from '@krikbuzz/shared';
import { ApiError, api } from '../api';

interface Props {
  matchId: string;
  messages: ChatMessageRecord[];
  user: UserPublic | null;
  token: string | null;
  onRequestAuth: () => void;
}

function avatarColor(name: string): string {
  const palette = [
    'bg-sky-500/20 text-sky-300',
    'bg-emerald-500/20 text-emerald-300',
    'bg-amber-500/20 text-amber-300',
    'bg-purple-500/20 text-purple-300',
    'bg-rose-500/20 text-rose-300',
  ];
  let sum = 0;
  for (let i = 0; i < name.length; i++) sum += name.charCodeAt(i);
  return palette[sum % palette.length];
}

export function ChatPanel({ matchId, messages, user, token, onRequestAuth }: Props) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'warn' | 'err'; text: string } | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    if (!token) {
      onRequestAuth();
      return;
    }
    const trimmed = text.trim();
    if (!trimmed) return;

    setSending(true);
    setNotice(null);
    try {
      await api.sendChat(matchId, trimmed, token);
      setText('');
    } catch (err) {
      if (err instanceof ApiError && err.status === 422) {
        setNotice({
          kind: 'err',
          text: `Blocked by moderation: ${String(err.payload?.reason ?? 'Keep fan chat respectful.')}`,
        });
      } else if (err instanceof ApiError && err.status === 429) {
        setNotice({
          kind: 'warn',
          text: err.message,
        });
      } else {
        setNotice({
          kind: 'err',
          text: err instanceof Error ? err.message : 'Failed to send message',
        });
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <section
      className="rounded-2xl bg-pitch-900 border border-slate-800 flex flex-col h-[460px] lg:h-[580px] shadow-sm"
      aria-label="Live fan chat"
    >
      <div className="px-4 py-3.5 border-b border-slate-800 flex items-center justify-between">
        <h2 className="text-sm font-semibold text-white">Fan Chat</h2>
        <span className="text-[11px] text-slate-400">{messages.length} msgs · Moderated</span>
      </div>

      <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
        {messages.length === 0 ? (
          <p className="text-xs text-slate-500 text-center py-12">
            No messages yet — kick off the banter!
          </p>
        ) : (
          messages.map((m) => {
            const mine = m.userId === user?.id;
            const initial = (m.userName.trim()[0] ?? 'F').toUpperCase();
            return (
              <div
                key={m.id}
                className={`flex items-start gap-2.5 ${mine ? 'flex-row-reverse' : ''}`}
              >
                <div
                  className={`w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0 mt-0.5 ${
                    mine ? 'bg-turf-500 text-slate-950' : avatarColor(m.userName)
                  }`}
                  aria-hidden="true"
                >
                  {initial}
                </div>
                <div
                  className={`rounded-2xl px-3.5 py-2 text-xs max-w-[82%] ${
                    mine
                      ? 'bg-turf-500/15 border border-turf-500/30 text-slate-100 rounded-tr-sm'
                      : 'bg-pitch-850 border border-slate-800 text-slate-200 rounded-tl-sm'
                  }`}
                >
                  <div className="flex items-center justify-between gap-3 mb-0.5">
                    <span className={`font-semibold ${mine ? 'text-turf-300' : 'text-slate-100'}`}>
                      {m.userName}
                    </span>
                    <span className="text-[10px] text-slate-500">
                      {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                  <p className="leading-relaxed break-words text-slate-300">{m.text}</p>
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {notice && (
        <div
          role="alert"
          className={`mx-3 mb-2 px-3 py-2 rounded-lg text-xs flex items-center gap-2 border ${
            notice.kind === 'err'
              ? 'bg-rose-500/10 border-rose-500/25 text-rose-200'
              : 'bg-amber-500/10 border-amber-500/25 text-amber-200'
          }`}
        >
          <ShieldAlert className="w-4 h-4 shrink-0" />
          <span>{notice.text}</span>
        </div>
      )}

      <form onSubmit={handleSend} className="p-3 border-t border-slate-800 flex gap-2">
        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={user ? 'Write a message…' : 'Sign in to join chat…'}
          maxLength={400}
          aria-label="Chat message"
          className="flex-1 rounded-xl bg-pitch-950 border border-slate-800 px-3 py-2 text-sm text-white placeholder:text-slate-500"
        />
        <button
          type="submit"
          disabled={sending}
          aria-label="Send message"
          className="inline-flex items-center justify-center rounded-xl bg-turf-500 hover:bg-turf-400 text-slate-950 font-semibold px-3.5 py-2 disabled:opacity-50 transition"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </section>
  );
}
