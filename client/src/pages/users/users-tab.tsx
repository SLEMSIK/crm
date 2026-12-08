import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ellipsis, KeyRound, Lock, LockOpen, Pencil, Search, SearchX, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import {
  ROLES,
  ROLE_LABELS,
  USER_STATUSES,
  USER_STATUS_LABELS,
  fullName,
  passwordSchema,
  type Role,
  type UserDto,
  type UserStatus,
} from '@crm/shared';
import { departmentsApi, usersApi } from '@/api';
import { PasswordInput, PasswordStrength } from '@/components/common/password-input';
import { UserCell } from '@/components/common/user-cell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { EmptyState } from '@/components/ui/empty-state';
import { GlassPanel } from '@/components/ui/glass';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { Modal } from '@/components/ui/modal';
import { Pagination } from '@/components/ui/pagination';
import { SimpleSelect } from '@/components/ui/select';
import { Table, TableContainer, TableSkeleton, Td, Th, Tr } from '@/components/ui/table';
import { useCurrentUser } from '@/hooks/useAuth';
import { useDebounce } from '@/hooks/useDebounce';
import { formatDateTime } from '@/lib/dates';
import { applyFieldErrors, getErrorMessage } from '@/lib/errors';
import { queryKeys } from '@/lib/queryClient';

const PAGE_SIZE = 20;
const ALL = 'all';
const NONE = 'none';

const roleOptions = ROLES.map((role) => ({ value: role, label: ROLE_LABELS[role] }));

/** Удалённые пользователи в списке не показываются, поэтому в фильтре их нет. */
const LIST_STATUSES = USER_STATUSES.filter((status) => status !== 'deleted');

function isRole(value: string): value is Role {
  return (ROLES as readonly string[]).includes(value);
}

function isStatus(value: string): value is UserStatus {
  return (LIST_STATUSES as readonly string[]).includes(value);
}

