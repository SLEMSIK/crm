import { useMemo, useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  BellOff,
  ChevronDown,
  Crown,
  Ellipsis,
  LogOut,
  Mail,
  MessageCircle,
  Phone,
  Search,
  Settings2,
  ShieldCheck,
  ShieldOff,
  Trash2,
  UserMinus,
  UserPlus,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  CHAT_MEMBER_ROLE_LABELS,
  MUTE_FOREVER_MS,
  MUTE_OPTIONS,
  MUTE_OPTION_LABELS,
  fullName,
  isMuted,
  messageLink,
  type ChatDetail,
  type ChatMemberDto,
} from '@crm/shared';
import { Badge } from '@/components/ui/badge';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { useCurrentUser } from '@/hooks/useAuth';
import { formatDateTime } from '@/lib/dates';
import { getErrorMessage } from '@/lib/errors';
import { cn, phoneHref } from '@/lib/utils';
import { messengerApi, messengerKeys } from './api';
import { ChatAvatar, UserAvatar } from './chat-avatar';
import { membersLabel } from './format';
import { useChatState, useOpenDirect, usePeerStatus } from './hooks';
import { InfoAttachments } from './info-attachments';
import { AddMembersModal, ChatSettingsForm } from './info-settings';

export interface InfoPanelProps {
  chat: ChatDetail;
  onClose: () => void;
  /** Перейти к сообщению в ленте (из вкладок «Медиа», «Файлы», «Ссылки», «Закреплённые»). */
  onOpenMessage: (messageId: string) => void;
}

function Section({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="border-t px-4 py-4">
      {title && (
        <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-subtle-foreground">
          {title}
        </h3>
      )}
      {children}
    </section>
  );
}

function ActionRow({
  icon,
  label,
  destructive,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  destructive?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex h-10 w-full items-center gap-3 rounded-md px-2 text-left text-sm font-medium transition [&_svg]:size-[18px] [&_svg]:shrink-0',
        destructive ? 'text-danger-text hover:bg-danger/10' : 'hover:bg-fill/15',
      )}
    >
      {icon}
      {label}
    </button>
  );
}

/** Шапка панели: аватар, название и сведения о собеседнике или чате. */
function Summary({ chat }: { chat: ChatDetail }) {
  const peer = chat.isSelf ? null : chat.peer;
  const status = usePeerStatus(peer);
  const group = chat.type !== 'direct';
  return (
    <div className="flex flex-col items-center px-4 pb-5 pt-2 text-center">
      <ChatAvatar chat={chat} size="xl" />
      <h2 className="mt-3 max-w-full break-words text-lg font-bold">{chat.title}</h2>
      {chat.isSelf ? (
        <p className="mt-1 text-[13px] text-muted-foreground">
          Личное пространство: заметки, файлы и пересланные сообщения видны только вам.
        </p>
      ) : peer ? (
        <>
          <p
            className={cn(
              'mt-0.5 text-[13px]',
              status === 'в сети' ? 'text-success-text' : 'text-muted-foreground',
            )}
          >
            {peer.status === 'active' ? status : 'заблокирован'}
          </p>
          <p className="mt-2 text-sm">{peer.position || 'Должность не указана'}</p>
          <p className="text-[13px] text-muted-foreground">{peer.departmentName ?? 'Без отдела'}</p>
          <div className="mt-3 flex w-full flex-col gap-1.5 text-left">
            {peer.phone && (
              <a
                href={phoneHref(peer.phone)}
                className="flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm text-accent-text transition hover:bg-fill/15"
              >
                <Phone className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="truncate">{peer.phone}</span>
              </a>
            )}
            <a
              href={`mailto:${peer.email}`}
              className="flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm text-accent-text transition hover:bg-fill/15"
            >
              <Mail className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="truncate">{peer.email}</span>
            </a>
          </div>
        </>
      ) : group ? (
        <>
          <p className="mt-0.5 text-[13px] text-muted-foreground">
            {membersLabel(chat.membersCount, chat.type === 'channel')}
            {chat.type === 'channel' && (chat.settings.isPublic ? ' · открытый' : ' · закрытый')}
          </p>
          {chat.description && (
            <p className="mt-3 w-full whitespace-pre-wrap break-words text-left text-sm">
              {chat.description}
            </p>
          )}
        </>
      ) : null}
    </div>
  );
}

