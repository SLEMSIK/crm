import { useMemo, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CornerUpRight, Download, FileText, Image, Link2, LoaderCircle, Pin } from 'lucide-react';
import { toast } from 'sonner';
import {
  shortName,
  type AttachmentTab,
  type ChatAttachmentItem,
  type ChatDetail,
  type MessageAttachment,
} from '@crm/shared';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tooltip } from '@/components/ui/tooltip';
import { formatDate, formatDateTime } from '@/lib/dates';
import { getErrorMessage } from '@/lib/errors';
import { fileUrl, formatFileSize } from '@/lib/utils';
import { messengerApi, messengerKeys } from './api';
import { messagePreviewText } from './format';
import { MediaViewer } from './media-viewer';

interface TabProps {
  chat: ChatDetail;
  onOpenMessage: (messageId: string) => void;
}

function Hint({ children }: { children: string }) {
  return <p className="px-2 py-8 text-center text-[13px] text-muted-foreground">{children}</p>;
}

function ListSkeleton() {
  return (
    <div className="flex flex-col gap-2 py-1" aria-busy>
      {Array.from({ length: 4 }, (_, index) => (
        <Skeleton key={index} className="h-11 w-full" />
      ))}
    </div>
  );
}

function useAttachments(chatId: string, tab: AttachmentTab) {
  const query = useInfiniteQuery({
    queryKey: messengerKeys.attachments(chatId, tab),
    queryFn: ({ pageParam }) => messengerApi.attachments(chatId, tab, pageParam ?? undefined),
    initialPageParam: null as number | null,
    getNextPageParam: (last) => last.nextBefore,
    staleTime: 0,
  });
  const items = useMemo(() => query.data?.pages.flatMap((page) => page.items) ?? [], [query.data]);
  return { query, items };
}

function MoreButton({ query }: { query: ReturnType<typeof useAttachments>['query'] }) {
  if (!query.hasNextPage) return null;
  return (
    <Button
      variant="ghost"
      size="sm"
      className="mt-2 w-full"
      loading={query.isFetchingNextPage}
      onClick={() => void query.fetchNextPage()}
    >
      Показать ещё
    </Button>
  );
}

function ShowInChat({ onClick }: { onClick: () => void }) {
  return (
    <Tooltip label="Показать в чате">
      <button
        type="button"
        aria-label="Показать в чате"
        onClick={onClick}
        className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition hover:bg-fill/15 hover:text-foreground"
      >
        <CornerUpRight className="size-4" aria-hidden />
      </button>
    </Tooltip>
  );
}

function meta(item: ChatAttachmentItem): string {
  return [item.author ? shortName(item.author) : null, formatDate(item.createdAt)]
    .filter(Boolean)
    .join(' · ');
}

function MediaTab({ chat }: TabProps) {
  const { query, items } = useAttachments(chat.id, 'media');
  const [viewer, setViewer] = useState<number | null>(null);
  const files = useMemo(
    () => items.flatMap((item) => (item.file ? [item.file] : [])) satisfies MessageAttachment[],
    [items],
  );

  if (query.isPending) {
    return (
      <div className="grid grid-cols-3 gap-1" aria-busy>
        {Array.from({ length: 6 }, (_, index) => (
          <Skeleton key={index} className="aspect-square w-full" />
        ))}
      </div>
    );
  }
  if (query.isError) return <Hint>{getErrorMessage(query.error, 'Не удалось загрузить')}</Hint>;
  if (files.length === 0) return <Hint>Фотографий пока нет</Hint>;
  return (
    <>
      <ul className="grid grid-cols-3 gap-1">
        {files.map((file, index) => (
          <li key={`${file.id}-${index}`}>
            <button
              type="button"
              onClick={() => setViewer(index)}
              aria-label={file.originalName}
              className="block aspect-square w-full overflow-hidden rounded-md bg-fill/15 transition hover:opacity-85"
            >
              <img
                src={fileUrl(file.id)}
                alt=""
                loading="lazy"
                className="size-full object-cover"
              />
            </button>
          </li>
        ))}
      </ul>
      <MoreButton query={query} />
      {viewer !== null && (
        <MediaViewer
          items={files}
          index={viewer}
          onIndexChange={setViewer}
          onClose={() => setViewer(null)}
        />
      )}
    </>
  );
}

function FilesTab({ chat, onOpenMessage }: TabProps) {
  const { query, items } = useAttachments(chat.id, 'files');
  if (query.isPending) return <ListSkeleton />;
  if (query.isError) return <Hint>{getErrorMessage(query.error, 'Не удалось загрузить')}</Hint>;
  const rows = items.filter((item) => item.file !== null);
  if (rows.length === 0) return <Hint>Файлов пока нет</Hint>;
  return (
    <>
      <ul className="flex flex-col">
        {rows.map((item, index) =>
          item.file ? (
            <li key={`${item.file.id}-${index}`} className="flex items-center gap-1">
              <a
                href={fileUrl(item.file.id, 'download')}
                download={item.file.originalName}
                className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-1.5 py-1.5 transition hover:bg-fill/15"
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-accent/15 text-accent-text">
                  <FileText className="size-4" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium">
                    {item.file.originalName}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {formatFileSize(item.file.size)} · {meta(item)}
                  </span>
                </span>
                <Download className="size-4 shrink-0 text-subtle-foreground" aria-hidden />
              </a>
              <ShowInChat onClick={() => onOpenMessage(item.messageId)} />
            </li>
          ) : null,
        )}
      </ul>
      <MoreButton query={query} />
    </>
  );
}

