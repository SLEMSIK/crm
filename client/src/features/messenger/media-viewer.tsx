import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent,
  type WheelEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Download, Minus, Plus, X } from 'lucide-react';
import type { MessageAttachment } from '@crm/shared';
import { cn, fileUrl } from '@/lib/utils';

export interface MediaViewerProps {
  /** Картинки и PDF одного сообщения или вкладки «Медиа». */
  items: MessageAttachment[];
  index: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 5;
const clamp = (value: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value));

const controlClasses =
  'flex size-10 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20 disabled:opacity-40 [&_svg]:size-5';

/** Полноэкранный просмотр: картинки со стрелками и зумом, PDF — встроенный просмотр. */
export function MediaViewer({ items, index, onIndexChange, onClose }: MediaViewerProps) {
  const file = items[index];
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; ox: number; oy: number; moved: boolean } | null>(
    null,
  );
  const many = items.length > 1;
  const isPdf = file?.mime === 'application/pdf';

  const reset = useCallback(() => {
    setZoom(1);
    setOffset({ x: 0, y: 0 });
  }, []);

  const go = useCallback(
    (step: number) => {
      if (items.length < 2) return;
      onIndexChange((index + step + items.length) % items.length);
    },
    [index, items.length, onIndexChange],
  );

  useEffect(reset, [index, reset]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      } else if (event.key === 'ArrowLeft') go(-1);
      else if (event.key === 'ArrowRight') go(1);
      else if (event.key === '+' || event.key === '=') setZoom((value) => clamp(value + 0.5));
      else if (event.key === '-') setZoom((value) => clamp(value - 0.5));
    };
    window.addEventListener('keydown', onKey, true);
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.body.style.overflow = overflow;
    };
  }, [go, onClose]);

  useEffect(() => {
    if (zoom === 1) setOffset({ x: 0, y: 0 });
  }, [zoom]);

  if (!file) return null;

  const onWheel = (event: WheelEvent) => {
    if (isPdf) return;
    setZoom((value) => clamp(value + (event.deltaY < 0 ? 0.25 : -0.25)));
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (isPdf) return;
    drag.current = {
      x: event.clientX,
      y: event.clientY,
      ox: offset.x,
      oy: offset.y,
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (!start) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) start.moved = true;
    if (zoom > 1) setOffset({ x: start.ox + dx, y: start.oy + dy });
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    drag.current = null;
    if (!start) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    // Свайп в сторону листает, пока картинка не увеличена.
    if (zoom === 1 && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      go(dx < 0 ? 1 : -1);
      return;
    }
    // Нажатие мимо картинки закрывает просмотр.
    if (!start.moved && event.target === event.currentTarget) onClose();
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={file.originalName}
      className="fixed inset-0 z-[80] flex flex-col bg-black/90 text-white animate-in fade-in-0"
    >
      <header className="pt-safe-4 flex shrink-0 items-center gap-2 px-3 pb-3 sm:px-4">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{file.originalName}</p>
          {many && (
            <p className="text-xs tabular-nums text-white/60">
              {index + 1} / {items.length}
            </p>
          )}
        </div>
        {!isPdf && (
          <>
            <button
              type="button"
              className={controlClasses}
              aria-label="Уменьшить"
              disabled={zoom <= MIN_ZOOM}
              onClick={() => setZoom((value) => clamp(value - 0.5))}
            >
              <Minus aria-hidden />
            </button>
            <button
              type="button"
              className={controlClasses}
              aria-label="Увеличить"
              disabled={zoom >= MAX_ZOOM}
              onClick={() => setZoom((value) => clamp(value + 0.5))}
            >
              <Plus aria-hidden />
            </button>
          </>
        )}
        <a
          href={fileUrl(file.id, 'download')}
          className={controlClasses}
          aria-label="Скачать"
          download={file.originalName}
        >
          <Download aria-hidden />
        </a>
        <button type="button" className={controlClasses} aria-label="Закрыть" onClick={onClose}>
          <X aria-hidden />
        </button>
      </header>

      <div
        className={cn(
          'relative flex min-h-0 flex-1 touch-none select-none items-center justify-center overflow-hidden px-2 pb-4 sm:px-16',
          !isPdf && zoom > 1 && 'cursor-grab active:cursor-grabbing',
        )}
        onWheel={onWheel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          drag.current = null;
        }}
      >
        {isPdf ? (
          <iframe
            key={file.id}
            src={fileUrl(file.id)}
            title={file.originalName}
            className="h-full w-full max-w-5xl rounded-lg bg-white"
          />
        ) : (
          <img
            key={file.id}
            src={fileUrl(file.id)}
            alt={file.originalName}
            draggable={false}
            onDoubleClick={() => setZoom((value) => (value > 1 ? 1 : 2))}
            className="max-h-full max-w-full object-contain transition-transform duration-100"
            style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${zoom})` }}
          />
        )}

        {many && (
          <>
            <button
              type="button"
              className={cn(controlClasses, 'absolute left-2 top-1/2 -translate-y-1/2 sm:left-4')}
              aria-label="Предыдущий"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={() => go(-1)}
            >
              <ChevronLeft aria-hidden />
            </button>
            <button
              type="button"
              className={cn(controlClasses, 'absolute right-2 top-1/2 -translate-y-1/2 sm:right-4')}
              aria-label="Следующий"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={() => go(1)}
            >
              <ChevronRight aria-hidden />
            </button>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