/** «Без звука»: переключатель и срок. */
function MuteControl({ chat }: { chat: ChatDetail }) {
  const state = useChatState();
  const muted = isMuted(chat.mutedUntil);
  const forever =
    chat.mutedUntil !== null && new Date(chat.mutedUntil).getTime() >= MUTE_FOREVER_MS - 86_400_000;
  return (
    <div>
      <div className="flex items-center justify-between gap-4 px-2">
        <label htmlFor="chat-mute" className="flex min-w-0 cursor-pointer items-center gap-3">
          <BellOff className="size-[18px] shrink-0" aria-hidden />
          <span className="min-w-0">
            <span className="block text-sm font-medium">Без звука</span>
            {muted && (
              <span className="block truncate text-xs text-muted-foreground">
                {forever ? 'навсегда' : `до ${formatDateTime(chat.mutedUntil)}`}
              </span>
            )}
          </span>
        </label>
        <Switch
          id="chat-mute"
          checked={muted}
          onCheckedChange={(checked) =>
            state.mutate({ chatId: chat.id, input: { mute: checked ? 'forever' : null } })
          }
        />
      </div>
      <div className="mt-2.5 flex flex-wrap gap-1.5 px-2" role="group" aria-label="Срок">
        {MUTE_OPTIONS.map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => state.mutate({ chatId: chat.id, input: { mute: option } })}
            className="rounded-full bg-fill/15 px-2.5 py-1 text-xs font-medium text-muted-foreground transition hover:bg-fill/25 hover:text-foreground"
          >
            {MUTE_OPTION_LABELS[option]}
          </button>
        ))}
      </div>
    </div>
  );
}

type MemberAction =
  { kind: 'remove'; member: ChatMemberDto } | { kind: 'transfer'; member: ChatMemberDto };

