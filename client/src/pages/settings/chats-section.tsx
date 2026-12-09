import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MessagesSquare, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { CHAT_TYPE_LABELS, type AdminChatItem } from '@crm/shared';
import { UserCell } from '@/components/common/user-cell';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Card, CardDescription, CardHeader, CardTitle, GlassPanel } from '@/components/ui/glass';
import { Pagination } from '@/components/ui/pagination';
import { Table, TableContainer, TableSkeleton, Td, Th, Tr } from '@/components/ui/table';
import { messengerApi, messengerKeys } from '@/features/messenger/api';
import { formatDate } from '@/lib/dates';
import { getErrorMessage } from '@/lib/errors';

const PAGE_SIZE = 20;

/** Групповые чаты и каналы системы: без переписки, только удаление. */
export function ChatsSection() {
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [target, setTarget] = useState<AdminChatItem | null>(null);

  const query = useQuery({
    queryKey: messengerKeys.adminChats(page),
    queryFn: () => messengerApi.adminChats(page, PAGE_SIZE),
    placeholderData: keepPreviousData,
  });

  const remove = useMutation({
    mutationFn: (id: string) => messengerApi.adminDeleteChat(id),
    onSuccess: () => {
      toast.success('Чат удалён');
      setTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['messenger', 'admin-chats'] });
      void queryClient.invalidateQueries({ queryKey: messengerKeys.chats });
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось удалить чат')),
  });

  const items = query.data?.items ?? [];

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader className="mb-0">
          <CardTitle>Чаты</CardTitle>
          <CardDescription>
            Переписка администратору недоступна — можно только удалить чат или канал. Личные чаты в
            список не входят.
          </CardDescription>
        </CardHeader>
      </Card>

      {query.isError ? (
        <GlassPanel>
          <EmptyState
            icon={MessagesSquare}
            title="Не удалось загрузить список чатов"
            description={getErrorMessage(query.error)}
            action={
              <Button variant="secondary" onClick={() => void query.refetch()}>
                Повторить
              </Button>
            }
          />
        </GlassPanel>
      ) : !query.isPending && items.length === 0 ? (
        <GlassPanel>
          <EmptyState
            icon={MessagesSquare}
            title="Чатов пока нет"
            description="Здесь появятся групповые чаты и каналы, созданные сотрудниками."
          />
        </GlassPanel>
      ) : (
        <GlassPanel className="overflow-hidden">
          <TableContainer>
            <Table>
              <thead>
                <tr>
                  <Th>Название</Th>
                  <Th>Тип</Th>
                  <Th>Владелец</Th>
                  <Th>Участников</Th>
                  <Th>Создан</Th>
                  <Th>
                    <span className="sr-only">Действия</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                {query.isPending ? (
                  <TableSkeleton columns={6} />
                ) : (
                  items.map((chat) => (
                    <Tr key={chat.id}>
                      <Td className="min-w-[200px] max-w-[320px]">
                        <span className="block truncate font-medium">{chat.title}</span>
                      </Td>
                      <Td>
                        <Badge>{CHAT_TYPE_LABELS[chat.type]}</Badge>
                      </Td>
                      <Td className="min-w-[200px]">
                        {chat.owner ? <UserCell user={chat.owner} size="sm" /> : '—'}
                      </Td>
                      <Td className="tabular-nums">{chat.membersCount}</Td>
                      <Td className="whitespace-nowrap tabular-nums">
                        {formatDate(chat.createdAt)}
                      </Td>
                      <Td className="text-right">
                        <Button variant="danger" size="sm" onClick={() => setTarget(chat)}>
                          <Trash2 aria-hidden />
                          Удалить
                        </Button>
                      </Td>
                    </Tr>
                  ))
                )}
              </tbody>
            </Table>
          </TableContainer>
        </GlassPanel>
      )}

      {query.data && (
        <Pagination
          page={query.data.page}
          limit={query.data.limit}
          total={query.data.total}
          onPageChange={setPage}
        />
      )}

      <ConfirmDialog
        open={target !== null}
        onOpenChange={(open) => {
          if (!open) setTarget(null);
        }}
        title={`Удалить «${target?.title ?? ''}»?`}
        description="Чат, все сообщения и файлы в нём будут удалены у всех участников. Восстановить их нельзя."
        confirmLabel="Удалить"
        destructive
        loading={remove.isPending}
        onConfirm={() => {
          if (target) remove.mutate(target.id);
        }}
      />
    </div>
  );
}
