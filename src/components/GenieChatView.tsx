import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Clock,
  Cloud,
  CloudRain,
  Flame,
  Loader2,
  Mic,
  Plus,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Square,
  Sun,
  UtensilsCrossed,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  Cart,
  ChatDishSuggestion,
  ChatMessage,
  CityWeatherSuggestions,
  Order,
  OrderPreview,
  PreferenceMemory,
  ToolTrace,
  User,
} from '../types.ts';
import { api, getAuthToken } from '../lib/api.ts';

interface GenieChatViewProps {
  user: User;
  messages: ChatMessage[];
  memory: PreferenceMemory | null;
  onMessagesChange: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  onCartUpdated: (cart: Cart) => void;
  onPreviewCreated: (preview: OrderPreview) => void;
  onOrderPlaced: (order: Order) => void;
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
}

function getTimeSuggestion(): string {
  const h = new Date().getHours();
  if (h >= 6 && h < 11) return 'Crispy breakfast dosa under ₹250';
  if (h >= 11 && h < 16) return 'Order something spicy under ₹300 that arrives in 30 minutes';
  if (h >= 16 && h < 19) return 'Light evening street chaat under ₹200, no peanuts';
  return 'Cozy veg dinner under ₹400 that is safe for my diet';
}

function spiceLabel(level: number): string {
  if (level <= 0) return 'Mild';
  if (level === 1) return 'Light spice';
  if (level === 2) return 'Medium';
  if (level === 3) return 'Spicy';
  return 'Very spicy';
}

