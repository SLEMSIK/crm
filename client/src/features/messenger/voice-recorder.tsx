import { useCallback, useEffect, useRef, useState } from 'react';
import { MESSENGER_LIMITS } from '@crm/shared';
import { cn } from '@/lib/utils';
import { durationLabel } from './format';

export interface VoiceResult {
  blob: Blob;
  /** Секунды. */
  duration: number;
  /** До 64 значений 0–100. */
  waveform: number[];
}

export type VoiceStatus = 'idle' | 'starting' | 'recording';

export type VoiceStartError = 'denied' | 'unsupported' | 'failed';

const MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4;codecs=mp4a.40.2',
  'audio/mp4',
  'audio/ogg;codecs=opus',
];

const SAMPLE_MS = 80;
const WAVE_POINTS = 64;
const LIVE_POINTS = 48;
const MIN_SECONDS = 0.3;

type AudioContextCtor = typeof AudioContext;

function pickMime(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  return MIME_CANDIDATES.find((mime) => MediaRecorder.isTypeSupported(mime));
}

// eslint-disable-next-line react-refresh/only-export-components
export const voiceSupported = (): boolean =>
  typeof MediaRecorder !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);

/** Сжимает уровни громкости за всю запись до 64 столбиков 0–100. */
function toWaveform(levels: number[]): number[] {
  if (levels.length === 0) return [];
  const points = Math.min(WAVE_POINTS, levels.length);
  const peak = Math.max(...levels, 0.02);
  const result: number[] = [];
  for (let index = 0; index < points; index += 1) {
    const from = Math.floor((index * levels.length) / points);
    const to = Math.max(from + 1, Math.floor(((index + 1) * levels.length) / points));
    let max = 0;
    for (let cursor = from; cursor < to; cursor += 1) max = Math.max(max, levels[cursor] ?? 0);
    result.push(Math.max(4, Math.min(100, Math.round((max / peak) * 100))));
  }
  return result;
}

interface Session {
  stream: MediaStream;
  recorder: MediaRecorder;
  context: AudioContext | null;
  chunks: Blob[];
  levels: number[];
  startedAt: number;
  sampler: ReturnType<typeof setInterval> | null;
  stopped: Promise<void>;
}

interface UseVoiceRecorderOptions {
  /** Достигнут предел длительности: запись нужно завершить и отправить. */
  onLimit: () => void;
}

/** Запись голосового сообщения: микрофон, таймер, живая громкость. */
// eslint-disable-next-line react-refresh/only-export-components
export function useVoiceRecorder({ onLimit }: UseVoiceRecorderOptions) {
  const [status, setStatus] = useState<VoiceStatus>('idle');
  const [elapsed, setElapsed] = useState(0);
  const [live, setLive] = useState<number[]>([]);
  const session = useRef<Session | null>(null);
  /** Номер попытки: отмена во время запроса доступа к микрофону гасит запоздавший старт. */
  const attempt = useRef(0);
  const onLimitRef = useRef(onLimit);
  onLimitRef.current = onLimit;

  const release = useCallback((current: Session) => {
    if (current.sampler) clearInterval(current.sampler);
    current.stream.getTracks().forEach((track) => track.stop());
    void current.context?.close().catch(() => undefined);
  }, []);

  const start = useCallback(async (): Promise<VoiceStartError | null> => {
    if (session.current || !voiceSupported()) return voiceSupported() ? null : 'unsupported';
    const id = (attempt.current += 1);
    setStatus('starting');
    setElapsed(0);
    setLive([]);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (error) {
      if (attempt.current === id) setStatus('idle');
      const name = error instanceof DOMException ? error.name : '';
      return name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'failed';
    }
    if (attempt.current !== id) {
      stream.getTracks().forEach((track) => track.stop());
      return null;
    }
    try {
      const mime = pickMime();
      const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      };
      const stopped = new Promise<void>((resolve) => {
        recorder.onstop = () => resolve();
        recorder.onerror = () => resolve();
      });

      const Ctor: AudioContextCtor | undefined =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext;
      let context: AudioContext | null = null;
      let analyser: AnalyserNode | null = null;
      if (Ctor) {
        context = new Ctor();
        analyser = context.createAnalyser();
        analyser.fftSize = 512;
        context.createMediaStreamSource(stream).connect(analyser);
      }
      const buffer = analyser ? new Uint8Array(analyser.fftSize) : null;

      const current: Session = {
        stream,
        recorder,
        context,
        chunks,
        levels: [],
        startedAt: performance.now(),
        sampler: null,
        stopped,
      };
      current.sampler = setInterval(() => {
        let level = 0;
        if (analyser && buffer) {
          analyser.getByteTimeDomainData(buffer);
          let sum = 0;
          for (const value of buffer) sum += ((value - 128) / 128) ** 2;
          level = Math.sqrt(sum / buffer.length);
        }
        current.levels.push(level);
        setLive(current.levels.slice(-LIVE_POINTS));
        const seconds = (performance.now() - current.startedAt) / 1000;
        setElapsed(seconds);
        if (seconds >= MESSENGER_LIMITS.voiceMaxSeconds - 0.5) onLimitRef.current();
      }, SAMPLE_MS);

      session.current = current;
      recorder.start(250);
      setStatus('recording');
      return null;
    } catch {
      stream.getTracks().forEach((track) => track.stop());
      setStatus('idle');
      return 'failed';
    }
  }, []);

  /** Останавливает запись. keep = false — отмена; слишком короткая запись тоже отбрасывается. */
  const stop = useCallback(
    async (keep: boolean): Promise<VoiceResult | null> => {
      attempt.current += 1;
      const current = session.current;
      session.current = null;
      setStatus('idle');
      if (!current) return null;
      const duration = (performance.now() - current.startedAt) / 1000;
      try {
        if (current.recorder.state !== 'inactive') current.recorder.stop();
        await current.stopped;
      } catch {
        // Запись уже остановлена браузером.
      }
      release(current);
      if (!keep || duration < MIN_SECONDS || current.chunks.length === 0) return null;
      const type = (current.recorder.mimeType || current.chunks[0]?.type || 'audio/webm').split(
        ';',
      )[0];
      return {
        blob: new Blob(current.chunks, { type }),
        duration: Math.min(duration, MESSENGER_LIMITS.voiceMaxSeconds),
        waveform: toWaveform(current.levels),
      };
    },
    [release],
  );

  // Уход со страницы во время записи: микрофон отпускается.
  useEffect(
    () => () => {
      attempt.current += 1;
      const current = session.current;
      session.current = null;
      if (!current) return;
      try {
        if (current.recorder.state !== 'inactive') current.recorder.stop();
      } catch {
        // Уже остановлена.
      }
      release(current);
    },
    [release],
  );

  return { status, elapsed, live, start, stop };
}

