import { fullName, type UserBrief } from '@crm/shared';
import { Avatar } from '@/components/ui/avatar';
import { cn } from '@/lib/utils';

interface UserCellProps {
  user: UserBrief;
  secondary?: string;
  size?: 'sm' | 'md';
  className?: string;
}

/** Аватар + ФИО + вторая строка (email, должность). */
export function UserCell({ user, secondary, size = 'md', className }: UserCellProps) {
  const name = fullName(user);
  const second = secondary ?? (name === user.email ? undefined : user.email);
  return (
    <span className={cn('flex min-w-0 items-center gap-3', className)}>
      <Avatar user={user} size={size} />
      <span className="min-w-0">
        <span className="block truncate font-medium">{name}</span>
        {second && (
          <span className="block truncate text-[13px] text-muted-foreground">{second}</span>
        )}
      </span>
    </span>
  );
}
