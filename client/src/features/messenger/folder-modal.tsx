import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { MESSENGER_LIMITS, type ChatDto, type FolderDto } from '@crm/shared';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Input } from '@/components/ui/input';
import { Field, Label } from '@/components/ui/label';
import { Modal } from '@/components/ui/modal';
import { getErrorMessage } from '@/lib/errors';
import { cn } from '@/lib/utils';
import { messengerApi, messengerKeys } from './api';
import { ChatAvatar } from './chat-avatar';

const EMOJI = ['📁', '💼', '⭐', '🔥', '👥', '📣', '🏠', '🛠️', '💰', '📦', '🎯', '❤️'];

interface FolderModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** null — новая папка. */
  folder: FolderDto | null;
  chats: ChatDto[];
  /** Папку удалили — список возвращается на вкладку «Все». */
  onDeleted?: (folderId: string) => void;
}

/** Создание и настройка личной папки чатов. */
export function FolderModal({ open, onOpenChange, folder, chats, onDeleted }: FolderModalProps) {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [emoji, setEmoji] = useState(EMOJI[0] ?? '📁');
  const [chatIds, setChatIds] = useState<string[]>([]);
  const [nameError, setNameError] = useState<string | undefined>();
  const [search, setSearch] = useState('');
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(folder?.name ?? '');
    setEmoji(folder?.emoji ?? EMOJI[0] ?? '📁');
    setChatIds(folder?.chatIds ?? []);
    setNameError(undefined);
    setSearch('');
  }, [open, folder]);

  const save = useMutation({
    mutationFn: () => {
      const input = { name: name.trim(), emoji, chatIds };
      return folder
        ? messengerApi.updateFolder(folder.id, input)
        : messengerApi.createFolder(input);
    },
    onSuccess: (folders) => {
      queryClient.setQueryData(messengerKeys.folders, folders);
      void queryClient.invalidateQueries({ queryKey: messengerKeys.chats });
      onOpenChange(false);
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось сохранить папку')),
  });

  const remove = useMutation({
    mutationFn: (id: string) => messengerApi.deleteFolder(id),
    onSuccess: (_result, id) => {
      queryClient.setQueryData<FolderDto[]>(messengerKeys.folders, (folders) =>
        folders?.filter((item) => item.id !== id),
      );
      void queryClient.invalidateQueries({ queryKey: messengerKeys.folders });
      void queryClient.invalidateQueries({ queryKey: messengerKeys.chats });
      setConfirming(false);
      onOpenChange(false);
      onDeleted?.(id);
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось удалить папку')),
  });

  const submit = () => {
    if (!name.trim()) {
      setNameError('Укажите название');
      return;
    }
    save.mutate();
  };

  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();
    return query ? chats.filter((chat) => chat.title.toLowerCase().includes(query)) : chats;
  }, [chats, search]);

  const toggle = (chatId: string) =>
    setChatIds((current) =>
      current.includes(chatId) ? current.filter((id) => id !== chatId) : [...current, chatId],
    );

  return (
    <>
      <Modal
        open={open}
        onOpenChange={onOpenChange}
        title={folder ? 'Папка' : 'Новая папка'}
        description="Папки видите только вы"
        footer={
          <>
            {folder && (
              <Button variant="danger" className="sm:mr-auto" onClick={() => setConfirming(true)}>
                <Trash2 aria-hidden />
                Удалить папку
              </Button>
            )}
            <Button variant="secondary" onClick={() => onOpenChange(false)}>
              Отмена
            </Button>
            <Button loading={save.isPending} onClick={submit}>
              {folder ? 'Сохранить' : 'Создать'}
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
          <Field label="Название" htmlFor="folder-name" error={nameError}>
            <Input
              id="folder-name"
              autoFocus
              value={name}
              maxLength={MESSENGER_LIMITS.folderNameLength}
              aria-invalid={nameError !== undefined}
              onChange={(event) => {
                setName(event.target.value);
                setNameError(undefined);
              }}
              placeholder="Например, «Работа»"
            />
          </Field>
          <div className="flex flex-col gap-1.5">
            <Label>Значок</Label>
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Значок папки">
              {EMOJI.map((item) => (
                <button
                  key={item}
                  type="button"
                  role="radio"
                  aria-checked={emoji === item}
                  onClick={() => setEmoji(item)}
                  className={cn(
                    'flex size-9 items-center justify-center rounded-lg text-lg transition',
                    emoji === item
                      ? 'bg-accent/20 ring-2 ring-accent/50'
                      : 'bg-fill/10 hover:bg-fill/20',
                  )}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label>Чаты в папке{chatIds.length > 0 ? ` · ${chatIds.length}` : ''}</Label>
            {chats.length > 8 && (
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Найти чат"
                aria-label="Найти чат"
              />
            )}
            <div className="scrollbar-thin flex max-h-64 flex-col gap-0.5 overflow-y-auto rounded-lg border bg-surface/40 p-1">
              {visible.length === 0 ? (
                <p className="px-3 py-6 text-center text-sm text-muted-foreground">
                  {chats.length === 0 ? 'Чатов пока нет' : 'Ничего не нашли'}
                </p>
              ) : (
                visible.map((chat) => (
                  <label
                    key={chat.id}
                    className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 transition hover:bg-fill/15"
                  >
                    <Checkbox
                      checked={chatIds.includes(chat.id)}
                      onCheckedChange={() => toggle(chat.id)}
                    />
                    <ChatAvatar chat={chat} size="sm" presence={false} />
                    <span className="min-w-0 flex-1 truncate text-sm">{chat.title}</span>
                  </label>
                ))
              )}
            </div>
          </div>
          <button type="submit" className="hidden" aria-hidden tabIndex={-1} />
        </form>
      </Modal>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Удалить папку?"
        description={`Папка «${folder?.name ?? ''}» исчезнет, чаты останутся в общем списке.`}
        confirmLabel="Удалить"
        destructive
        loading={remove.isPending}
        onConfirm={() => folder && remove.mutate(folder.id)}
      />
    </>
  );
}