interface VoiceRecorderPanelProps {
  status: VoiceStatus;
  elapsed: number;
  live: number[];
  /** Кнопка микрофона удерживается: показываем подсказку про отмену сдвигом. */
  holding: boolean;
  /** Палец сдвинут к отмене. */
  cancelArmed: boolean;
  /** Запись загружается на сервер. */
  sending: boolean;
  onCancel: () => void;
}

/** Панель записи вместо поля ввода: точка, таймер, живая волна, отмена. */
export function VoiceRecorderPanel({
  status,
  elapsed,
  live,
  holding,
  cancelArmed,
  sending,
  onCancel,
}: VoiceRecorderPanelProps) {
  const peak = Math.max(...live, 0.05);
  return (
    <div
      className="flex h-10 min-w-0 flex-1 items-center gap-2.5 rounded-[20px] border bg-surface/60 px-3"
      role="status"
      aria-live="polite"
    >
      <span
        className={cn(
          'size-2.5 shrink-0 rounded-full bg-danger',
          status === 'recording' && 'animate-pulse',
        )}
        aria-hidden
      />
      <span className="w-10 shrink-0 text-sm font-medium tabular-nums">
        {durationLabel(elapsed)}
      </span>
      <span className="flex h-6 min-w-0 flex-1 items-center gap-[2px] overflow-hidden" aria-hidden>
        {live.map((level, index) => (
          <span
            key={index}
            className="w-[3px] shrink-0 rounded-full bg-accent/70"
            style={{ height: `${Math.max(12, Math.round((level / peak) * 100))}%` }}
          />
        ))}
      </span>
      {sending ? (
        <span className="shrink-0 text-[13px] text-muted-foreground">Отправка…</span>
      ) : holding ? (
        <span
          className={cn(
            'shrink-0 text-[13px] transition-colors',
            cancelArmed ? 'font-medium text-danger-text' : 'text-muted-foreground',
          )}
        >
          {cancelArmed ? 'Отпустите — отмена' : '← отмена'}
        </span>
      ) : (
        <button
          type="button"
          onClick={onCancel}
          className="shrink-0 rounded-md px-2 py-1 text-[13px] font-medium text-danger-text transition hover:bg-danger/15"
        >
          Отмена
        </button>
      )}
      <span className="sr-only">
        {status === 'starting' ? 'Запрос доступа к микрофону' : 'Идёт запись голосового сообщения'}
      </span>
    </div>
  );
}
