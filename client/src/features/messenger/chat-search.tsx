import { useEffect, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronUp, ListFilter, LoaderCircle, Search, X } from 'lucide-react';
import { fullName, shortName, type ChatDetail, type MessageSearchHit } from '@crm/shared';
import { DateTimePicker } from '@/components/common/date-time-picker';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { SimpleSelect } from '@/components/ui/select';
import { useDebounce } from '@/hooks/useDebounce';
import { formatDateTime } from '@/lib/dates';
import { getErrorMessage } from '@/lib/errors';
import { cn } from '@/lib/utils';
import { messengerApi, messengerKeys } from './api';
import { messagePreviewText } from './format';

export interface ChatSearchBarProps {
  chat: ChatDetail;
  onClose: () => void;
  /** Перейти к найденному сообщению. */
  onOpenMessage: (messageId: string) => void;
}

const ANY = 'any';
type TypeFilter = 'files' | 'links' | 'voice';
const TYPE_OPTIONS = [
  { value: ANY, label: 'Любые сообщения' },
  { value: 'files', label: 'С файлами' },
  { value: 'links', label: 'Со ссылками' },
  { value: 'voice', label: 'Голосовые' },
] as const;

const DAY_MS = 86_400_000;

/** Фрагмент текста с подсветкой совпадений. */
function Snippet({ hit }: { hit: MessageSearchHit }) {
  const text = hit.snippet || messagePreviewText(hit.message);
  if (!hit.snippet || hit.ranges.length === 0) return <>{text}</>;
  const parts: { text: string; mark: boolean }[] = [];
  let cursor = 0;
  for (const [start, end] of hit.ranges) {
    if (start < cursor || end > text.length) continue;
    if (start > cursor) parts.push({ text: text.slice(cursor, start), mark: false });
    parts.push({ text: text.slice(start, end), mark: true });
    cursor = end;
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor), mark: false });
  return (
    <>
      {parts.map((part, index) =>
        part.mark ? (
          <mark key={index} className="rounded-[3px] bg-warning/30 px-0.5 text-foreground">
            {part.text}
          </mark>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </>
  );
}

/** Поиск внутри чата: строка под шапкой, переход между результатами, фильтры. */
export function ChatSearchBar({ chat, onClose, onOpenMessage }: ChatSearchBarProps) {
  const [text, setText] = useState('');
  const [authorId, setAuthorId] = useState(ANY);
  const [from, setFrom] = useState<Date | null>(null);
  const [to, setTo] = useState<Date | null>(null);
  const [type, setType] = useState<TypeFilter | typeof ANY>(ANY);
  const [index, setIndex] = useState(0);
  const [listOpen, setListOpen] = useState(true);
  const inputRef = useRef<HTMLInputElement>(null);
  const q = useDebounce(text.trim(), 300);

  const params = useMemo(
    () => ({
      q: q.length >= 2 ? q : '',
      authorId: authorId === ANY ? undefined : authorId,
      from: from ? from.toISOString() : undefined,
      // «По» включает весь выбранный день.
      to: to ? new Date(to.getTime() + DAY_MS - 1).toISOString() : undefined,
      type: type === ANY ? undefined : type,
    }),
    [q, authorId, from, to, type],
  );
  const filters =
    Number(params.authorId !== undefined) +
    Number(params.from !== undefined || params.to !== undefined) +
    Number(params.type !== undefined);
  const enabled = params.q !== '' || filters > 0;

  const query = useQuery({
    queryKey: messengerKeys.chatSearch(chat.id, params),
    queryFn: () => messengerApi.searchChat(chat.id, params),
    enabled,
    placeholderData: keepPreviousData,
  });
  const hits = useMemo(() => (enabled ? (query.data ?? []) : []), [enabled, query.data]);

  useEffect(() => {
    setIndex(0);
    setListOpen(true);
  }, [params]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const authorOptions = useMemo(
    () => [
      { value: ANY, label: 'Любой автор' },
      ...chat.members.map((member) => ({ value: member.user.id, label: fullName(member.user) })),
    ],
    [chat.members],
  );

  const open = (position: number) => {
    const hit = hits[position];
    if (!hit) return;
    setIndex(position);
    onOpenMessage(hit.message.id);
  };
  /** Результаты идут от новых к старым: «раньше» — следующий по списку. */
  const step = (delta: number) => {
    if (hits.length === 0) return;
    open((index + delta + hits.length) % hits.length);
  };

  const resetFilters = () => {
    setAuthorId(ANY);
    setFrom(null);
    setTo(null);
    setType(ANY);
  };

  return (
    <div className="relative z-10 shrink-0 border-b bg-surface/50 px-2 py-2 sm:px-3">
      <div className="flex items-center gap-1.5">
        <div className="min-w-0 flex-1">
          <Input
            ref={inputRef}
            type="search"
            leftIcon={
              query.isFetching ? (
                <LoaderCircle className="animate-spin" aria-hidden />
              ) : (
                <Search aria-hidden />
              )
            }
            placeholder="Поиск в чате"
            aria-label="Поиск в чате"
            value={text}
            onChange={(event) => setText(event.target.value)}
            onFocus={() => setListOpen(true)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                if (hits.length > 0) {
                  // Первое нажатие открывает самый свежий результат, дальше — к более ранним.
                  if (listOpen) open(index);
                  else step(event.shiftKey ? -1 : 1);
                  setListOpen(false);
                }
              } else if (event.key === 'Escape') {
                event.preventDefault();
                onClose();
              }
            }}
          />
        </div>
        <span
          className="hidden min-w-14 shrink-0 text-center text-xs tabular-nums text-muted-foreground sm:block"
          aria-live="polite"
        >
          {enabled && !query.isPending
            ? hits.length > 0
              ? `${index + 1} из ${hits.length}`
              : 'Нет'
            : ''}
        </span>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Предыдущий результат (раньше)"
          disabled={hits.length === 0}
          onClick={() => {
            step(1);
            setListOpen(false);
          }}
        >
          <ChevronUp aria-hidden />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Следующий результат (позже)"
          disabled={hits.length === 0}
          onClick={() => {
            step(-1);
            setListOpen(false);
          }}
        >
          <ChevronDown aria-hidden />
        </Button>
        <Popover>
          <PopoverTrigger asChild>
            <Button
              variant={filters > 0 ? 'secondary' : 'ghost'}
              size="icon-sm"
              aria-label={filters > 0 ? `Фильтры: ${filters}` : 'Фильтры'}
              className={cn('relative', filters > 0 && 'text-accent-text')}
            >
              <ListFilter aria-hidden />
              {filters > 0 && (
                <span
                  className="absolute -right-0.5 -top-0.5 flex size-4 items-center justify-center rounded-full bg-accent text-[10px] font-semibold text-primary-foreground"
                  aria-hidden
                >
                  {filters}
                </span>
              )}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="flex w-[min(92vw,300px)] flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-subtle-foreground">Автор</span>
              <SimpleSelect
                aria-label="Автор"
                value={authorId}
                onValueChange={setAuthorId}
                options={authorOptions}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-subtle-foreground">Период</span>
              <DateTimePicker
                value={from}
                onChange={setFrom}
                withTime={false}
                placeholder="С даты"
              />
              <DateTimePicker value={to} onChange={setTo} withTime={false} placeholder="По дату" />
            </div>
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-subtle-foreground">Тип</span>
              <SimpleSelect
                aria-label="Тип сообщений"
                value={type}
                onValueChange={(value) =>
                  setType(value === 'files' || value === 'links' || value === 'voice' ? value : ANY)
                }
                options={TYPE_OPTIONS}
              />
            </div>
            {filters > 0 && (
              <Button variant="ghost" size="sm" className="self-end" onClick={resetFilters}>
                Сбросить
              </Button>
            )}
          </PopoverContent>
        </Popover>
        <Button variant="ghost" size="icon-sm" aria-label="Закрыть поиск" onClick={onClose}>
          <X aria-hidden />
        </Button>
      </div>

      {enabled && listOpen && (
        <div className="glass-strong scrollbar-thin absolute inset-x-2 top-full mt-1 max-h-[min(50dvh,360px)] overflow-y-auto rounded-xl p-1 shadow-glass sm:inset-x-3">
          {query.isPending ? (
            <p className="px-3 py-4 text-center text-sm text-muted-foreground">Ищем…</p>
          ) : query.isError ? (
            <p role="alert" className="px-3 py-4 text-center text-sm text-danger-text">
              {getErrorMessage(query.error, 'Не удалось выполнить поиск')}
            </p>
          ) : hits.length === 0 ? (
            <p className="px-3 py-4 text-center text-sm text-muted-foreground">Ничего не нашли</p>
          ) : (
            <ul>
              {hits.map((hit, position) => (
                <li key={hit.message.id}>
                  <button
                    type="button"
                    onClick={() => {
                      open(position);
                      setListOpen(false);
                    }}
                    className={cn(
                      'flex w-full flex-col gap-0.5 rounded-md px-3 py-2 text-left transition',
                      position === index ? 'bg-accent/15' : 'hover:bg-fill/15',
                    )}
                  >
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="truncate text-[13px] font-semibold">
                        {hit.message.author ? shortName(hit.message.author) : 'Система'}
                      </span>
                      <span className="shrink-0 text-xs tabular-nums text-subtle-foreground">
                        {formatDateTime(hit.message.createdAt)}
                      </span>
                    </span>
                    <span className="line-clamp-2 break-words text-[13px] text-muted-foreground">
                      <Snippet hit={hit} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