function LinksTab({ chat, onOpenMessage }: TabProps) {
  const { query, items } = useAttachments(chat.id, 'links');
  if (query.isPending) return <ListSkeleton />;
  if (query.isError) return <Hint>{getErrorMessage(query.error, 'Не удалось загрузить')}</Hint>;
  const rows = items.filter((item) => item.link !== null);
  if (rows.length === 0) return <Hint>Ссылок пока нет</Hint>;
  return (
    <>
      <ul className="flex flex-col">
        {rows.map((item, index) =>
          item.link ? (
            <li key={`${item.messageId}-${index}`} className="flex items-center gap-1">
              <a
                href={item.link.url}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-1.5 py-1.5 transition hover:bg-fill/15"
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-fill/15 text-muted-foreground">
                  <Link2 className="size-4" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium">
                    {item.link.title || item.link.url}
                  </span>
                  <span className="block truncate text-xs text-accent-text">{item.link.url}</span>
                  <span className="block truncate text-xs text-muted-foreground">{meta(item)}</span>
                </span>
              </a>
              <ShowInChat onClick={() => onOpenMessage(item.messageId)} />
            </li>
          ) : null,
        )}
      </ul>
      <MoreButton query={query} />
    </>
  );
}

function PinnedTab({ chat, onOpenMessage }: TabProps) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: messengerKeys.pinned(chat.id),
    queryFn: () => messengerApi.pinned(chat.id),
  });
  const unpin = useMutation({
    mutationFn: (messageId: string) => messengerApi.pin(messageId, false),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: messengerKeys.pinned(chat.id) });
      void queryClient.invalidateQueries({ queryKey: messengerKeys.chat(chat.id) });
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось открепить')),
  });

  if (query.isPending) return <ListSkeleton />;
  if (query.isError) return <Hint>{getErrorMessage(query.error, 'Не удалось загрузить')}</Hint>;
  if (query.data.length === 0) return <Hint>Закреплённых сообщений нет</Hint>;
  return (
    <ul className="flex flex-col gap-1">
      {query.data.map((message) => (
        <li key={message.id} className="flex items-start gap-1">
          <button
            type="button"
            onClick={() => onOpenMessage(message.id)}
            className="min-w-0 flex-1 rounded-md px-2 py-1.5 text-left transition hover:bg-fill/15"
          >
            <span className="flex items-baseline justify-between gap-2">
              <span className="truncate text-[13px] font-semibold">
                {message.author ? shortName(message.author) : 'Система'}
              </span>
              <span className="shrink-0 text-xs tabular-nums text-subtle-foreground">
                {formatDateTime(message.createdAt)}
              </span>
            </span>
            <span className="line-clamp-3 break-words text-[13px] text-muted-foreground">
              {messagePreviewText(message) || 'Сообщение'}
            </span>
          </button>
          {chat.can.pin && (
            <Button
              variant="ghost"
              size="sm"
              className="mt-0.5 shrink-0 px-2"
              disabled={unpin.isPending}
              onClick={() => unpin.mutate(message.id)}
            >
              {unpin.isPending && unpin.variables === message.id ? (
                <LoaderCircle className="animate-spin" aria-hidden />
              ) : (
                'Открепить'
              )}
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Вкладки панели информации: медиа, файлы, ссылки и закреплённые сообщения чата. */
export function InfoAttachments({ chat, onOpenMessage }: TabProps) {
  const [tab, setTab] = useState('media');
  return (
    <Tabs value={tab} onValueChange={setTab}>
      <TabsList className="flex w-full">
        <TabsTrigger value="media" className="flex-1 px-2">
          <Image aria-hidden />
          Медиа
        </TabsTrigger>
        <TabsTrigger value="files" className="flex-1 px-2">
          Файлы
        </TabsTrigger>
        <TabsTrigger value="links" className="flex-1 px-2">
          Ссылки
        </TabsTrigger>
        <TabsTrigger value="pinned" className="flex-1 px-2" aria-label="Закреплённые">
          <Pin aria-hidden />
          {chat.pinnedCount > 0 ? chat.pinnedCount : ''}
        </TabsTrigger>
      </TabsList>
      <TabsContent value="media" className="mt-3">
        <MediaTab chat={chat} onOpenMessage={onOpenMessage} />
      </TabsContent>
      <TabsContent value="files" className="mt-3">
        <FilesTab chat={chat} onOpenMessage={onOpenMessage} />
      </TabsContent>
      <TabsContent value="links" className="mt-3">
        <LinksTab chat={chat} onOpenMessage={onOpenMessage} />
      </TabsContent>
      <TabsContent value="pinned" className="mt-3">
        <PinnedTab chat={chat} onOpenMessage={onOpenMessage} />
      </TabsContent>
    </Tabs>
  );
}
