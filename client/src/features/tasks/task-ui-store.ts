import { create } from 'zustand';
import type { TaskListItem, TaskTransition } from '@crm/shared';

export interface TaskFormDefaults {
  deadline?: string | null;
  parentId?: string;
  title?: string;
  /** Задача-образец: форма создания откроется с её полями. */
  templateId?: string;
  /** Проект, в который ставится задача. */
  projectId?: string;
}

export type TaskFormState =
  | { mode: 'create'; defaults: TaskFormDefaults; key: number }
  | { mode: 'edit'; taskId: string; key: number };

export interface StatusCommentRequest {
  task: Pick<TaskListItem, 'id' | 'title'>;
  transition: TaskTransition;
  /** Комментарий или null, если пользователь отменил. */
  resolve: (comment: string | null) => void;
}

interface TaskUiState {
  form: TaskFormState | null;
  statusRequest: StatusCommentRequest | null;
  openCreate: (defaults?: TaskFormDefaults) => void;
  openEdit: (taskId: string) => void;
  closeForm: () => void;
  askStatusComment: (request: StatusCommentRequest) => void;
  closeStatusComment: () => void;
}

let formKey = 0;

/** Глобальное состояние формы задачи: открыть создание можно с любой страницы. */
export const useTaskUi = create<TaskUiState>((set) => ({
  form: null,
  statusRequest: null,
  openCreate: (defaults = {}) => set({ form: { mode: 'create', defaults, key: (formKey += 1) } }),
  openEdit: (taskId) => set({ form: { mode: 'edit', taskId, key: (formKey += 1) } }),
  closeForm: () => set({ form: null }),
  askStatusComment: (request) => set({ statusRequest: request }),
  closeStatusComment: () => set({ statusRequest: null }),
}));