export function UsersTab() {
  const me = useCurrentUser();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [role, setRole] = useState(ALL);
  const [departmentId, setDepartmentId] = useState(ALL);
  const [status, setStatus] = useState(ALL);
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<UserDto | null>(null);
  const [resetting, setResetting] = useState<UserDto | null>(null);
  const [blocking, setBlocking] = useState<UserDto | null>(null);
  const [deleting, setDeleting] = useState<UserDto | null>(null);
  const debouncedSearch = useDebounce(search.trim());

  const departments = useQuery({ queryKey: queryKeys.departments, queryFn: departmentsApi.list });

  const params = {
    page,
    limit: PAGE_SIZE,
    search: debouncedSearch,
    role: isRole(role) ? role : undefined,
    departmentId: departmentId === ALL ? undefined : departmentId,
    status: isStatus(status) ? status : undefined,
  };
  const users = useQuery({
    queryKey: queryKeys.users(params),
    queryFn: () => usersApi.list(params),
    placeholderData: keepPreviousData,
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.users() });
    void queryClient.invalidateQueries({ queryKey: queryKeys.employees() });
    void queryClient.invalidateQueries({ queryKey: queryKeys.departments });
  };

  const toggleBlock = useMutation({
    mutationFn: (user: UserDto) =>
      user.status === 'active' ? usersApi.block(user.id) : usersApi.unblock(user.id),
    onSuccess: (updated) => {
      invalidate();
      setBlocking(null);
      toast.success(
        updated.status === 'blocked'
          ? `${fullName(updated)}: доступ заблокирован`
          : `${fullName(updated)}: доступ восстановлен`,
      );
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось изменить статус')),
  });

  const remove = useMutation({
    mutationFn: (user: UserDto) => usersApi.remove(user.id),
    onSuccess: (_result, user) => {
      invalidate();
      setDeleting(null);
      toast.success(`${fullName(user) || user.email}: пользователь удалён`);
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось удалить пользователя')),
  });

  const filterChanged = <T,>(setter: (value: T) => void) => {
    return (value: T) => {
      setter(value);
      setPage(1);
    };
  };

  const items = users.data?.items ?? [];
  const filtered = debouncedSearch !== '' || role !== ALL || departmentId !== ALL || status !== ALL;

  return (
    <>
      <div className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(220px,1fr)_180px_200px_170px]">
        <Input
          type="search"
          leftIcon={<Search aria-hidden />}
          placeholder="Поиск по ФИО или email"
          aria-label="Поиск пользователей"
          value={search}
          onChange={(event) => filterChanged(setSearch)(event.target.value)}
        />
        <SimpleSelect
          aria-label="Роль"
          value={role}
          onValueChange={filterChanged(setRole)}
          options={[{ value: ALL, label: 'Все роли' }, ...roleOptions]}
        />
        <SimpleSelect
          aria-label="Отдел"
          value={departmentId}
          onValueChange={filterChanged(setDepartmentId)}
          options={[
            { value: ALL, label: 'Все отделы' },
            ...(departments.data ?? []).map((department) => ({
              value: department.id,
              label: department.name,
            })),
            { value: NONE, label: 'Без отдела' },
          ]}
        />
        <SimpleSelect
          aria-label="Статус"
          value={status}
          onValueChange={filterChanged(setStatus)}
          options={[
            { value: ALL, label: 'Любой статус' },
            ...LIST_STATUSES.map((value) => ({ value, label: USER_STATUS_LABELS[value] })),
          ]}
        />
      </div>

      <GlassPanel className="overflow-hidden">
        {users.isError ? (
          <EmptyState
            icon={SearchX}
            title="Не удалось загрузить пользователей"
            description={getErrorMessage(users.error)}
            action={
              <Button variant="secondary" onClick={() => void users.refetch()}>
                Повторить
              </Button>
            }
          />
        ) : !users.isPending && items.length === 0 ? (
          <EmptyState
            icon={SearchX}
            title="Никого не нашли"
            description={
              filtered
                ? 'Попробуйте изменить запрос или сбросить фильтры.'
                : 'Пользователей пока нет.'
            }
          />
        ) : (
          <TableContainer>
            <Table>
              <thead>
                <tr>
                  <Th>Пользователь</Th>
                  <Th>Роль</Th>
                  <Th>Отдел</Th>
                  <Th>Должность</Th>
                  <Th>Статус</Th>
                  <Th>Последний вход</Th>
                  <Th>
                    <span className="sr-only">Действия</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                {users.isPending ? (
                  <TableSkeleton columns={7} />
                ) : (
                  items.map((user) => (
                    <Tr key={user.id}>
                      <Td className="min-w-[240px]">
                        <UserCell user={user} size="sm" secondary={user.email} />
                      </Td>
                      <Td>
                        <Badge variant={user.role === 'admin' ? 'accent' : 'neutral'}>
                          {ROLE_LABELS[user.role]}
                        </Badge>
                      </Td>
                      <Td className="whitespace-nowrap">{user.departmentName ?? '—'}</Td>
                      <Td className="whitespace-nowrap">{user.position || '—'}</Td>
                      <Td>
                        <Badge variant={user.status === 'active' ? 'success' : 'danger'}>
                          {USER_STATUS_LABELS[user.status]}
                        </Badge>
                      </Td>
                      <Td className="whitespace-nowrap tabular-nums text-muted-foreground">
                        {formatDateTime(user.lastLoginAt)}
                      </Td>
                      <Td className="w-12 text-right">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`Действия: ${fullName(user)}`}
                            >
                              <Ellipsis aria-hidden />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onSelect={() => setEditing(user)}>
                              <Pencil aria-hidden />
                              Изменить
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => setResetting(user)}>
                              <KeyRound aria-hidden />
                              Сбросить пароль
                            </DropdownMenuItem>
                            {user.id !== me.id && (
                              <>
                                <DropdownMenuSeparator />
                                {user.status === 'active' ? (
                                  <DropdownMenuItem destructive onSelect={() => setBlocking(user)}>
                                    <Lock aria-hidden />
                                    Заблокировать
                                  </DropdownMenuItem>
                                ) : (
                                  <DropdownMenuItem onSelect={() => toggleBlock.mutate(user)}>
                                    <LockOpen aria-hidden />
                                    Разблокировать
                                  </DropdownMenuItem>
                                )}
                                <DropdownMenuItem destructive onSelect={() => setDeleting(user)}>
                                  <Trash2 aria-hidden />
                                  Удалить
                                </DropdownMenuItem>
                              </>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </Td>
                    </Tr>
                  ))
                )}
              </tbody>
            </Table>
          </TableContainer>
        )}
      </GlassPanel>

      {users.data && (
        <Pagination
          page={users.data.page}
          limit={users.data.limit}
          total={users.data.total}
          onPageChange={setPage}
        />
      )}

      {editing && (
        <EditUserModal
          user={editing}
          isSelf={editing.id === me.id}
          onClose={() => setEditing(null)}
          onSaved={invalidate}
        />
      )}
      {resetting && <ResetPasswordModal user={resetting} onClose={() => setResetting(null)} />}
      <ConfirmDialog
        open={blocking !== null}
        onOpenChange={(open) => {
          if (!open) setBlocking(null);
        }}
        title="Заблокировать пользователя?"
        description={
          blocking
            ? `${fullName(blocking)} сразу потеряет доступ: все активные сессии будут завершены.`
            : undefined
        }
        confirmLabel="Заблокировать"
        destructive
        loading={toggleBlock.isPending}
        onConfirm={() => {
          if (blocking) toggleBlock.mutate(blocking);
        }}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title="Удалить пользователя?"
        description={
          deleting
            ? `${fullName(deleting) || deleting.email} потеряет доступ и исчезнет из списков сотрудников. Его задачи, заявки и записи в журнале сохранятся. Восстановить учётную запись нельзя — только пригласить заново.`
            : undefined
        }
        confirmLabel="Удалить"
        destructive
        loading={remove.isPending}
        onConfirm={() => {
          if (deleting) remove.mutate(deleting);
        }}
      />
    </>
  );
}

