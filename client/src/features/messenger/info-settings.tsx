import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ImagePlus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  CHAT_IMAGE_MIMES,
  type ChatDetail,
  type ChatPolicy,
  type UpdateChatInput,
} from '@crm/shared';
import { filesApi } from '@/api';
import { UserSelect } from '@/components/common/user-select';
import { Button } from '@/components/ui/button';
import { Input, inputClasses } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { SimpleSelect } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { getErrorMessage } from '@/lib/errors';
import { cn } from '@/lib/utils';
import { messengerApi, messengerKeys } from './api';
import { ChatAvatar } from './chat-avatar';

const POLICY_OPTIONS = [
  { value: 'all', label: 'Все участники' },
  { value: 'admins', label: 'Только администраторы' },
] as const;

const toPolicy = (value: string): ChatPolicy => (value === 'admins' ? 'admins' : 'all');

/** Сохраняет изменения чата и кладёт свежие данные в кэш. */
function useUpdateChat(chatId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateChatInput) => messengerApi.updateChat(chatId, input),
    onSuccess: (detail) => {
      queryClient.setQueryData(messengerKeys.chat(chatId), detail);
      void queryClient.invalidateQueries({ queryKey: messengerKeys.chats });
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось сохранить')),
  });
}

/** Настройки группы или канала: название, описание, аватар, права участников. */
export function ChatSettingsForm({ chat }: { chat: ChatDetail }) {
  const update = useUpdateChat(chat.id);
  const fileRef = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState(chat.title);
  const [description, setDescription] = useState(chat.description);
  const [uploading, setUploading] = useState(false);

  // Название и описание мог поменять другой администратор.
  useEffect(() => {
    setTitle(chat.title);
    setDescription(chat.description);
  }, [chat.title, chat.description]);

  const dirty = title.trim() !== chat.title || description.trim() !== chat.description;
  const channel = chat.type === 'channel';

  const uploadAvatar = async (file: File) => {
    if (!CHAT_IMAGE_MIMES.includes(file.type)) {
      toast.error('Подойдёт картинка JPG, PNG или WebP');
      return;
    }
    setUploading(true);
    try {
      const uploaded = await filesApi.upload(file);
      await update.mutateAsync({ avatarFileId: uploaded.id });
    } catch (error) {
      // Ошибку сохранения уже показала мутация; здесь — только сбой загрузки файла.
      if (!update.isError) toast.error(getErrorMessage(error, 'Не удалось загрузить картинку'));
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <ChatAvatar chat={chat} size="lg" presence={false} />
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            size="sm"
            loading={uploading}
            onClick={() => fileRef.current?.click()}
          >
            <ImagePlus aria-hidden />
            {chat.avatarFileId ? 'Заменить' : 'Загрузить аватар'}
          </Button>
          {chat.avatarFileId && (
            <Button
              variant="ghost"
              size="sm"
              disabled={update.isPending}
              onClick={() => update.mutate({ avatarFileId: null })}
            >
              <Trash2 aria-hidden />
              Убрать
            </Button>
          )}
        </div>
        <input
          ref={fileRef}
          type="file"
          accept={CHAT_IMAGE_MIMES.join(',')}
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void uploadAvatar(file);
          }}
        />
      </div>

      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (!title.trim()) {
            toast.error('Укажите название');
            return;
          }
          update.mutate({ title: title.trim(), description: description.trim() });
        }}
      >
        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-subtle-foreground">Название</span>
          <Input value={title} maxLength={100} onChange={(event) => setTitle(event.target.value)} />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-subtle-foreground">Описание</span>
          <textarea
            value={description}
            maxLength={1000}
            rows={3}
            onChange={(event) => setDescription(event.target.value)}
            className={cn(inputClasses, 'h-auto resize-none py-2')}
          />
        </label>
        {dirty && (
          <div className="flex gap-2">
            <Button type="submit" size="sm" loading={update.isPending}>
              Сохранить
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setTitle(chat.title);
                setDescription(chat.description);
              }}
            >
              Отменить
            </Button>
          </div>
        )}
      </form>

      {!channel && (
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-subtle-foreground">Кто может писать</span>
          <SimpleSelect
            aria-label="Кто может писать"
            value={chat.settings.whoCanPost}
            disabled={update.isPending}
            onValueChange={(value) => update.mutate({ whoCanPost: toPolicy(value) })}
            options={POLICY_OPTIONS}
          />
        </div>
      )}
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-subtle-foreground">Кто может приглашать</span>
        <SimpleSelect
          aria-label="Кто может приглашать"
          value={chat.settings.whoCanInvite}
          disabled={update.isPending}
          onValueChange={(value) => update.mutate({ whoCanInvite: toPolicy(value) })}
          options={POLICY_OPTIONS}
        />
      </div>
      {channel && (
        <div className="flex items-center justify-between gap-4">
          <label htmlFor="chat-public" className="min-w-0 cursor-pointer">
            <span className="block text-sm font-medium">Открытый канал</span>
            <span className="mt-0.5 block text-[13px] text-muted-foreground">
              Виден в каталоге, подписаться может любой сотрудник
            </span>
          </label>
          <Switch
            id="chat-public"
            checked={chat.settings.isPublic}
            disabled={update.isPending}
            onCheckedChange={(checked) => update.mutate({ isPublic: checked })}
          />
        </div>
      )}
    </div>
  );
}

interface AddMembersModalProps {
  chat: ChatDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function AddMembersModal({ chat, open, onOpenChange }: AddMembersModalProps) {
  const queryClient = useQueryClient();
  const [userIds, setUserIds] = useState<string[]>([]);

  useEffect(() => {
    if (open) setUserIds([]);
  }, [open]);

  const existing = new Set(chat.members.map((member) => member.user.id));
  const fresh = userIds.filter((id) => !existing.has(id));

  const add = useMutation({
    mutationFn: () => messengerApi.addMembers(chat.id, fresh),
    onSuccess: (detail) => {
      queryClient.setQueryData(messengerKeys.chat(chat.id), detail);
      void queryClient.invalidateQueries({ queryKey: messengerKeys.chats });
      toast.success(chat.type === 'channel' ? 'Подписчики добавлены' : 'Участники добавлены');
      onOpenChange(false);
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось добавить участников')),
  });

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Добавить участников"
      description={
        chat.type === 'channel'
          ? 'Новые подписчики увидят все прошлые публикации'
          : 'Новые участники увидят всю историю переписки'
      }
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Отмена
          </Button>
          <Button
            disabled={fresh.length === 0}
            loading={add.isPending}
            onClick={() => add.mutate()}
          >
            Добавить{fresh.length > 0 ? ` (${fresh.length})` : ''}
          </Button>
        </>
      }
    >
      <UserSelect
        multiple
        value={userIds}
        onChange={setUserIds}
        placeholder="Выберите сотрудников"
      />
      {userIds.length > fresh.length && (
        <p className="mt-2 text-[13px] text-muted-foreground">
          Уже состоят в чате: {userIds.length - fresh.length}. Они будут пропущены.
        </p>
      )}
    </Modal>
  );
}
