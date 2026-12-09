import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { fullName } from '@crm/shared';
import { employeesApi } from '@/api';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { Skeleton } from '@/components/ui/skeleton';
import { useCurrentUser } from '@/hooks/useAuth';
import { useDebounce } from '@/hooks/useDebounce';
import { queryKeys } from '@/lib/queryClient';
import { UserAvatar } from './chat-avatar';
import { useOpenDirect } from './hooks';

/** Выбор сотрудника для личного чата. */
export function DirectPickerModal({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const me = useCurrentUser();
  const openDirect = useOpenDirect();
  const [search, setSearch] = useState('');
  const debounced = useDebounce(search.trim(), 250);
  const [busy, setBusy] = useState<string | null>(null);

  const employees = useQuery({
    queryKey: queryKeys.employees({ search: debounced, limit: 50, scope: 'direct-picker' }),
    queryFn: () => employeesApi.list({ search: debounced, limit: 50 }),
    enabled: open,
    placeholderData: keepPreviousData,
  });

  const pick = async (userId: string) => {
    setBusy(userId);
    await openDirect(userId);
    setBusy(null);
    setSearch('');
    onOpenChange(false);
  };

  const items = employees.data?.items ?? [];

  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        if (!next) setSearch('');
        onOpenChange(next);
      }}
      title="Личный чат"
      description="Выберите сотрудника"
      size="sm"
    >
      <Input
        autoFocus
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        placeholder="Поиск по имени или email"
        aria-label="Поиск сотрудника"
        leftIcon={<Search aria-hidden />}
      />
      <div className="mt-3 flex flex-col gap-0.5">
        {employees.isPending ? (
          Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-12" />)
        ) : items.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Никого не нашли</p>
        ) : (
          items.map((employee) => (
            <button
              key={employee.id}
              type="button"
              disabled={busy !== null}
              onClick={() => void pick(employee.id)}
              className="flex items-center gap-3 rounded-lg px-2 py-2 text-left transition hover:bg-fill/15 disabled:opacity-60"
            >
              <UserAvatar user={employee} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">
                  {employee.id === me.id ? 'Избранное (чат с собой)' : fullName(employee)}
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  {[employee.position, employee.departmentName].filter(Boolean).join(' · ') ||
                    employee.email}
                </span>
              </span>
            </button>
          ))
        )}
      </div>
    </Modal>
  );
}