const editSchema = z.object({
  role: z.enum(ROLES),
  departmentId: z.string(),
  position: z.string().trim().max(120, 'Не длиннее 120 символов'),
});
type EditForm = z.infer<typeof editSchema>;

function EditUserModal({
  user,
  isSelf,
  onClose,
  onSaved,
}: {
  user: UserDto;
  isSelf: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const departments = useQuery({ queryKey: queryKeys.departments, queryFn: departmentsApi.list });
  const {
    register,
    handleSubmit,
    setError,
    setValue,
    watch,
    formState: { errors },
  } = useForm<EditForm>({
    resolver: zodResolver(editSchema),
    defaultValues: {
      role: user.role,
      departmentId: user.departmentId ?? NONE,
      position: user.position,
    },
  });

  const save = useMutation({
    mutationFn: (values: EditForm) =>
      usersApi.update(user.id, {
        role: values.role,
        departmentId: values.departmentId === NONE ? null : values.departmentId,
        position: values.position,
      }),
    onSuccess: () => {
      onSaved();
      toast.success('Изменения сохранены');
      onClose();
    },
    onError: (error) => {
      if (!applyFieldErrors(error, setError, ['role', 'departmentId', 'position'])) {
        setError('root', { message: getErrorMessage(error, 'Не удалось сохранить') });
      }
    },
  });

  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Изменить пользователя"
      description={fullName(user)}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Отмена
          </Button>
          <Button type="submit" form="edit-user-form" loading={save.isPending}>
            Сохранить
          </Button>
        </>
      }
    >
      <form
        id="edit-user-form"
        className="flex flex-col gap-4"
        noValidate
        onSubmit={handleSubmit((values) => save.mutate(values))}
      >
        <Field
          label="Роль"
          htmlFor="edit-role"
          error={errors.role?.message}
          hint={isSelf ? 'Свою роль изменить нельзя' : undefined}
        >
          <SimpleSelect
            id="edit-role"
            value={watch('role')}
            disabled={isSelf}
            onValueChange={(value) => {
              if (isRole(value)) setValue('role', value, { shouldDirty: true });
            }}
            options={roleOptions}
          />
        </Field>
        <Field label="Отдел" htmlFor="edit-department" error={errors.departmentId?.message}>
          <SimpleSelect
            id="edit-department"
            value={watch('departmentId')}
            onValueChange={(value) => setValue('departmentId', value, { shouldDirty: true })}
            options={[
              { value: NONE, label: 'Без отдела' },
              ...(departments.data ?? []).map((department) => ({
                value: department.id,
                label: department.name,
              })),
            ]}
          />
        </Field>
        <Field label="Должность" htmlFor="edit-position" error={errors.position?.message}>
          <Input
            id="edit-position"
            placeholder="Например, менеджер по закупкам"
            aria-invalid={Boolean(errors.position)}
            {...register('position')}
          />
        </Field>
        {errors.root?.message && (
          <p role="alert" className="rounded-md bg-danger/10 px-3 py-2.5 text-sm text-danger-text">
            {errors.root.message}
          </p>
        )}
      </form>
    </Modal>
  );
}

const resetSchema = z.object({ password: passwordSchema });
type ResetForm = z.infer<typeof resetSchema>;

function ResetPasswordModal({ user, onClose }: { user: UserDto; onClose: () => void }) {
  const {
    register,
    handleSubmit,
    setError,
    watch,
    formState: { errors },
  } = useForm<ResetForm>({
    resolver: zodResolver(resetSchema),
    defaultValues: { password: '' },
  });

  const reset = useMutation({
    mutationFn: (values: ResetForm) => usersApi.resetPassword(user.id, values.password),
    onSuccess: () => {
      toast.success('Временный пароль задан', {
        description: 'При следующем входе пользователь должен будет его сменить.',
      });
      onClose();
    },
    onError: (error) => {
      if (!applyFieldErrors(error, setError, ['password'])) {
        setError('root', { message: getErrorMessage(error, 'Не удалось сбросить пароль') });
      }
    },
  });

  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Сбросить пароль"
      description={fullName(user)}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Отмена
          </Button>
          <Button type="submit" form="reset-password-form" loading={reset.isPending}>
            Задать пароль
          </Button>
        </>
      }
    >
      <form
        id="reset-password-form"
        className="flex flex-col gap-4"
        noValidate
        onSubmit={handleSubmit((values) => reset.mutate(values))}
      >
        <p className="text-sm text-muted-foreground">
          Задайте временный пароль и передайте его пользователю. Все его активные сессии завершатся,
          а при следующем входе система попросит сменить пароль.
        </p>
        <Field
          label="Временный пароль"
          htmlFor="reset-password"
          error={errors.password?.message ?? errors.root?.message}
          hint="Минимум 8 символов"
        >
          <PasswordInput
            id="reset-password"
            autoComplete="new-password"
            autoFocus
            aria-invalid={Boolean(errors.password)}
            {...register('password')}
          />
          <PasswordStrength password={watch('password')} />
        </Field>
      </form>
    </Modal>
  );
}
