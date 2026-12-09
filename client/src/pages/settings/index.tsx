import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { NavLink, Navigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Building2,
  FolderOpen,
  MailPlus,
  MessagesSquare,
  Receipt,
  ScrollText,
  Settings,
  SlidersHorizontal,
  SquareCheckBig,
  UserCog,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import type { SettingsSection, SystemSettings } from '@crm/shared';
import { settingsApi, settingsKeys } from '@/api/system';
import { PageHeader } from '@/components/common/page-header';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Card, GlassPanel } from '@/components/ui/glass';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { getErrorMessage, isApiError } from '@/lib/errors';
import { cn } from '@/lib/utils';
import { DepartmentsTab } from '@/pages/users/departments-tab';
import { InvitesTab } from '@/pages/users/invites-tab';
import { UsersTab } from '@/pages/users/users-tab';
import { AuditSection } from './audit-section';
import { ChatsSection } from './chats-section';
import { FilesSection } from './files-section';
import { GeneralSection } from './general-section';
import { PaymentsSection } from './payments-section';
import { TasksSection } from './tasks-section';

const SECTIONS = [
  { key: 'general', label: 'Общие', icon: SlidersHorizontal },
  { key: 'users', label: 'Пользователи и приглашения', icon: UserCog },
  { key: 'departments', label: 'Отделы', icon: Building2 },
  { key: 'tasks', label: 'Задачи', icon: SquareCheckBig },
  { key: 'payments', label: 'Оплата счетов', icon: Receipt },
  { key: 'chats', label: 'Чаты', icon: MessagesSquare },
  { key: 'files', label: 'Файлы', icon: FolderOpen },
  { key: 'audit', label: 'Журнал', icon: ScrollText },
] as const satisfies readonly { key: string; label: string; icon: LucideIcon }[];

type SectionKey = (typeof SECTIONS)[number]['key'];

const isSection = (value: string | undefined): value is SectionKey =>
  SECTIONS.some((section) => section.key === value);

function UsersSection() {
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get('tab') === 'invites' ? 'invites' : 'users';
  return (
    <Tabs
      value={tab}
      onValueChange={(value) =>
        setSearchParams(value === 'users' ? {} : { tab: value }, { replace: true })
      }
    >
      <TabsList>
        <TabsTrigger value="users">
          <Users aria-hidden />
          Пользователи
        </TabsTrigger>
        <TabsTrigger value="invites">
          <MailPlus aria-hidden />
          Приглашения
        </TabsTrigger>
      </TabsList>
      <TabsContent value="users">
        <UsersTab />
      </TabsContent>
      <TabsContent value="invites">
        <InvitesTab />
      </TabsContent>
    </Tabs>
  );
}

interface SaveInput {
  section: SettingsSection;
  value: SystemSettings[SettingsSection];
}

/** Разделы, которые хранятся в настройках системы (остальные — справочники). */
function StoredSection({ section }: { section: SettingsSection }) {
  const queryClient = useQueryClient();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const query = useQuery({ queryKey: settingsKeys.full, queryFn: settingsApi.full });

  const save = useMutation({
    mutationFn: ({ section: target, value }: SaveInput) => settingsApi.update(target, value),
    onMutate: () => setErrors({}),
    onSuccess: (data) => {
      queryClient.setQueryData(settingsKeys.full, data);
      void queryClient.invalidateQueries({ queryKey: settingsKeys.client });
      void queryClient.invalidateQueries({ queryKey: settingsKeys.public });
      toast.success('Настройки сохранены');
    },
    onError: (error) => {
      if (isApiError(error) && error.fields) setErrors(error.fields);
      toast.error(getErrorMessage(error, 'Не удалось сохранить настройки'));
    },
  });

  if (query.isPending) {
    return (
      <Card aria-busy>
        <Skeleton className="mb-5 h-6 w-40" />
        <div className="flex flex-col gap-4">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-2/3" />
          <Skeleton className="h-24 w-full" />
        </div>
      </Card>
    );
  }
  if (query.isError) {
    return (
      <GlassPanel>
        <EmptyState
          icon={Settings}
          title="Не удалось загрузить настройки"
          description={getErrorMessage(query.error)}
          action={
            <Button variant="secondary" onClick={() => void query.refetch()}>
              Повторить
            </Button>
          }
        />
      </GlassPanel>
    );
  }

  const data = query.data;
  const common = { saving: save.isPending, errors };
  // key по сохранённому значению: после сохранения (или правки другим админом) форма берёт свежие данные.
  switch (section) {
    case 'general':
      return (
        <GeneralSection
          key={JSON.stringify(data.general)}
          initial={data.general}
          onSave={(value) => save.mutate({ section, value })}
          {...common}
        />
      );
    case 'tasks':
      return (
        <TasksSection
          key={JSON.stringify(data.tasks)}
          initial={data.tasks}
          onSave={(value) => save.mutate({ section, value })}
          {...common}
        />
      );
    case 'payments':
      return (
        <PaymentsSection
          key={JSON.stringify(data.payments)}
          initial={data.payments}
          onSave={(value) => save.mutate({ section, value })}
          {...common}
        />
      );
    case 'files':
      return (
        <FilesSection
          key={JSON.stringify(data.files)}
          initial={data.files}
          onSave={(value) => save.mutate({ section, value })}
          {...common}
        />
      );
    case 'audit':
      return (
        <AuditSection
          key={JSON.stringify(data.audit)}
          initial={data.audit}
          onSave={(value) => save.mutate({ section, value })}
          {...common}
        />
      );
  }
}

export default function SettingsPage() {
  const { section } = useParams();
  const navRef = useRef<HTMLElement>(null);

  // На телефоне разделы — горизонтальная лента: активный раздел должен быть виден.
  useEffect(() => {
    navRef.current
      ?.querySelector('[aria-current="page"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [section]);

  if (section === undefined) return <Navigate to="/settings/general" replace />;
  if (!isSection(section)) return <Navigate to="/settings/general" replace />;

  return (
    <>
      <PageHeader title="Настройки" description="Параметры системы, пользователи и отделы" />
      <div className="grid items-start gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
        <nav
          ref={navRef}
          aria-label="Разделы настроек"
          className="glass scrollbar-thin flex gap-1 overflow-x-auto rounded-2xl p-1.5 lg:sticky lg:top-[84px] lg:flex-col lg:overflow-visible lg:p-2"
        >
          {SECTIONS.map((item) => (
            <NavLink
              key={item.key}
              to={`/settings/${item.key}`}
              className={({ isActive }) =>
                cn(
                  'flex h-10 shrink-0 items-center gap-2.5 whitespace-nowrap rounded-md px-3 text-sm font-medium transition-colors lg:whitespace-normal',
                  isActive
                    ? 'bg-accent/15 text-accent-text'
                    : 'text-muted-foreground hover:bg-fill/15 hover:text-foreground',
                )
              }
            >
              <item.icon className="size-[18px] shrink-0" aria-hidden />
              <span className="lg:truncate">{item.label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="min-w-0">
          {section === 'users' ? (
            <UsersSection />
          ) : section === 'departments' ? (
            <DepartmentsTab />
          ) : section === 'chats' ? (
            <ChatsSection />
          ) : (
            <StoredSection key={section} section={section} />
          )}
        </div>
      </div>
    </>
  );
}
