import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Megaphone, Search } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { Skeleton } from '@/components/ui/skeleton';
import { useDebounce } from '@/hooks/useDebounce';
import { getErrorMessage } from '@/lib/errors';
import { messengerApi, messengerKeys } from './api';
import { ChatAvatar } from './chat-avatar';
import { membersLabel } from './format';

interface ChannelCatalogModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenChat: (chatId: string) => void;
}

/** Каталог открытых каналов: подписаться может любой сотрудник. */
export function ChannelCatalogModal({ open, onOpenChange, onOpenChat }: ChannelCatalogModalProps) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const debounced = useDebounce(search.trim(), 250);

  const channels = useQuery({
    queryKey: messengerKeys.channels(debounced),
    queryFn: () => messengerApi.channels(debounced || undefined),
    enabled: open,
    placeholderData: keepPreviousData,
  });

  const go = (chatId: string) => {
    onOpenChange(false);
    onOpenChat(chatId);
  };

  const join = useMutation({
    mutationFn: (chatId: string) => messengerApi.join(chatId),
    onSuccess: (chat) => {
      queryClient.setQueryData(messengerKeys.chat(chat.id), chat);
      void queryClient.invalidateQueries({ queryKey: messengerKeys.chats });
      void queryClient.invalidateQueries({ queryKey: ['messenger', 'channels'] });
      go(chat.id);
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось подписаться')),
  });

  const items = channels.data ?? [];

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Каталог каналов"
      description="Открытые каналы компании"
    >
      <Input
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        placeholder="Поиск канала"
        aria-label="Поиск канала"
        leftIcon={<Search aria-hidden />}
      />
      <div className="mt-3 flex flex-col gap-1">
        {channels.isPending ? (
          Array.from({ length: 4 }, (_, index) => <Skeleton key={index} className="h-14" />)
        ) : items.length === 0 ? (
          <EmptyState
            icon={Megaphone}
            title={debounced ? 'Ничего не нашли' : 'Открытых каналов пока нет'}
            description={
              debounced
                ? undefined
                : 'Создайте канал и включите «Открытый канал» — он появится здесь.'
            }
            className="py-8"
          />
        ) : (
          items.map((channel) => (
            <div key={channel.id} className="flex items-center gap-3 rounded-lg px-2 py-2">
              <ChatAvatar chat={{ ...channel, type: 'channel' }} presence={false} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{channel.title}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {membersLabel(channel.membersCount, true)}
                  {channel.description ? ` · ${channel.description}` : ''}
                </p>
              </div>
              {channel.joined ? (
                <Button variant="secondary" size="sm" onClick={() => go(channel.id)}>
                  Открыть
                </Button>
              ) : (
                <Button
                  size="sm"
                  loading={join.isPending && join.variables === channel.id}
                  disabled={join.isPending}
                  onClick={() => join.mutate(channel.id)}
                >
                  Вступить
                </Button>
              )}
            </div>
          ))
        )}
      </div>
    </Modal>
  );
}
