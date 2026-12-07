import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, MailPlus, SearchX, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  INVITE_STATUSES,
  INVITE_STATUS_LABELS,
  ROLES,
  ROLE_LABELS,
  fullName,
  type InviteDto,
  type InviteStatus,
  type Role,
} from '@crm/shared';
import { departmentsApi, invitesApi } from '@/api';
import { UserCell } from '@/components/common/user-cell';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { GlassPanel } from '@/components/ui/glass';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { Modal } from '@/components/ui/modal';
import { Pagination } from '@/components/ui/pagination';
import { SimpleSelect } from '@/components/ui/select';
import { Table, TableContainer, TableSkeleton, Td, Th, Tr } from '@/components/ui/table';
import { formatDateTime } from '@/lib/dates';
import { getErrorMessage } from '@/lib/errors';
import { queryKeys } from '@/lib/queryClient';

const PAGE_SIZE = 20;
const ALL = 'all';
const NONE = 'none';

const STATUS_VARIANTS: Record<InviteStatus, BadgeVariant> = {
  active: 'success',
  used: 'neutral',
  revoked: 'danger',
};

function isStatus(value: string): value is InviteStatus {
  return (INVITE_STATUSES as readonly string[]).includes(value);
}

function isRole(value: string): value is Role {
  return (ROLES as readonly string[]).includes(value);
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function InvitesTab() {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState(ALL);
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<InviteDto | null>(null);

  const params = { page, limit: PAGE_SIZE, status: isStatus(status) ? status : undefined };
  const invites = useQuery({
    queryKey: queryKeys.invites(params),
    queryFn: () => invitesApi.list(params),
    placeholderData: keepPreviousData,
  });

  const revoke = useMutation({
    mutationFn: (invite: InviteDto) => invitesApi.revoke(invite.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.invites() });
      setRevoking(null);
      toast.success('Приглашение отозвано');
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось отозвать приглашение')),
  });

  const items = invites.data?.items ?? [];

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <SimpleSelect
          className="w-full sm:w-52"
          aria-label="Статус приглашения"
          value={status}
          onValueChange={(value) => {
            setStatus(value);
            setPage(1);
          }}
          options={[
            { value: ALL, label: 'Все приглашения' },
            ...INVITE_STATUSES.map((value) => ({ value, label: INVITE_STATUS_LABELS[value] })),
          ]}
        />
        <Button className="w-full sm:ml-auto sm:w-auto" onClick={() => setCreating(true)}>
          <MailPlus aria-hidden />
          Пригласить
        </Button>
      </div>

      <GlassPanel className="overflow-hidden">
        {invites.isError ? (
          <EmptyState
            icon={SearchX}
            title="Не удалось загрузить приглашения"
            description={getErrorMessage(invites.error)}
            action={
              <Button variant="secondary" onClick={() => void invites.refetch()}>
                Повторить
              </Button>
            }
          />
        ) : !invites.isPending && items.length === 0 ? (
          <EmptyState
            icon={MailPlus}
            title={status === ALL ? 'Приглашений пока нет' : 'Таких приглашений нет'}
            description="Создайте приглашение и отправьте ссылку новому сотруднику — она сработает один раз."
            action={
              <Button onClick={() => setCreating(true)}>
                <MailPlus aria-hidden />
                Пригласить
              </Button>
            }
          />
        ) : (
          <TableContainer>
            <Table>
              <thead>
                <tr>
                  <Th>Создано</Th>
                  <Th>Роль</Th>
                  <Th>Отдел</Th>
                  <Th>Статус</Th>
                  <Th>Кто создал</Th>
                  <Th>Кто зарегистрировался</Th>
                  <Th>
                    <span className="sr-only">Действия</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                {invites.isPending ? (
                  <TableSkeleton columns={7} />
                ) : (
                  items.map((invite) => (
                    <Tr key={invite.id}>
                      <Td className="whitespace-nowrap tabular-nums">
                        {formatDateTime(invite.createdAt)}
                      </Td>
                      <Td className="whitespace-nowrap">{ROLE_LABELS[invite.role]}</Td>
                      <Td className="whitespace-nowrap">{invite.departmentName ?? '—'}</Td>
                      <Td>
                        <Badge variant={STATUS_VARIANTS[invite.status]}>
                          {INVITE_STATUS_LABELS[invite.status]}
                        </Badge>
                      </Td>
                      <Td className="min-w-[180px]">
                        {invite.createdBy ? <UserCell user={invite.createdBy} size="sm" /> : '—'}
                      </Td>
                      <Td className="min-w-[180px]">
                        {invite.usedBy ? (
                          <UserCell
                            user={invite.usedBy}
                            size="sm"
                            secondary={invite.usedAt ? formatDateTime(invite.usedAt) : undefined}
                          />
                        ) : (
                          <span className="text-subtle-foreground">—</span>
                        )}
                      </Td>
                      <Td className="text-right">
                        {invite.status === 'active' && (
                          <Button variant="danger" size="sm" onClick={() => setRevoking(invite)}>
                            <Undo2 aria-hidden />
                            Отозвать
                          </Button>
                        )}
                      </Td>
                    </Tr>
                  ))
                )}
              </tbody>
            </Table>
          </TableContainer>
        )}
      </GlassPanel>

      {invites.data && (
        <Pagination
          page={invites.data.page}
          limit={invites.data.limit}
          total={invites.data.total}
          onPageChange={setPage}
        />
      )}

      {creating && <CreateInviteModal onClose={() => setCreating(false)} />}
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => {
          if (!open) setRevoking(null);
        }}
        title="Отозвать приглашение?"
        description={
          revoking
            ? `Ссылка для роли «${ROLE_LABELS[revoking.role]}» перестанет работать${
                revoking.createdBy ? ` (создал: ${fullName(revoking.createdBy)})` : ''
              }.`
            : undefined
        }
        confirmLabel="Отозвать"
        destructive
        loading={revoke.isPending}
        onConfirm={() => {
          if (revoking) revoke.mutate(revoking);
        }}
      />
    </>
  );
}