function formatSec(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** Safe React inline formatter for **bold**, *italic*, and `code` (no HTML injection). */
function renderInlineTokens(line: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(line.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={`${keyPrefix}-b-${idx}`} className="font-semibold text-[#24141B]">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(
        <span key={`${keyPrefix}-i-${idx}`} className="font-medium text-[#24141B]">
          {token.slice(1, -1)}
        </span>
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={`${keyPrefix}-c-${idx}`}
          className="rounded bg-[#FCEBF2] px-1.5 py-0.5 font-mono text-[11px] text-[#AE2F59]"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    lastIndex = match.index + token.length;
    idx += 1;
  }

  if (lastIndex < line.length) {
    nodes.push(line.slice(lastIndex));
  }
  return nodes;
}

/** Clean block-level renderer for Genie's conversational replies (bullets + paragraphs). */
function FormattedChatText({ text }: { text: string }) {
  const lines = text.split(/\r?\n/);
  const blocks: Array<{ kind: 'p' | 'ul'; items: string[] }> = [];

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const bulletMatch = trimmed.match(/^(?:[-*•]|\d+\.)\s+(.*)$/);
    if (bulletMatch) {
      const last = blocks[blocks.length - 1];
      if (last && last.kind === 'ul') {
        last.items.push(bulletMatch[1]);
      } else {
        blocks.push({ kind: 'ul', items: [bulletMatch[1]] });
      }
    } else {
      blocks.push({ kind: 'p', items: [trimmed] });
    }
  }

  return (
    <div className="space-y-2 text-sm leading-relaxed text-[#24141B]">
      {blocks.map((block, bIdx) =>
        block.kind === 'ul' ? (
          <ul key={bIdx} className="space-y-1.5 pl-0.5">
            {block.items.map((item, iIdx) => (
              <li key={iIdx} className="flex items-start gap-2">
                <span className="mt-[9px] h-1 w-1 shrink-0 rounded-full bg-[#C83E6B]" />
                <span className="min-w-0 flex-1">{renderInlineTokens(item, `${bIdx}-${iIdx}`)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p key={bIdx}>{renderInlineTokens(block.items[0], `p-${bIdx}`)}</p>
        )
      )}
    </div>
  );
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Could not read recorded audio.'));
    reader.readAsDataURL(blob);
  });
}

export function GenieChatView({
  user,
  messages,
  memory,
  onMessagesChange,
  onCartUpdated,
  onPreviewCreated,
  onOrderPlaced,
}: GenieChatViewProps) {
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [addingDishId, setAddingDishId] = useState<string | null>(null);
  const [addedDishIds, setAddedDishIds] = useState<Record<string, boolean>>({});
  const [speakReplies, setSpeakReplies] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [weather, setWeather] = useState<CityWeatherSuggestions | null>(null);
  const [playingMsgId, setPlayingMsgId] = useState<string | null>(null);
  const [loadingAudioMsgId, setLoadingAudioMsgId] = useState<string | null>(null);

  // Voice recording / transcription state
  const [recording, setRecording] = useState(false);
  const [recordSec, setRecordSec] = useState(0);
  const [transcribing, setTranscribing] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Subtle opt-in developer detail drawer for a single message (hidden by default)
  const [showTraceFor, setShowTraceFor] = useState<Record<string, boolean>>({});

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  useEffect(() => {
    if (!sending) {
      setElapsedSec(0);
      return;
    }
    const started = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSec((Date.now() - started) / 1000);
    }, 200);
    return () => window.clearInterval(timer);
  }, [sending]);

  useEffect(() => {
    if (!recording) {
      setRecordSec(0);
      return;
    }
    const started = Date.now();
    const timer = window.setInterval(() => {
      setRecordSec((Date.now() - started) / 1000);
    }, 250);
    return () => window.clearInterval(timer);
  }, [recording]);

  useEffect(() => {
    let active = true;
    api
      .weather(user.city)
      .then((res) => {
        if (active) setWeather(res);
      })
      .catch(() => {
        if (active) setWeather(null);
      });
    return () => {
      active = false;
    };
  }, [user.city]);

  useEffect(() => {
    return () => {
      mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
      recognitionRef.current?.stop();
      audioPlayerRef.current?.pause();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  function stopSpeaking() {
    if (audioPlayerRef.current) {
      audioPlayerRef.current.pause();
      audioPlayerRef.current.currentTime = 0;
      audioPlayerRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setPlayingMsgId(null);
    setLoadingAudioMsgId(null);
  }

  function speakBrowserFallback(text: string, msgId: string) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setPlayingMsgId(null);
      return;
    }
    window.speechSynthesis.cancel();
    const clean = text.replace(/[#*`]/g, '').replace(/₹/g, 'rupees ').slice(0, 320);
    const utter = new SpeechSynthesisUtterance(clean);
    utter.lang = 'en-IN';
    utter.rate = 1.02;
    utter.onend = () => setPlayingMsgId((prev) => (prev === msgId ? null : prev));
    utter.onerror = () => setPlayingMsgId((prev) => (prev === msgId ? null : prev));
    setPlayingMsgId(msgId);
    window.speechSynthesis.speak(utter);
  }

  async function playVoiceReply(text: string, msgId: string, force = false) {
    if (!force && !speakReplies) return;
    if (playingMsgId === msgId || loadingAudioMsgId === msgId) {
      stopSpeaking();
      return;
    }
    stopSpeaking();
    const clean = text.trim();
    if (!clean) return;

    setLoadingAudioMsgId(msgId);
    try {
      const clip = await api.speak(clean.slice(0, 500));
      const audio = new Audio(`data:${clip.mimeType};base64,${clip.audioBase64}`);
      audioPlayerRef.current = audio;
      audio.onended = () => {
        setPlayingMsgId((prev) => (prev === msgId ? null : prev));
        audioPlayerRef.current = null;
      };
      audio.onerror = () => {
        audioPlayerRef.current = null;
        speakBrowserFallback(clean, msgId);
      };
      setLoadingAudioMsgId(null);
      setPlayingMsgId(msgId);
      await audio.play();
    } catch {
      setLoadingAudioMsgId(null);
      speakBrowserFallback(clean, msgId);
    }
  }

  function stopActiveStream() {
    mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    mediaStreamRef.current = null;
  }

  function fallbackSpeechRecognition() {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Ctor) {
      setMicError(
        'Voice input is unavailable in this browser. Check microphone permission or type your order.'
      );
      return;
    }
    try {
      const rec = new Ctor();
      rec.lang = 'en-IN';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onresult = (ev) => {
        const transcript = ev.results?.[0]?.[0]?.transcript?.trim();
        if (transcript) {
          setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
          setMicError(null);
        }
      };
      rec.onerror = (ev) => {
        setRecording(false);
        const code = ev?.error || '';
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          setMicError('Microphone permission denied. Allow mic access in your browser settings.');
        } else if (code === 'no-speech') {
          setMicError('No speech heard. Tap the mic and try speaking clearly.');
        } else {
          setMicError('Voice capture stopped before hearing words. Please try again.');
        }
      };
      rec.onend = () => setRecording(false);
      recognitionRef.current = rec;
      setMicError(null);
      setRecording(true);
      rec.start();
    } catch {
      setRecording(false);
      setMicError('Could not start voice recognition. Allow microphone access and retry.');
    }
  }

  async function toggleVoiceInput() {
    setMicError(null);

    if (transcribing) return;

    // Stop active MediaRecorder or SpeechRecognition
    if (recording) {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
        return;
      }
      if (recognitionRef.current) {
        recognitionRef.current.stop();
        setRecording(false);
        return;
      }
      setRecording(false);
      return;
    }

    // Prefer MediaRecorder + Gemini server transcription (works for English/Hindi/Hinglish across browsers)
    if (
      typeof navigator !== 'undefined' &&
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === 'function' &&
      typeof MediaRecorder !== 'undefined'
    ) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        mediaStreamRef.current = stream;

        const preferredMime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find(
          (m) => {
            try {
              return MediaRecorder.isTypeSupported(m);
            } catch {
              return false;
            }
          }
        );

        const recorder = preferredMime
          ? new MediaRecorder(stream, { mimeType: preferredMime })
          : new MediaRecorder(stream);

        audioChunksRef.current = [];
        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            audioChunksRef.current.push(ev.data);
          }
        };

        recorder.onstop = async () => {
          setRecording(false);
          stopActiveStream();
          const mimeType = recorder.mimeType || preferredMime || 'audio/webm';
          const blob = new Blob(audioChunksRef.current, { type: mimeType });
          audioChunksRef.current = [];

          if (blob.size < 400) {
            setMicError('Recording was too short. Hold or speak for at least 1 second.');
            return;
          }

          setTranscribing(true);
          try {
            const audioBase64 = await blobToBase64(blob);
            const token = getAuthToken();
            const res = await fetch('/api/agent/transcribe', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
              },
              body: JSON.stringify({ audioBase64, mimeType }),
            });
            const data = (await res.json().catch(() => ({}))) as { text?: string; error?: string };
            if (!res.ok) {
              throw new Error(data.error || `Transcription failed (${res.status})`);
            }
            const transcript = (data.text || '').trim();
            if (!transcript) {
              setMicError('Could not catch any words. Please try speaking closer to the mic.');
            } else {
              setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
              setMicError(null);
            }
          } catch (err) {
            setMicError(
              err instanceof Error
                ? err.message
                : 'Could not transcribe voice recording. Please try typing.'
            );
          } finally {
            setTranscribing(false);
          }
        };

        mediaRecorderRef.current = recorder;
        recorder.start();
        setRecording(true);
      } catch (err) {
        stopActiveStream();
        const name = err instanceof DOMException ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setMicError(
            'Microphone permission blocked. Click the lock/mic icon in your browser address bar to allow access.'
          );
          return;
        }
        if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setMicError('No microphone detected on this device.');
          return;
        }
        // Try browser SpeechRecognition fallback if MediaRecorder fails for another reason
        fallbackSpeechRecognition();
      }
      return;
    }

    fallbackSpeechRecognition();
  }

  async function handleQuickAddDish(dish: ChatDishSuggestion) {
    setActionError(null);
    setAddingDishId(dish.dish_id);
    try {
      const res = await api.addToCart(dish.dish_id, 1, false);
      onCartUpdated(res.cart);
      setAddedDishIds((prev) => ({ ...prev, [dish.dish_id]: true }));
      window.setTimeout(() => {
        setAddedDishIds((prev) => ({ ...prev, [dish.dish_id]: false }));
      }, 2200);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not add dish to cart.';
      // If cart holds another restaurant, offer clear message instead of silently failing
      if (msg.toLowerCase().includes('another restaurant') || msg.toLowerCase().includes('different restaurant')) {
        try {
          const replaced = await api.addToCart(dish.dish_id, 1, true);
          onCartUpdated(replaced.cart);
          setAddedDishIds((prev) => ({ ...prev, [dish.dish_id]: true }));
          return;
        } catch (replaceErr) {
          setActionError(
            replaceErr instanceof Error ? replaceErr.message : 'Could not replace cart item.'
          );
          return;
        }
      }
      setActionError(msg);
    } finally {
      setAddingDishId(null);
    }
  }

  async function sendPrompt(promptText: string) {
    const text = promptText.trim();
    if (!text || sending) return;

    setInput('');
    setActionError(null);
    setSending(true);

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text,
    };
    const assistantId = `a_${Date.now() + 1}`;
    const placeholder: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      text: '',
      traces: [],
      guardrailAlerts: [],
      isStreaming: true,
    };

    const historyPayload = messages
      .filter((m) => m.text.trim())
      .slice(-10)
      .map((m) => ({ role: m.role, text: m.text }));

    onMessagesChange((prev) => [...prev, userMsg, placeholder]);

    try {
      const token = getAuthToken();
      const res = await fetch('/api/agent/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ message: text, history: historyPayload }),
      });

      if (!res.ok || !res.body) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody?.error || `Chat request failed (${res.status})`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let finalReplyText = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split('\n\n');
        buffer = frames.pop() ?? '';

        for (const frame of frames) {
          const line = frame
            .split('\n')
            .find((l) => l.startsWith('data:'));
          if (!line) continue;
          const jsonStr = line.slice(5).trim();
          if (!jsonStr) continue;

          let evt: Record<string, unknown>;
          try {
            evt = JSON.parse(jsonStr) as Record<string, unknown>;
          } catch {
            continue;
          }

          if (evt.type === 'status') {
            const statusText = String(evt.text || '');
            onMessagesChange((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, statusText } : m))
            );
          } else if (evt.type === 'text_delta') {
            const delta = String(evt.text || '');
            finalReplyText += delta;
            onMessagesChange((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, text: m.text + delta, statusText: undefined }
                  : m
              )
            );
          } else if (evt.type === 'tool_result') {
            const trace = evt.trace as ToolTrace;
            onMessagesChange((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, traces: [...(m.traces || []), trace] }
                  : m
              )
            );
          } else if (evt.type === 'guardrail_block') {
            const alert = {
              code: String(evt.code || 'GUARDRAIL'),
              message: String(evt.message || 'Blocked by safety guardrail.'),
            };
            onMessagesChange((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, guardrailAlerts: [...(m.guardrailAlerts || []), alert] }
                  : m
              )
            );
          } else if (evt.type === 'cart_update') {
            onCartUpdated(evt.cart as Cart);
          } else if (evt.type === 'confirmation_required') {
            const preview = evt.preview as OrderPreview;
            onPreviewCreated(preview);
            onMessagesChange((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, preview } : m))
            );
          } else if (evt.type === 'order_update') {
            onOrderPlaced(evt.order as Order);
          } else if (evt.type === 'done') {
            const latency =
              typeof evt.totalLatencyMs === 'number' ? evt.totalLatencyMs : undefined;
            const suggestions = Array.isArray(evt.suggestions)
              ? (evt.suggestions as ChatDishSuggestion[])
              : [];
            const quickReplies = Array.isArray(evt.quickReplies)
              ? (evt.quickReplies as string[])
              : [];
            onMessagesChange((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      isStreaming: false,
                      latencyMs: latency,
                      suggestions,
                      quickReplies,
                      text: String(evt.reply || m.text),
                    }
                  : m
              )
            );
            if (evt.cart) onCartUpdated(evt.cart as Cart);
            void playVoiceReply(String(evt.reply || finalReplyText), assistantId, false);
          } else if (evt.type === 'error') {
            onMessagesChange((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      isStreaming: false,
                      text: `Could not reach Genie right now: ${String(
                        evt.message || 'Unknown error'
                      )}`,
                    }
                  : m
              )
            );
          }
        }
      }
    } catch (err) {
      onMessagesChange((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? {
                ...m,
                isStreaming: false,
                text: err instanceof Error ? err.message : 'Something went wrong. Please retry.',
              }
            : m
        )
      );
    } finally {
      setSending(false);
    }
  }

  const quickPrompts = weather?.suggestions?.length
    ? weather.suggestions
    : [
        { label: 'For right now', prompt: getTimeSuggestion(), lang: 'en' as const },
        {
          label: 'Hinglish',
          prompt: 'Kuch teekha veg biryani under ₹300, jaldi chahiye',
          lang: 'hinglish' as const,
        },
        {
          label: 'Ask Genie',
          prompt: 'Order from Spice House 7, whatever they recommend',
          lang: 'en' as const,
        },
        {
          label: 'Group meal',
          prompt: 'Order 6 paneer biryanis for dinner with friends',
          lang: 'en' as const,
        },
      ];

  const WeatherIcon =
    weather?.mood === 'rainy'
      ? CloudRain
      : weather?.mood === 'hot'
        ? Sun
        : weather?.available
          ? Cloud
          : Clock;

  const lastMessageId = messages[messages.length - 1]?.id;

  return (
    <div className="flex h-full flex-col rounded-2xl border border-[#F0D4E0] bg-white/90 shadow-[0_12px_36px_-18px_rgba(200,62,107,0.16)] backdrop-blur-md">
      {/* Compact context bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F4DCE6] px-5 py-3.5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-[#D94B7A] to-[#B5305C] text-white shadow-xs">
            <UtensilsCrossed className="h-4 w-4" />
          </div>
          <div>
            <h2 className="font-display text-sm font-semibold text-[#24141B]">Genie Assistant</h2>
            <p className="text-[11px] text-[#664B57]">
              {user.city}
              {weather?.available && weather.temperature_c !== null
                ? ` · ${Math.round(weather.temperature_c)}°C ${weather.condition}`
                : ''}{' '}
              · {user.diet.toUpperCase()}
              {user.allergens.length > 0
                ? ` · Avoid ${user.allergens.join(', ')}`
                : ' · No allergen blocks'}{' '}
              · Budget ₹{user.budget}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setSpeakReplies((v) => {
                if (v) stopSpeaking();
                return !v;
              });
            }}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition ${
              speakReplies
                ? 'border-[#C83E6B]/40 bg-[#FDEBF1] text-[#C83E6B]'
                : 'border-[#F0D4E0] text-[#664B57] hover:bg-[#FFF5F9]'
            }`}
            title="Auto-read Genie replies aloud with natural voice"
          >
            {speakReplies ? (
              <Volume2 className="h-3.5 w-3.5" />
            ) : (
              <VolumeX className="h-3.5 w-3.5" />
            )}
            Voice out
          </button>
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => {
                stopSpeaking();
                onMessagesChange([]);
                setShowTraceFor({});
                setActionError(null);
              }}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#F0D4E0] px-2.5 text-xs font-medium text-[#664B57] transition hover:bg-[#FFF5F9]"
            >
              <RotateCcw className="h-3 w-3" />
              New chat
            </button>
          )}
        </div>
      </div>

      {/* Messages area */}
      <div className="twiggy-scroll flex-1 space-y-5 overflow-y-auto px-5 py-5">
        {messages.length === 0 ? (
          <div className="mx-auto flex max-w-xl flex-col items-center justify-center py-8 text-center">
            <h1 className="font-display text-2xl font-semibold tracking-tight text-[#24141B] sm:text-3xl">
              What are you craving in {user.city}?
            </h1>
            <p className="mt-2 max-w-md text-sm leading-relaxed text-[#664B57]">
              Speak or type in English or Hinglish. Genie asks clarifying questions, handles multi-turn edits, protects your diet &amp; allergens, and always confirms before ordering.
            </p>

            {weather && (
              <div className="mt-4 inline-flex max-w-full items-center gap-2 rounded-full border border-[#F0D4E0] bg-[#FFF5F9]/90 px-3.5 py-1.5 text-xs font-medium text-[#664B57]">
                <WeatherIcon className="h-3.5 w-3.5 shrink-0 text-[#C83E6B]" />
                <span className="truncate">{weather.headline}</span>
              </div>
            )}

            {memory && memory.top_dishes.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  void sendPrompt(
                    `Reorder my usual ${memory.top_dishes[0].dish_name} from ${memory.favorite_restaurant.name}`
                  )
                }
                className="mt-4 inline-flex items-center gap-2 rounded-xl border border-[#C83E6B]/30 bg-[#FDEBF1] px-4 py-2 text-xs font-medium text-[#AE2F59] transition hover:bg-[#F9DCE7]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Your usual from {memory.favorite_restaurant.name}? ({memory.top_dishes[0].dish_name})
              </button>
            )}

            <div className="mt-5 grid w-full grid-cols-1 gap-2 sm:grid-cols-2">
              {quickPrompts.map((item) => (
                <button
                  key={item.prompt}
                  type="button"
                  onClick={() => void sendPrompt(item.prompt)}
                  className="rounded-xl border border-[#F0D4E0] bg-[#FFF5F9]/60 px-3.5 py-3 text-left transition hover:border-[#C83E6B]/40 hover:bg-[#FFF5F9]"
                >
                  <div className="mb-1 flex items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-wide text-[#C83E6B]">
                    <span>{item.label}</span>
                    {item.lang === 'hinglish' && (
                      <span className="text-[#8C6F7C]">Hinglish</span>
                    )}
                  </div>
                  <p className="text-xs leading-relaxed text-[#24141B]">{item.prompt}</p>
                </button>
              ))}
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] text-[#8C6F7C]">
              <span>Voice in &amp; out</span>
              <span aria-hidden="true">·</span>
              <span>Hinglish ready</span>
              <span aria-hidden="true">·</span>
              <span>Weather &amp; time picks</span>
              <span aria-hidden="true">·</span>
              <span>Confirm before ordering</span>
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            const isLatest = msg.id === lastMessageId;
            return (
              <div
                key={msg.id}
                className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={
                    msg.role === 'user'
                      ? 'max-w-[82%] rounded-2xl rounded-br-md bg-[#24141B] px-4 py-2.5 text-sm text-white'
                      : 'w-full max-w-[92%] space-y-2.5'
                  }
                >
                  {msg.role === 'user' ? (
                    <p className="whitespace-pre-wrap leading-relaxed">{msg.text}</p>
                  ) : (
                    <>
                      {/* Guardrail block banners (always visible when safety blocks an unsafe item) */}
                      {msg.guardrailAlerts && msg.guardrailAlerts.length > 0 && (
                        <div className="space-y-1.5">
                          {msg.guardrailAlerts.map((alert, idx) => (
                            <div
                              key={`${alert.code}-${idx}`}
                              className="flex items-start gap-2 rounded-xl border border-[#F2C9C5] bg-[#FEF0EE] px-3.5 py-2.5 text-xs text-[#912018]"
                            >
                              <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                              <span>{alert.message}</span>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Clean conversational assistant bubble */}
                      <div className="flex items-start gap-2.5">
                        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-[#FDEBF1] text-[#C83E6B]">
                          <UtensilsCrossed className="h-3.5 w-3.5" />
                        </span>
                        <div className="min-w-0 flex-1 space-y-2">
                          <div className="rounded-2xl rounded-tl-md border border-[#F4DCE6] bg-[#FFF8FB] px-4 py-3">
                            {msg.text ? (
                              <FormattedChatText text={msg.text} />
                            ) : (
                              <div className="flex items-center gap-2 text-xs text-[#664B57]">
                                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#C83E6B]" />
                                <span>
                                  {msg.isStreaming
                                    ? msg.statusText || 'Finding options for you...'
                                    : ''}
                                </span>
                                {msg.isStreaming && elapsedSec > 0.3 && (
                                  <span className="ml-auto font-mono text-[11px] text-[#8C6F7C] tabular-nums">
                                    {elapsedSec.toFixed(1)}s
                                  </span>
                                )}
                              </div>
                            )}
                          </div>

                          {/* Subtle opt-in listen + action details (hidden by default — zero raw JSON clutter) */}
                          {!msg.isStreaming && msg.text && (
                            <div className="flex items-center justify-end gap-2 px-1 text-[11px] text-[#8C6F7C]">
                              <button
                                type="button"
                                onClick={() => void playVoiceReply(msg.text, msg.id, true)}
                                className={`inline-flex items-center gap-1 transition hover:text-[#C83E6B] ${
                                  playingMsgId === msg.id ? 'font-medium text-[#C83E6B]' : ''
                                }`}
                                title={playingMsgId === msg.id ? 'Stop speaking' : 'Listen to reply'}
                              >
                                {loadingAudioMsgId === msg.id ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : playingMsgId === msg.id ? (
                                  <Square className="h-2.5 w-2.5 fill-current" />
                                ) : (
                                  <Volume2 className="h-3 w-3" />
                                )}
                                {loadingAudioMsgId === msg.id
                                  ? 'Loading...'
                                  : playingMsgId === msg.id
                                    ? 'Stop'
                                    : 'Listen'}
                              </button>
                              {msg.latencyMs !== undefined && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="tabular-nums">
                                    {(msg.latencyMs / 1000).toFixed(1)}s
                                  </span>
                                </>
                              )}
                              {msg.traces && msg.traces.length > 0 && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setShowTraceFor((prev) => ({
                                        ...prev,
                                        [msg.id]: !prev[msg.id],
                                      }))
                                    }
                                    className="hover:text-[#C83E6B] hover:underline"
                                  >
                                    {showTraceFor[msg.id] ? 'Hide checks' : 'Safety checks'}
                                  </button>
                                </>
                              )}
                            </div>
                          )}

                          {showTraceFor[msg.id] && msg.traces && msg.traces.length > 0 && (
                            <div className="space-y-1 rounded-xl border border-[#F0D4E0] bg-white px-3 py-2 text-[11px] text-[#664B57]">
                              {msg.traces.map((tr) => (
                                <div
                                  key={tr.id}
                                  className="flex items-start justify-between gap-2 py-0.5"
                                >
                                  <span className="inline-flex items-start gap-1.5">
                                    <ShieldCheck
                                      className={`mt-0.5 h-3 w-3 shrink-0 ${
                                        tr.blockedByGuardrail
                                          ? 'text-[#B42318]'
                                          : 'text-[#1A7550]'
                                      }`}
                                    />
                                    <span>{tr.summary}</span>
                                  </span>
                                  <span className="shrink-0 font-mono text-[10px] text-[#8C6F7C] tabular-nums">
                                    {tr.durationMs}ms
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Interactive grounded dish suggestion cards */}
                      {!msg.isStreaming && msg.suggestions && msg.suggestions.length > 0 && (
                        <div className="grid grid-cols-1 gap-2 pl-9 sm:grid-cols-2">
                          {msg.suggestions.map((dish) => {
                            const isAdding = addingDishId === dish.dish_id;
                            const wasAdded = Boolean(addedDishIds[dish.dish_id]);
                            return (
                              <div
                                key={dish.dish_id}
                                className="flex flex-col justify-between rounded-xl border border-[#F0D4E0] bg-white p-3 transition hover:border-[#E2B6C9]"
                              >
                                <div>
                                  <div className="flex items-start justify-between gap-2">
                                    <p className="font-display text-sm font-semibold leading-snug text-[#24141B]">
                                      {dish.dish_name}
                                    </p>
                                    <span className="shrink-0 font-mono text-sm font-semibold text-[#24141B] tabular-nums">
                                      ₹{dish.price}
                                    </span>
                                  </div>
                                  <p className="mt-0.5 text-[11px] text-[#664B57]">
                                    {dish.restaurant_name} · {dish.cuisine}
                                    {dish.is_alternative ? ' · Nearby alt' : ''}
                                  </p>
                                  <p className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-[#8C6F7C] tabular-nums">
                                    <span className="inline-flex items-center gap-1">
                                      <Clock className="h-3 w-3" />
                                      {dish.eta_minutes}m
                                    </span>
                                    <span className="inline-flex items-center gap-1">
                                      <Flame className="h-3 w-3 text-[#C83E6B]" />
                                      {spiceLabel(dish.spice_level)}
                                    </span>
                                    <span className="capitalize">
                                      {dish.jain_friendly ? 'Jain' : dish.veg_type}
                                    </span>
                                  </p>
                                </div>

                                <div className="mt-2.5 flex justify-end">
                                  <button
                                    type="button"
                                    disabled={isAdding || sending}
                                    onClick={() => void handleQuickAddDish(dish)}
                                    className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${
                                      wasAdded
                                        ? 'bg-[#EBF7F2] text-[#1A7550]'
                                        : 'bg-[#FFF3F7] text-[#C83E6B] hover:bg-[#C83E6B] hover:text-white'
                                    }`}
                                  >
                                    {isAdding ? (
                                      <Loader2 className="h-3 w-3 animate-spin" />
                                    ) : wasAdded ? (
                                      <Check className="h-3 w-3" />
                                    ) : (
                                      <Plus className="h-3 w-3" />
                                    )}
                                    {wasAdded ? 'Added' : 'Add to cart'}
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* Inline preview confirmation card before placing any order */}
                      {msg.preview && (
                        <div className="ml-9 rounded-xl border border-[#C83E6B]/35 bg-[#FFF4F8] p-4 text-xs">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <p className="font-display text-sm font-semibold text-[#24141B]">
                                Confirm your order before placing
                              </p>
                              <p className="mt-0.5 text-[#664B57]">
                                {msg.preview.restaurant_name} · Delivery to{' '}
                                {msg.preview.delivery_address}
                              </p>
                            </div>
                            <span className="font-mono text-[11px] font-semibold text-[#C83E6B]">
                              {msg.preview.confirmation_id}
                            </span>
                          </div>

                          <div className="mt-2.5 space-y-1 border-y border-[#F0D4E0] py-2 text-[#24141B]">
                            {msg.preview.items.map((item) => (
                              <div
                                key={item.dish_id}
                                className="flex items-center justify-between gap-2 tabular-nums"
                              >
                                <span>
                                  {item.quantity}× {item.dish_name}
                                </span>
                                <span className="font-mono">₹{item.line_total}</span>
                              </div>
                            ))}
                          </div>

                          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[#664B57] tabular-nums">
                            <span>
                              Subtotal ₹{msg.preview.subtotal} · Delivery ₹
                              {msg.preview.delivery_fee} · Tax ₹{msg.preview.taxes} · ETA{' '}
                              {msg.preview.eta_minutes}m
                            </span>
                            <span className="font-mono text-sm font-bold text-[#24141B]">
                              Total ₹{msg.preview.total}
                            </span>
                          </div>

                          {msg.preview.requires_high_value_approval && (
                            <p className="mt-2 flex items-center gap-1.5 rounded-lg bg-[#FEF0EE] px-2.5 py-1.5 font-medium text-[#B42318]">
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                              High-value order over ₹2,000 — explicit approval required to proceed.
                            </p>
                          )}

                          <div className="mt-3 flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                void sendPrompt(
                                  msg.preview?.requires_high_value_approval
                                    ? `Yes, I explicitly confirm placing this high-value order over ₹2000 with confirmation ID ${msg.preview.confirmation_id}`
                                    : `Yes, confirm and place order ${msg.preview?.confirmation_id}`
                                )
                              }
                              disabled={sending}
                              className="rounded-lg bg-[#C83E6B] px-4 py-2 font-semibold text-white transition hover:bg-[#AE2F59] disabled:opacity-50"
                            >
                              Confirm &amp; place order
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void sendPrompt('Wait, I want to edit my cart first')
                              }
                              disabled={sending}
                              className="rounded-lg border border-[#F0D4E0] bg-white px-3.5 py-2 font-medium text-[#664B57] transition hover:bg-[#FFF5F9] disabled:opacity-50"
                            >
                              Edit cart
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Contextual quick-reply chips for multi-turn edits & clarifying questions */}
                      {isLatest &&
                        !msg.isStreaming &&
                        !msg.preview &&
                        msg.quickReplies &&
                        msg.quickReplies.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pl-9">
                            {msg.quickReplies.map((reply) => (
                              <button
                                key={reply}
                                type="button"
                                disabled={sending}
                                onClick={() => void sendPrompt(reply)}
                                className="rounded-lg border border-[#EBC7D6] bg-white px-3 py-1.5 text-xs font-medium text-[#24141B] transition hover:border-[#C83E6B]/50 hover:bg-[#FFF3F7] disabled:opacity-50"
                              >
                                {reply}
                              </button>
                            ))}
                          </div>
                        )}
                    </>
                  )}
                </div>
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      {/* Composer + inline mic/action feedback */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendPrompt(input);
        }}
        className="space-y-2 border-t border-[#F4DCE6] bg-[#FFF5F9]/50 p-3.5"
      >
        {(micError || actionError) && (
          <div className="flex items-start justify-between gap-2 rounded-xl border border-[#F2C9C5] bg-[#FEF0EE] px-3 py-2 text-xs text-[#912018]">
            <span>{micError || actionError}</span>
            <button
              type="button"
              aria-label="Dismiss error"
              onClick={() => {
                setMicError(null);
                setActionError(null);
              }}
              className="shrink-0 text-[#912018]/70 hover:text-[#912018]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {(recording || transcribing) && (
          <div className="flex items-center justify-between rounded-xl border border-[#C83E6B]/30 bg-[#FDEBF1] px-3 py-1.5 text-xs text-[#AE2F59]">
            <span className="inline-flex items-center gap-2 font-medium">
              {transcribing ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Transcribing your voice message...
                </>
              ) : (
                <>
                  <span className="h-2 w-2 rounded-full bg-[#B42318]" />
                  Listening · <span className="font-mono tabular-nums">{formatSec(recordSec)}</span>
                </>
              )}
            </span>
            {recording && (
              <button
                type="button"
                onClick={() => void toggleVoiceInput()}
                className="font-semibold hover:underline"
              >
                Stop &amp; transcribe
              </button>
            )}
          </div>
        )}

        <div className="flex items-end gap-2 rounded-xl border border-[#F0D4E0] bg-white px-3 py-2 focus-within:border-[#C83E6B]">
          <textarea
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void sendPrompt(input);
              }
            }}
            placeholder='Try "make it two", "kuch teekha veg biryani", or tap mic...'
            className="max-h-28 flex-1 resize-none bg-transparent py-1 text-sm text-[#24141B] placeholder:text-[#8C6F7C] focus:outline-none"
          />
          <button
            type="button"
            onClick={() => void toggleVoiceInput()}
            disabled={transcribing}
            title={
              recording
                ? 'Stop recording and transcribe'
                : transcribing
                  ? 'Transcribing...'
                  : 'Speak your order (English or Hinglish)'
            }
            aria-label={recording ? 'Stop recording' : 'Voice input'}
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition disabled:opacity-50 ${
              recording
                ? 'bg-[#B42318] text-white hover:bg-[#912018]'
                : 'text-[#664B57] hover:bg-[#FFF5F9] hover:text-[#C83E6B]'
            }`}
          >
            {transcribing ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : recording ? (
              <Square className="h-3.5 w-3.5 fill-current" />
            ) : (
              <Mic className="h-4 w-4" />
            )}
          </button>
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-[#C83E6B] px-3.5 text-sm font-medium text-white transition hover:bg-[#AE2F59] disabled:opacity-45"
          >
            <Send className="h-3.5 w-3.5" />
            Send
          </button>
        </div>
      </form>
    </div>
  );
}
