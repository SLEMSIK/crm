import { useQuery } from '@tanstack/react-query';
import type {
  CreateProjectInput,
  EventOccurrenceDto,
  Paginated,
  ProjectBrief,
  ProjectDetail,
  ProjectTaskFileDto,
  UpdateProjectInput,
} from '@crm/shared';
import { get, patch, post } from '@/lib/http';

const base = '/projects';

export const projectsApi = {
  /** Проекты текущего пользователя: сначала активные. */
  list: () => get<ProjectBrief[]>(base),
  get: (id: string) => get<ProjectDetail>(`${base}/${id}`),
  /** Проект по чату — так его открывает мессенджер. */
  byChat: (chatId: string) => get<ProjectDetail>(`${base}/by-chat/${chatId}`),
  create: (input: CreateProjectInput) => post<ProjectDetail>(base, input),
  update: (id: string, input: UpdateProjectInput) => patch<ProjectDetail>(`${base}/${id}`, input),
  setArchived: (id: string, archived: boolean) =>
    post<ProjectDetail>(`${base}/${id}/archive`, { archived }),
  /** Встречи проекта в периоде (не больше 100 дней). */
  events: (id: string, from: string, to: string) =>
    get<EventOccurrenceDto[]>(`${base}/${id}/events`, { params: { from, to } }),
  /** Файлы, приложенные к задачам проекта. */
  taskFiles: (id: string, page: number, limit = 30) =>
    get<Paginated<ProjectTaskFileDto>>(`${base}/${id}/task-files`, { params: { page, limit } }),
};

export const projectKeys = {
  all: ['projects'] as const,
  list: ['projects', 'list'] as const,
  detail: (id: string) => ['projects', 'detail', id] as const,
  byChat: (chatId: string) => ['projects', 'by-chat', chatId] as const,
  events: (id: string, from: string, to: string) => ['projects', 'events', id, from, to] as const,
  taskFiles: (id: string, page: number) => ['projects', 'task-files', id, page] as const,
};

/** Проекты пользователя — для выбора в формах задачи и встречи и для фильтра задач. */
export function useProjects() {
  return useQuery({ queryKey: projectKeys.list, queryFn: projectsApi.list, staleTime: 60_000 });
}

/** Проект, которому принадлежит чат типа project. */
export function useProjectByChat(chatId: string | null) {
  return useQuery({
    queryKey: projectKeys.byChat(chatId ?? ''),
    queryFn: () => projectsApi.byChat(chatId ?? ''),
    enabled: chatId !== null,
    retry: false,
  });
}
