import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { ChatPolicy } from '@crm/shared';
import { UserSelect } from '@/components/common/user-select';
import { Button } from '@/components/ui/button';
import { Input, inputClasses } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { Modal } from '@/components/ui/modal';
import { SimpleSelect } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { getErrorMessage, isApiError } from '@/lib/errors';
import { cn } from '@/lib/utils';
import { messengerApi, messengerKeys } from './api';

const INVITE_OPTIONS = [
  { value: 'all', label: 'Все участники' },
  { value: 'admins', label: 'Только администраторы' },
] as const;

interface CreateChatModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  type: 'group' | 'channel';
  onCreated: (chatId: string) => void;
}

/** Создание группового чата или канала. */
export function CreateChatModal({ open, onOpenChange, type, onCreated }: CreateChatModalProps) {
  const queryClient = useQueryClient();
  const channel = type === 'channel';
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [whoCanInvite, setWhoCanInvite] = useState<ChatPolicy>('all');
  const [isPublic, setIsPublic] = useState(false);
  const [titleError, setTitleError] = useState<string | undefined>();

  useEffect(() => {
    if (!open) return;
    setTitle('');
    setDescription('');
    setMemberIds([]);
    setWhoCanInvite('all');
    setIsPublic(false);
    setTitleError(undefined);
  }, [open, type]);

  const create = useMutation({
    mutationFn: () =>
      messengerApi.createChat({
        type,
        title: title.trim(),
        description: description.trim(),
        memberIds,
        whoCanInvite: channel ? 'admins' : whoCanInvite,
        isPublic: channel && isPublic,
      }),
    onSuccess: (chat) => {
      queryClient.setQueryData(messengerKeys.chat(chat.id), chat);
      void queryClient.invalidateQueries({ queryKey: messengerKeys.chats });
      onOpenChange(false);
      onCreated(chat.id);
    },
    onError: (error) => {
      if (isApiError(error) && error.fields?.title) setTitleError(error.fields.title);
      else toast.error(getErrorMessage(error, 'Не удалось создать чат'));
    },
  });

  const submit = () => {
    if (!title.trim()) {
      setTitleError('Укажите название');
      return;
    }
    create.mutate();
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={channel ? 'Новый канал' : 'Новый групповой чат'}
      description={
        channel
          ? 'В канал пишут владелец и администраторы, остальные читают и комментируют'
          : 'Чат, в котором пишут все участники'
      }
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Отмена
          </Button>
          <Button loading={create.isPending} onClick={submit}>
            Создать
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Field label="Название" htmlFor="chat-title" error={titleError}>
          <Input
            id="chat-title"
            autoFocus
            value={title}
            maxLength={100}
            aria-invalid={titleError !== undefined}
            onChange={(event) => {
              setTitle(event.target.value);
              setTitleError(undefined);
            }}
            placeholder={channel ? 'Например, «Новости компании»' : 'Например, «Отдел продаж»'}
          />
        </Field>
        <Field label="Описание" htmlFor="chat-description">
          <textarea
            id="chat-description"
            value={description}
            maxLength={1000}
            rows={3}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="О чём этот чат (необязательно)"
            className={cn(inputClasses, 'h-auto resize-none py-2')}
          />
        </Field>
        <Field
          label={channel ? 'Подписчики' : 'Участники'}
          htmlFor="chat-members"
          hint="Вы добавляетесь автоматически. Остальных можно пригласить и позже."
        >
          <UserSelect
            id="chat-members"
            multiple
            value={memberIds}
            onChange={setMemberIds}
            placeholder="Выберите сотрудников"
          />
        </Field>
        {channel ? (
          <label className="flex items-center justify-between gap-4 rounded-lg border bg-surface/50 px-3 py-2.5">
            <span className="min-w-0">
              <span className="block text-sm font-medium">Открытый канал</span>
              <span className="block text-[13px] text-muted-foreground">
                Виден в каталоге, подписаться может любой сотрудник
              </span>
            </span>
            <Switch checked={isPublic} onCheckedChange={setIsPublic} />
          </label>
        ) : (
          <Field label="Кто может приглашать" htmlFor="chat-invite">
            <SimpleSelect
              id="chat-invite"
              value={whoCanInvite}
              onValueChange={(value) => setWhoCanInvite(value === 'admins' ? 'admins' : 'all')}
              options={INVITE_OPTIONS}
            />
          </Field>
        )}
        <button type="submit" className="hidden" aria-hidden tabIndex={-1} />
      </form>
    </Modal>
  );
}
