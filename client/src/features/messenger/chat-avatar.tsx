import { useState } from 'react';
import { Bookmark, FolderKanban, Megaphone, Users } from 'lucide-react';
import type { ChatType, UserBrief } from '@crm/shared';
import { Avatar } from '@/components/ui/avatar';
import { cn, fileUrl } from '@/lib/utils';
import { useOnline } from './hooks';

const SIZES = {
  xs: 'size-6 [&_svg]:size-3',
  sm: 'size-8 [&_svg]:size-4',
  md: 'size-10 [&_svg]:size-[18px]',
  lg: 'size-12 [&_svg]:size-5',
  xl: 'size-24 [&_svg]:size-10',
} as const;

const DOTS = {
  xs: 'size-2',
  sm: 'size-2.5',
  md: 'size-3',
  lg: 'size-3.5',
  xl: 'size-5',
} as const;

const TINTS = [
  'from-accent/80 to-primary',
  'from-success/80 to-success-text',
  'from-warning/80 to-warning-text',
  'from-accent/60 to-success/80',
  'from-warning/70 to-danger/80',
] as const;

function tintFor(id: string): string {
  let hash = 0;
  for (let index = 0; index < id.length; index += 1)
    hash = (hash * 31 + id.charCodeAt(index)) >>> 0;
  return TINTS[hash % TINTS.length] ?? TINTS[0];
}

/** Зелёная точка «в сети» поверх аватара. */
export function OnlineDot({ userId, size = 'md' }: { userId: string; size?: keyof typeof DOTS }) {
  const online = useOnline(userId);
  if (!online) return null;
  return (
    <span
      className={cn(
        'absolute bottom-0 right-0 rounded-full bg-success ring-2 ring-surface',
        DOTS[size],
      )}
      aria-label="в сети"
    />
  );
}

interface UserAvatarProps {
  user: UserBrief;
  size?: keyof typeof SIZES;
  /** Показывать точку «в сети». */
  presence?: boolean;
  className?: string;
}

/** Аватар сотрудника с отметкой «в сети». */
export function UserAvatar({ user, size = 'md', presence = true, className }: UserAvatarProps) {
  return (
    <span className={cn('relative inline-flex shrink-0', className)}>
      <Avatar
        user={user}
        size={size === 'lg' ? 'md' : size}
        className={SIZES[size].split(' ')[0]}
      />
      {presence && <OnlineDot userId={user.id} size={size} />}
    </span>
  );
}

interface ChatAvatarProps {
  chat: {
    id: string;
    type: ChatType;
    title: string;
    avatarFileId: string | null;
    peer?: UserBrief | null;
    isSelf?: boolean;
  };
  size?: keyof typeof SIZES;
  presence?: boolean;
  className?: string;
}

/** Аватар чата: собеседник, «Избранное», картинка группы или значок по типу. */
export function ChatAvatar({ chat, size = 'md', presence = true, className }: ChatAvatarProps) {
  const [failed, setFailed] = useState<string | null>(null);
  if (chat.type === 'direct' && chat.peer && !chat.isSelf) {
    return <UserAvatar user={chat.peer} size={size} presence={presence} className={className} />;
  }
  const Icon = chat.isSelf
    ? Bookmark
    : chat.type === 'channel'
      ? Megaphone
      : chat.type === 'project'
        ? FolderKanban
        : Users;
  const image = chat.avatarFileId !== null && failed !== chat.avatarFileId;
  return (
    <span
      className={cn(
        'relative inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full bg-gradient-to-br text-primary-foreground ring-1 ring-border/10',
        SIZES[size],
        chat.isSelf ? 'from-accent to-primary' : tintFor(chat.id),
        className,
      )}
      aria-hidden
    >
      {image && chat.avatarFileId ? (
        <img
          src={fileUrl(chat.avatarFileId)}
          alt=""
          className="size-full object-cover"
          loading="lazy"
          onError={() => setFailed(chat.avatarFileId)}
        />
      ) : (
        <Icon strokeWidth={2} aria-hidden />
      )}
    </span>
  );
}
