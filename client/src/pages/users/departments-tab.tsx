import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Pencil, Plus, SearchX, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import type { DepartmentDto } from '@crm/shared';
import { departmentsApi } from '@/api';
import { UserCell } from '@/components/common/user-cell';
import { UserSelect } from '@/components/common/user-select';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { GlassPanel } from '@/components/ui/glass';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { Modal } from '@/components/ui/modal';
import { Table, TableContainer, TableSkeleton, Td, Th, Tr } from '@/components/ui/table';
import { Tooltip } from '@/components/ui/tooltip';
import { applyFieldErrors, getErrorMessage } from '@/lib/errors';
import { queryKeys } from '@/lib/queryClient';

type Editing = { mode: 'create' } | { mode: 'edit'; department: DepartmentDto };

export function DepartmentsTab() {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [deleting, setDeleting] = useState<DepartmentDto | null>(null);

  const departments = useQuery({ queryKey: queryKeys.departments, queryFn: departmentsApi.list });

  const remove = useMutation({
    mutationFn: (department: DepartmentDto) => departmentsApi.remove(department.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.departments });
      setDeleting(null);
      toast.success('Отдел удалён');
    },
    onError: (error) => {
      setDeleting(null);
      toast.error(getErrorMessage(error, 'Не удалось удалить отдел'));
    },
  });

  const items = departments.data ?? [];

  return (
    <>
      <div className="mb-4 flex justify-end">
        <Button className="w-full sm:w-auto" onClick={() => setEditing({ mode: 'create' })}>
          <Plus aria-hidden />
          Создать отдел
        </Button>
      </div>

      <GlassPanel className="overflow-hidden">
        {departments.isError ? (
          <EmptyState
            icon={SearchX}
            title="Не удалось загрузить отделы"
            description={getErrorMessage(departments.error)}
            action={
              <Button variant="secondary" onClick={() => void departments.refetch()}>
                Повторить
              </Button>
            }
          />
        ) : !departments.isPending && items.length === 0 ? (
          <EmptyState
            icon={Building2}
            title="Отделов пока нет"
            description="Создайте отделы, чтобы распределить сотрудников и назначить руководителей."
            action={
              <Button onClick={() => setEditing({ mode: 'create' })}>
                <Plus aria-hidden />
                Создать отдел
              </Button>
            }
          />
        ) : (
          <TableContainer>
            <Table>
              <thead>
                <tr>
                  <Th>Название</Th>
                  <Th>Руководитель</Th>
                  <Th>Сотрудников</Th>
                  <Th>
                    <span className="sr-only">Действия</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                {departments.isPending ? (
                  <TableSkeleton columns={4} rows={4} />
                ) : (
                  items.map((department) => (
                    <Tr key={department.id}>
                      <Td className="min-w-[180px] font-medium">{department.name}</Td>
                      <Td className="min-w-[200px]">
                        {department.head ? (
                          <UserCell user={department.head} size="sm" />
                        ) : (
                          <span className="text-subtle-foreground">Не назначен</span>
                        )}
                      </Td>
                      <Td className="tabular-nums">{department.membersCount}</Td>
                      <Td>
                        <div className="flex justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Изменить: ${department.name}`}
                            onClick={() => setEditing({ mode: 'edit', department })}
                          >
                            <Pencil aria-hidden />
                          </Button>
                          <Tooltip
                            label="Сначала переведите сотрудников в другой отдел"
                            disabled={department.membersCount === 0}
                          >
                            <span>
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                className="text-danger-text hover:bg-danger/15"
                                aria-label={`Удалить: ${department.name}`}
                                disabled={department.membersCount > 0}
                                onClick={() => setDeleting(department)}
                              >
                                <Trash2 aria-hidden />
                              </Button>
                            </span>
                          </Tooltip>
                        </div>
                      </Td>
                    </Tr>
                  ))
                )}
              </tbody>
            </Table>
          </TableContainer>
        )}
      </GlassPanel>

      {editing && <DepartmentModal editing={editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title="Удалить отдел?"
        description={
          deleting
            ? `Отдел «${deleting.name}» будет удалён без возможности восстановления.`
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

const formSchema = z.object({
  name: z.string().trim().min(1, 'Укажите название').max(120, 'Не длиннее 120 символов'),
  headId: z.string().nullable(),
});
type DepartmentForm = z.infer<typeof formSchema>;

function DepartmentModal({ editing, onClose }: { editing: Editing; onClose: () => void }) {
  const queryClient = useQueryClient();
  const department = editing.mode === 'edit' ? editing.department : null;
  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<DepartmentForm>({
    resolver: zodResolver(formSchema),
    defaultValues: { name: department?.name ?? '', headId: department?.headId ?? null },
  });

  const save = useMutation({
    mutationFn: (values: DepartmentForm) =>
      department ? departmentsApi.update(department.id, values) : departmentsApi.create(values),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.departments });
      void queryClient.invalidateQueries({ queryKey: queryKeys.users() });
      toast.success(department ? 'Отдел сохранён' : 'Отдел создан');
      onClose();
    },
    onError: (error) => {
      if (!applyFieldErrors(error, setError, ['name', 'headId'])) {
        setError('root', { message: getErrorMessage(error, 'Не удалось сохранить отдел') });
      }
    },
  });

  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={department ? 'Изменить отдел' : 'Новый отдел'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Отмена
          </Button>
          <Button type="submit" form="department-form" loading={save.isPending}>
            {department ? 'Сохранить' : 'Создать'}
          </Button>
        </>
      }
    >
      <form
        id="department-form"
        className="flex flex-col gap-4"
        noValidate
        onSubmit={handleSubmit((values) => save.mutate(values))}
      >
        <Field label="Название" htmlFor="department-name" error={errors.name?.message}>
          <Input
            id="department-name"
            autoFocus
            placeholder="Например, Отдел закупок"
            aria-invalid={Boolean(errors.name)}
            {...register('name')}
          />
        </Field>
        <Field
          label="Руководитель"
          htmlFor="department-head"
          error={errors.headId?.message}
          hint="Можно выбрать пользователя с ролью «Менеджер»"
        >
          <Controller
            control={control}
            name="headId"
            render={({ field }) => (
              <UserSelect
                id="department-head"
                value={field.value}
                onChange={field.onChange}
                role="manager"
                placeholder="Не назначен"
                aria-invalid={Boolean(errors.headId)}
              />
            )}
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