/** Список участников чата с ролями и управлением — общий для панели и вкладки проекта. */
export function Members({ chat }: { chat: ChatDetail }) {
  const me = useCurrentUser();
  const queryClient = useQueryClient();
  const openDirect = useOpenDirect();
  const [search, setSearch] = useState('');
  const [confirm, setConfirm] = useState<MemberAction | null>(null);

  const apply = (detail: ChatDetail) => {
    queryClient.setQueryData(messengerKeys.chat(chat.id), detail);
    void queryClient.invalidateQueries({ queryKey: messengerKeys.chats });
  };
  const fail = (error: unknown) => toast.error(getErrorMessage(error, 'Не удалось выполнить'));

  const setRole = useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: 'admin' | 'member' }) =>
      messengerApi.setRole(chat.id, userId, role),
    onSuccess: apply,
    onError: fail,
  });
  const transfer = useMutation({
    mutationFn: (userId: string) => messengerApi.transfer(chat.id, userId),
    onSuccess: (detail) => {
      apply(detail);
      setConfirm(null);
    },
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: (userId: string) => messengerApi.removeMember(chat.id, userId),
    onSuccess: () => {
      setConfirm(null);
      void queryClient.invalidateQueries({ queryKey: messengerKeys.chat(chat.id) });
      void queryClient.invalidateQueries({ queryKey: messengerKeys.chats });
    },
    onError: fail,
  });

  const members = useMemo(() => {
    const order = { owner: 0, admin: 1, member: 2, guest: 3 } as const;
    const query = search.trim().toLowerCase();
    return chat.members
      .filter((member) => !query || fullName(member.user).toLowerCase().includes(query))
      .sort(
        (a, b) =>
          order[a.role] - order[b.role] || fullName(a.user).localeCompare(fullName(b.user), 'ru'),
      );
  }, [chat.members, search]);

  const iAmOwner = chat.myRole === 'owner';

  return (
    <>
      {chat.members.length > 8 && (
        <Input
          type="search"
          leftIcon={<Search aria-hidden />}
          placeholder="Найти участника"
          aria-label="Найти участника"
          className="mb-2 h-9"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      )}
      {members.length === 0 ? (
        <p className="px-2 py-4 text-center text-[13px] text-muted-foreground">Никого не нашли</p>
      ) : (
        <ul className="flex flex-col">
          {members.map((member) => {
            const { user } = member;
            const self = user.id === me.id;
            const manageable = chat.can.manage && !self && member.role !== 'owner';
            return (
              <li key={user.id} className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => void openDirect(user.id)}
                  className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 py-1.5 text-left transition hover:bg-fill/15"
                >
                  <UserAvatar user={user} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-medium">
                        {fullName(user)}
                        {self && <span className="text-muted-foreground"> (вы)</span>}
                      </span>
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {user.status !== 'active'
                        ? user.status === 'deleted'
                          ? 'удалён'
                          : 'заблокирован'
                        : user.position || user.departmentName || user.email}
                    </span>
                  </span>
                  {(member.role === 'owner' || member.role === 'admin') && (
                    <Badge variant={member.role === 'owner' ? 'accent' : 'neutral'}>
                      {CHAT_MEMBER_ROLE_LABELS[member.role]}
                    </Badge>
                  )}
                </button>
                {manageable && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        aria-label={`Действия: ${fullName(user)}`}
                        className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition hover:bg-fill/15 hover:text-foreground"
                      >
                        <Ellipsis className="size-4" aria-hidden />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => void openDirect(user.id)}>
                        <MessageCircle aria-hidden />
                        Написать
                      </DropdownMenuItem>
                      {iAmOwner &&
                        (member.role === 'admin' ? (
                          <DropdownMenuItem
                            onSelect={() => setRole.mutate({ userId: user.id, role: 'member' })}
                          >
                            <ShieldOff aria-hidden />
                            Снять администратора
                          </DropdownMenuItem>
                        ) : (
                          <DropdownMenuItem
                            onSelect={() => setRole.mutate({ userId: user.id, role: 'admin' })}
                          >
                            <ShieldCheck aria-hidden />
                            Сделать администратором
                          </DropdownMenuItem>
                        ))}
                      {iAmOwner && user.status === 'active' && (
                        <DropdownMenuItem onSelect={() => setConfirm({ kind: 'transfer', member })}>
                          <Crown aria-hidden />
                          Передать владение
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        destructive
                        onSelect={() => setConfirm({ kind: 'remove', member })}
                      >
                        <UserMinus aria-hidden />
                        Удалить из чата
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open) setConfirm(null);
        }}
        title={
          confirm?.kind === 'transfer'
            ? 'Передать владение?'
            : `Удалить ${confirm ? fullName(confirm.member.user) : ''} из чата?`
        }
        description={
          confirm?.kind === 'transfer'
            ? `Владельцем станет ${confirm ? fullName(confirm.member.user) : ''}, а вы останетесь администратором.`
            : 'Участник сразу потеряет доступ к переписке и файлам чата.'
        }
        confirmLabel={confirm?.kind === 'transfer' ? 'Передать' : 'Удалить'}
        destructive={confirm?.kind === 'remove'}
        loading={transfer.isPending || remove.isPending}
        onConfirm={() => {
          if (!confirm) return;
          if (confirm.kind === 'transfer') transfer.mutate(confirm.member.user.id);
          else remove.mutate(confirm.member.user.id);
        }}
      />
    </>
  );
}

/** Правая панель с информацией о чате. */
export function InfoPanel({ chat, onClose, onOpenMessage }: InfoPanelProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [addOpen, setAddOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [confirm, setConfirm] = useState<'leave' | 'delete' | null>(null);
  const group = chat.type !== 'direct';
  const channel = chat.type === 'channel';
  const project = chat.type === 'project';

  const gone = () => {
    setConfirm(null);
    queryClient.removeQueries({ queryKey: messengerKeys.chat(chat.id) });
    void queryClient.invalidateQueries({ queryKey: messengerKeys.chats });
    void navigate('/messenger');
  };
  const leave = useMutation({
    mutationFn: () => messengerApi.leave(chat.id),
    onSuccess: gone,
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось покинуть чат')),
  });
  const remove = useMutation({
    mutationFn: () => messengerApi.deleteChat(chat.id),
    onSuccess: gone,
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось удалить чат')),
  });

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="pt-safe-4 flex shrink-0 items-center justify-between gap-3 px-4 pb-3">
        <h2 className="text-[15px] font-semibold">Информация</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Закрыть"
          className="flex size-8 items-center justify-center rounded-full bg-fill/15 text-muted-foreground transition hover:bg-fill/25 hover:text-foreground"
        >
          <X className="size-4" aria-hidden />
        </button>
      </header>

      <div className="scrollbar-thin pb-safe-4 min-h-0 flex-1 overflow-y-auto">
        <Summary chat={chat} />

        <Section>
          <div className="flex flex-col gap-2">
            {!chat.isSelf && <MuteControl chat={chat} />}
            {group && chat.can.invite && (
              <ActionRow
                icon={<UserPlus aria-hidden />}
                label="Добавить участников"
                onClick={() => setAddOpen(true)}
              />
            )}
          </div>
        </Section>

        {group && (
          <Section title={channel ? 'Подписчики' : 'Участники'}>
            <Members chat={chat} />
          </Section>
        )}

        {chat.type === 'direct' && !chat.isSelf && chat.commonChats.length > 0 && (
          <Section title="Общие группы">
            <ul className="flex flex-col">
              {chat.commonChats.map((common) => (
                <li key={common.id}>
                  <button
                    type="button"
                    onClick={() => void navigate(messageLink(common.id))}
                    className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left transition hover:bg-fill/15"
                  >
                    <ChatAvatar
                      chat={{ ...common, avatarFileId: null }}
                      size="sm"
                      presence={false}
                    />
                    <span className="truncate text-sm font-medium">{common.title}</span>
                  </button>
                </li>
              ))}
            </ul>
          </Section>
        )}

        <Section>
          <InfoAttachments chat={chat} onOpenMessage={onOpenMessage} />
        </Section>

        {group && chat.can.manage && (
          <Section>
            <button
              type="button"
              aria-expanded={settingsOpen}
              onClick={() => setSettingsOpen((value) => !value)}
              className="flex h-10 w-full items-center gap-3 rounded-md px-2 text-left text-sm font-medium transition hover:bg-fill/15"
            >
              <Settings2 className="size-[18px] shrink-0" aria-hidden />
              <span className="flex-1">
                {channel ? 'Настройки канала' : project ? 'Настройки проекта' : 'Настройки чата'}
              </span>
              <ChevronDown
                className={cn(
                  'size-4 text-muted-foreground transition',
                  settingsOpen && 'rotate-180',
                )}
                aria-hidden
              />
            </button>
            {settingsOpen && (
              <div className="px-2 pt-3">
                <ChatSettingsForm chat={chat} />
              </div>
            )}
          </Section>
        )}

        {group && (chat.can.leave || chat.can.delete) && (
          <Section>
            {chat.can.leave && (
              <ActionRow
                icon={<LogOut aria-hidden />}
                label={
                  channel ? 'Отписаться от канала' : project ? 'Покинуть проект' : 'Покинуть чат'
                }
                destructive
                onClick={() => setConfirm('leave')}
              />
            )}
            {chat.can.delete && (
              <ActionRow
                icon={<Trash2 aria-hidden />}
                label={channel ? 'Удалить канал' : project ? 'Удалить проект' : 'Удалить чат'}
                destructive
                onClick={() => setConfirm('delete')}
              />
            )}
          </Section>
        )}
      </div>

      {group && <AddMembersModal chat={chat} open={addOpen} onOpenChange={setAddOpen} />}

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open) setConfirm(null);
        }}
        title={
          confirm === 'delete'
            ? `Удалить «${chat.title}»?`
            : channel
              ? 'Отписаться от канала?'
              : project
                ? 'Покинуть проект?'
                : 'Покинуть чат?'
        }
        description={
          confirm === 'delete'
            ? project
              ? 'Проект, его переписка и файлы чата будут удалены у всех участников. Задачи и встречи останутся, но без привязки к проекту.'
              : 'Переписка и файлы будут удалены у всех участников. Восстановить их нельзя.'
            : chat.myRole === 'owner'
              ? 'Вы владелец: владение перейдёт одному из администраторов или участников. Если вы последний участник, чат будет удалён.'
              : 'Вы потеряете доступ к переписке и файлам. Вернуться можно только по приглашению.'
        }
        confirmLabel={confirm === 'delete' ? 'Удалить' : channel ? 'Отписаться' : 'Покинуть'}
        destructive
        loading={leave.isPending || remove.isPending}
        onConfirm={() => {
          if (confirm === 'delete') remove.mutate();
          else leave.mutate();
        }}
      />
    </div>
  );
}
