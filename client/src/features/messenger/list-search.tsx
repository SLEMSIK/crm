import type { ReactNode } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { SearchX } from 'lucide-react';
import { toast } from 'sonner';
import { fullName, type MessageSearchHit } from '@crm/shared';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { getErrorMessage } from '@/lib/errors';
import { messengerApi, messengerKeys } from './api';
import { ChatAvatar, UserAvatar } from './chat-avatar';
import { listTime, membersLabel } from './format';
import { useOpenDirect } from './hooks';

/** Фрагмент текста с подсвеченными совпадениями. */
export function Highlighted({ text, ranges }: { text: string; ranges: [number, number][] }) {
  const parts: ReactNode[] = [];
  let cursor = 0;
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  sorted.forEach(([start, end], index) => {
    if (start < cursor || end <= start || start >= text.length) return;
    if (start > cursor) parts.push(text.slice(cursor, start));
    parts.push(
      <mark key={index} className="rounded-[3px] bg-warning/30 px-0.5 text-foreground">
        {text.slice(start, end)}
      </mark>,
    );
    cursor = end;
  });
  if (cursor < text.length) parts.push(text.slice(cursor));
  return <>{parts}</>;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-0.5">
      <h3 className="px-2.5 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-subtle-foreground">
        {title}
      </h3>
      {children}
    </section>
  );
}

const rowClasses =
  'flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition hover:bg-fill/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40';

function MessageHit({ hit, onOpen }: { hit: MessageSearchHit; onOpen: () => void }) {
  const author = hit.message.author;
  return (
    <button type="button" className={rowClasses} onClick={onOpen}>
      {author ? (
        <UserAvatar user={author} presence={false} />
      ) : (
        <ChatAvatar
          chat={{ id: hit.chatId, type: hit.chatType, title: hit.chatTitle, avatarFileId: null }}
          presence={false}
        />
      )}
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-sm font-semibold">{hit.chatTitle}</span>
          <span className="shrink-0 text-xs text-subtle-foreground">
            {listTime(hit.message.createdAt)}
          </span>
        </span>
        <span className="mt-0.5 line-clamp-2 text-[13px] text-muted-foreground">
          {author && hit.chatType !== 'direct' && (
            <span className="text-foreground/80">{fullName(author)}: </span>
          )}
          <Highlighted text={hit.snippet} ranges={hit.ranges} />
        </span>
      </span>
    </button>
  );
}

interface ListSearchProps {
  query: string;
  onOpenChat: (chatId: string, messageId?: string) => void;
}

/** Результаты поиска по мессенджеру: чаты, люди, открытые каналы, сообщения. */
export function ListSearch({ query, onOpenChat }: ListSearchProps) {
  const queryClient = useQueryClient();
  const openDirect = useOpenDirect();
  const search = useQuery({
    queryKey: messengerKeys.search(query),
    queryFn: () => messengerApi.search(query),
    placeholderData: keepPreviousData,
    staleTime: 10_000,
  });

  const join = useMutation({
    mutationFn: (chatId: string) => messengerApi.join(chatId),
    onSuccess: (chat) => {
      queryClient.setQueryData(messengerKeys.chat(chat.id), chat);
      void queryClient.invalidateQueries({ queryKey: messengerKeys.chats });
      void queryClient.invalidateQueries({ queryKey: ['messenger', 'search'] });
      onOpenChat(chat.id);
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось подписаться')),
  });

  if (search.isPending) {
    return (
      <div className="flex flex-col gap-1.5 px-1 pt-2">
        {Array.from({ length: 6 }, (_, index) => (
          <Skeleton key={index} className="h-14 rounded-xl" />
        ))}
      </div>
    );
  }
  if (search.isError) {
    return (
      <EmptyState
        icon={SearchX}
        title="Поиск не удался"
        description="Попробуйте ещё раз."
        action={
          <Button variant="secondary" size="sm" onClick={() => void search.refetch()}>
            Повторить
          </Button>
        }
      />
    );
  }

  const { chats, people, channels, messages } = search.data;
  // Каналы, в которых пользователь уже состоит, есть в разделе «Чаты».
  const freshChannels = channels.filter((channel) => !chats.some((chat) => chat.id === channel.id));
  if (chats.length + people.length + freshChannels.length + messages.length === 0) {
    return (
      <EmptyState
        icon={SearchX}
        title="Ничего не нашли"
        description="Попробуйте другое слово или его часть."
      />
    );
  }

  return (
    <div className="flex flex-col pb-2">
      {chats.length > 0 && (
        <Section title="Чаты">
          {chats.map((chat) => (
            <button
              key={chat.id}
              type="button"
              className={rowClasses}
              onClick={() => onOpenChat(chat.id)}
            >
              <ChatAvatar chat={chat} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">{chat.title}</span>
                <span className="block truncate text-[13px] text-muted-foreground">
                  {chat.type === 'direct'
                    ? chat.isSelf
                      ? 'Чат с собой'
                      : chat.peer?.position || 'Личный чат'
                    : membersLabel(chat.membersCount, chat.type === 'channel')}
                </span>
              </span>
            </button>
          ))}
        </Section>
      )}
      {people.length > 0 && (
        <Section title="Люди">
          {people.map((person) => (
            <button
              key={person.id}
              type="button"
              className={rowClasses}
              onClick={() => void openDirect(person.id)}
            >
              <UserAvatar user={person} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">{fullName(person)}</span>
                <span className="block truncate text-[13px] text-muted-foreground">
                  {[person.position, person.departmentName].filter(Boolean).join(' · ') ||
                    person.email}
                </span>
              </span>
            </button>
          ))}
        </Section>
      )}
      {freshChannels.length > 0 && (
        <Section title="Каналы">
          {freshChannels.map((channel) => (
            <div key={channel.id} className="flex items-center gap-3 rounded-xl px-2.5 py-2">
              <ChatAvatar chat={{ ...channel, type: 'channel' }} presence={false} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">{channel.title}</span>
                <span className="block truncate text-[13px] text-muted-foreground">
                  {membersLabel(channel.membersCount, true)}
                </span>
              </span>
              {channel.joined ? (
                <Button variant="secondary" size="sm" onClick={() => onOpenChat(channel.id)}>
                  Открыть
                </Button>
              ) : (
                <Button
                  size="sm"
                  disabled={join.isPending}
                  loading={join.isPending && join.variables === channel.id}
                  onClick={() => join.mutate(channel.id)}
                >
                  Вступить
                </Button>
              )}
            </div>
          ))}
        </Section>
      )}
      {messages.length > 0 && (
        <Section title="Сообщения">
          {messages.map((hit) => (
            <MessageHit
              key={hit.message.id}
              hit={hit}
              onOpen={() => onOpenChat(hit.chatId, hit.message.id)}
            />
          ))}
        </Section>
      )}
    </div>
  );
}
