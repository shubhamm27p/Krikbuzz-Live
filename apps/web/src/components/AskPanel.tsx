import { useState, type FormEvent } from 'react';
import { Mic, MicOff, Sparkles, Volume2 } from 'lucide-react';
import { api } from '../api';

interface Props {
  matchId: string;
}

interface QAPair {
  id: number;
  question: string;
  answer: string;
  cached?: boolean;
  source?: string;
}

const SUGGESTIONS = [
  'Who is the top scorer?',
  'Who is the best bowler?',
  'What happened in the last over?',
  'What is the current run rate?',
];

export function AskPanel({ matchId }: Props) {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const [speakOut, setSpeakOut] = useState(false);
  const [items, setItems] = useState<QAPair[]>([]);
  const [error, setError] = useState<string | null>(null);

  const SpeechRecognitionCtor =
    typeof window !== 'undefined'
      ? (window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike }).SpeechRecognition ??
        (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionLike }).webkitSpeechRecognition
      : undefined;

  async function ask(q: string) {
    const trimmed = q.trim();
    if (!trimmed) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.askMatch(matchId, trimmed);
      setItems((prev) => [
        { id: Date.now(), question: trimmed, answer: res.answer, cached: res.cached, source: res.source },
        ...prev,
      ]);
      setQuestion('');
      if (speakOut && typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(new SpeechSynthesisUtterance(res.answer));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to ask right now');
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void ask(question);
  }

  // Bonus: Voice "Ask the match"
  function startVoice() {
    if (!SpeechRecognitionCtor || listening) return;
    const rec = new SpeechRecognitionCtor();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.onstart = () => setListening(true);
    rec.onend = () => setListening(false);
    rec.onerror = () => {
      setListening(false);
      setError('Could not capture voice input — please try typing your question.');
    };
    rec.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript ?? '';
      if (transcript) {
        setQuestion(transcript);
        void ask(transcript);
      }
    };
    rec.start();
  }

  return (
    <section className="rounded-2xl bg-pitch-900 border border-slate-800 p-5 space-y-4 shadow-sm" aria-label="Ask the match">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-white flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-turf-400" />
            Ask the Match
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Grounded strictly in recorded ball-by-ball stats.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setSpeakOut((v) => !v)}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border transition ${
            speakOut
              ? 'bg-turf-500/15 border-turf-400/50 text-turf-300'
              : 'bg-pitch-850 border-slate-800 text-slate-400 hover:text-slate-200'
          }`}
          aria-pressed={speakOut}
        >
          <Volume2 className="w-3.5 h-3.5" />
          Read aloud
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => void ask(s)}
            className="text-xs px-3 py-1.5 rounded-full bg-pitch-850 hover:bg-pitch-800 border border-slate-800 text-slate-200 transition"
          >
            {s}
          </button>
        ))}
      </div>

      <form onSubmit={handleSubmit} className="flex gap-2">
        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask about scorers, bowlers, overs…"
          aria-label="Ask a question about the match"
          className="flex-1 rounded-xl bg-pitch-950 border border-slate-800 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500"
        />
        {SpeechRecognitionCtor && (
          <button
            type="button"
            onClick={startVoice}
            aria-label={listening ? 'Listening' : 'Ask with voice'}
            className={`rounded-xl px-3 border transition ${
              listening
                ? 'bg-rose-500/20 border-rose-400 text-rose-300 animate-pulse'
                : 'bg-pitch-850 border-slate-800 text-slate-200 hover:bg-pitch-800'
            }`}
          >
            {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>
        )}
        <button
          type="submit"
          disabled={loading}
          className="rounded-xl bg-turf-500 hover:bg-turf-400 text-slate-950 font-semibold px-4 text-sm disabled:opacity-50 transition"
        >
          {loading ? '…' : 'Ask'}
        </button>
      </form>

      {error && (
        <div role="alert" className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-3 py-2">
          {error}
        </div>
      )}

      {items.length > 0 && (
        <div className="space-y-2.5 max-h-80 overflow-y-auto pt-1">
          {items.map((item) => (
            <div key={item.id} className="rounded-xl bg-pitch-850 border border-slate-800 p-3.5 text-sm space-y-1.5">
              <div className="text-xs font-medium text-slate-400">{item.question}</div>
              <div className="text-slate-100 leading-relaxed">{item.answer}</div>
              <div className="flex items-center gap-2 text-[10px] text-slate-500 uppercase tracking-wider">
                <span>{item.source}</span>
                {item.cached && <span className="text-turf-400">cached</span>}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  onresult: ((event: { results?: ArrayLike<ArrayLike<{ transcript?: string }>> }) => void) | null;
  start(): void;
}
