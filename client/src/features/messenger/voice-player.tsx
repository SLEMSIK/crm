import { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import type { MessageAttachment } from '@crm/shared';
import { cn, fileUrl } from '@/lib/utils';
import { messengerApi } from './api';
import { patchMessage } from './feeds';
import { durationLabel } from './format';
import type { ViewMessage } from './store';

/** Одновременно звучит только одно голосовое. */
let playing: HTMLAudioElement | null = null;

const RATES = [1, 1.5, 2] as const;
const FLAT_WAVE = Array.from({ length: 40 }, (_, index) => 18 + ((index * 37) % 40));

interface VoicePlayerProps {
  message: ViewMessage;
  file: MessageAttachment;
  /** Своё сообщение: отметку «прослушано» ставит получатель. */
  own: boolean;
}

/** Голосовое сообщение: волна, перемотка по клику, скорость 1× / 1,5× / 2×. */
export function VoicePlayer({ message, file, own }: VoicePlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [active, setActive] = useState(false);
  const [progress, setProgress] = useState(0);
  const [rate, setRate] = useState<(typeof RATES)[number]>(1);
  const duration = file.voice?.duration ?? 0;
  const wave = file.voice?.waveform.length ? file.voice.waveform : FLAT_WAVE;

  useEffect(
    () => () => {
      const audio = audioRef.current;
      if (!audio) return;
      audio.pause();
      if (playing === audio) playing = null;
    },
    [],
  );

  const ensureAudio = (): HTMLAudioElement => {
    if (audioRef.current) return audioRef.current;
    const audio = new Audio(fileUrl(file.id));
    audio.preload = 'metadata';
    audio.addEventListener('timeupdate', () => {
      // У записей из браузера длительность в файле часто не указана — берём сохранённую.
      const total =
        Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : duration;
      setProgress(total > 0 ? Math.min(1, audio.currentTime / total) : 0);
    });
    audio.addEventListener('pause', () => setActive(false));
    audio.addEventListener('play', () => setActive(true));
    audio.addEventListener('ended', () => {
      setProgress(0);
      audio.currentTime = 0;
    });
    audioRef.current = audio;
    return audio;
  };

  const toggle = () => {
    const audio = ensureAudio();
    if (!audio.paused) {
      audio.pause();
      return;
    }
    if (playing && playing !== audio) playing.pause();
    playing = audio;
    audio.playbackRate = rate;
    void audio.play().catch(() => setActive(false));
    if (!own && !message.listened && !message.sendState) {
      patchMessage(message.chatId, message.threadRootId, message.id, (item) => ({
        ...item,
        listened: true,
      }));
      void messengerApi.listened(message.id).catch(() => undefined);
    }
  };

  const seek = (ratio: number) => {
    const audio = ensureAudio();
    const total = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : duration;
    if (total <= 0) return;
    audio.currentTime = Math.max(0, Math.min(total - 0.05, total * ratio));
    setProgress(ratio);
  };

  const nextRate = () => {
    const next = RATES[(RATES.indexOf(rate) + 1) % RATES.length] ?? 1;
    setRate(next);
    if (audioRef.current) audioRef.current.playbackRate = next;
  };

  return (
    <div className="flex w-[min(64vw,260px)] items-center gap-2.5">
      <button
        type="button"
        onClick={toggle}
        aria-label={active ? 'Пауза' : 'Слушать'}
        className="flex size-10 shrink-0 items-center justify-center rounded-full bg-accent text-primary-foreground transition hover:opacity-90"
      >
        {active ? (
          <Pause className="size-[18px]" fill="currentColor" aria-hidden />
        ) : (
          <Play className="ml-0.5 size-[18px]" fill="currentColor" aria-hidden />
        )}
      </button>
      <div className="min-w-0 flex-1">
        <div
          role="slider"
          tabIndex={0}
          aria-label="Перемотка"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress * 100)}
          className="flex h-7 cursor-pointer items-center gap-[2px]"
          onClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            seek((event.clientX - rect.left) / rect.width);
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowRight') seek(Math.min(1, progress + 0.05));
            if (event.key === 'ArrowLeft') seek(Math.max(0, progress - 0.05));
          }}
        >
          {wave.map((level, index) => (
            <span
              key={index}
              className={cn(
                'min-w-[2px] flex-1 rounded-full transition-colors',
                index / wave.length < progress ? 'bg-accent' : 'bg-fill/40',
              )}
              style={{ height: `${Math.max(12, Math.min(100, level))}%` }}
            />
          ))}
        </div>
        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <span className="tabular-nums">
            {durationLabel(active || progress > 0 ? progress * duration : duration)}
          </span>
          {!own && !message.listened && (
            <span className="size-1.5 rounded-full bg-accent" aria-label="не прослушано" />
          )}
        </div>
      </div>
      <button
        type="button"
        onClick={nextRate}
        aria-label="Скорость воспроизведения"
        className="shrink-0 rounded-full bg-fill/15 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-muted-foreground transition hover:bg-fill/25 hover:text-foreground"
      >
        {String(rate).replace('.', ',')}×
      </button>
    </div>
  );
}