function CreateInviteModal({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const departments = useQuery({ queryKey: queryKeys.departments, queryFn: departmentsApi.list });
  const [role, setRole] = useState<Role>('employee');
  const [departmentId, setDepartmentId] = useState(NONE);
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const create = useMutation({
    mutationFn: () =>
      invitesApi.create({ role, departmentId: departmentId === NONE ? null : departmentId }),
    onSuccess: async (result) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.invites() });
      const url = `${window.location.origin}/invite/${result.token}`;
      setLink(url);
      setCopied(await copyText(url));
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось создать приглашение')),
  });

  const handleCopy = async () => {
    if (!link) return;
    const ok = await copyText(link);
    setCopied(ok);
    if (ok) toast.success('Ссылка скопирована');
    else toast.error('Не удалось скопировать — выделите ссылку и скопируйте вручную');
  };

  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={link ? 'Приглашение создано' : 'Новое приглашение'}
      description={
        link
          ? 'Отправьте ссылку сотруднику. Она сработает один раз.'
          : 'Сотрудник зарегистрируется сам по одноразовой ссылке'
      }
      footer={
        link ? (
          <Button onClick={onClose}>Готово</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose}>
              Отмена
            </Button>
            <Button loading={create.isPending} onClick={() => create.mutate()}>
              Создать ссылку
            </Button>
          </>
        )
      }
    >
      {link ? (
        <div className="flex flex-col gap-3">
          <Field label="Ссылка-приглашение" htmlFor="invite-link">
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                id="invite-link"
                readOnly
                value={link}
                className="font-mono text-[13px]"
                onFocus={(event) => event.target.select()}
              />
              <Button variant={copied ? 'secondary' : 'primary'} onClick={() => void handleCopy()}>
                {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
                {copied ? 'Скопировано' : 'Скопировать'}
              </Button>
            </div>
          </Field>
          <p className="rounded-md bg-warning/10 px-3 py-2.5 text-[13px] text-warning-text">
            Ссылка показывается только сейчас. Если её потерять — отзовите приглашение и создайте
            новое.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <Field label="Роль" htmlFor="invite-role">
            <SimpleSelect
              id="invite-role"
              value={role}
              onValueChange={(value) => {
                if (isRole(value)) setRole(value);
              }}
              options={ROLES.map((value) => ({ value, label: ROLE_LABELS[value] }))}
            />
          </Field>
          <Field
            label="Отдел"
            htmlFor="invite-department"
            hint="Необязательно — можно назначить позже"
          >
            <SimpleSelect
              id="invite-department"
              value={departmentId}
              onValueChange={setDepartmentId}
              options={[
                { value: NONE, label: 'Без отдела' },
                ...(departments.data ?? []).map((department) => ({
                  value: department.id,
                  label: department.name,
                })),
              ]}
            />
          </Field>
        </div>
      )}
    </Modal>
  );
}
