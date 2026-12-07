import { useState } from 'react';
import { initials, type UserBrief } from '@crm/shared';
import { cn, fileUrl } from '@/lib/utils';

const SIZES = {
  xs: 'size-6 text-[10px]',
  sm: 'size-8 text-xs',
  md: 'size-10 text-sm',
  lg: 'size-14 text-lg',
  xl: 'size-24 text-3xl',
} as const;

/** Спокойные градиенты для аватаров по умолчанию — выбираются по id пользователя. */
const TINTS = [
  'from-accent/80 to-primary',
  'from-success/80 to-success-text',
  'from-warning/80 to-warning-text',
  'from-danger/70 to-danger-text',
  'from-accent/60 to-success/80',
  'from-warning/70 to-danger/80',
] as const;

function tintFor(id: string): string {
  let hash = 0;
  for (let index = 0; index < id.length; index += 1) {
    hash = (hash * 31 + id.charCodeAt(index)) >>> 0;
  }
  return TINTS[hash % TINTS.length] ?? TINTS[0];
}

type AvatarUser = Pick<
  UserBrief,
  'id' | 'email' | 'lastName' | 'firstName' | 'middleName' | 'avatarFileId'
>;

interface AvatarProps {
  user: AvatarUser;
  size?: keyof typeof SIZES;
  className?: string;
}

export function Avatar({ user, size = 'md', className }: AvatarProps) {
  const [failedId, setFailedId] = useState<string | null>(null);
  const showImage = user.avatarFileId !== null && failedId !== user.avatarFileId;

  return (
    <span
      className={cn(
        'relative inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full bg-gradient-to-br font-semibold text-primary-foreground ring-1 ring-border/10',
        SIZES[size],
        tintFor(user.id),
        className,
      )}
      aria-hidden
    >
      {showImage && user.avatarFileId ? (
        <img
          src={fileUrl(user.avatarFileId)}
          alt=""
          className="size-full object-cover"
          loading="lazy"
          onError={() => setFailedId(user.avatarFileId)}
        />
      ) : (
        initials(user)
      )}
    </span>
  );
}
