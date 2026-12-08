import type {
  AuthResponse,
  ChangePasswordInput,
  CreateInviteInput,
  CreateInviteResponse,
  DepartmentDto,
  DepartmentInput,
  EmployeeDto,
  FileDto,
  InviteCheckResponse,
  InviteDto,
  InviteStatus,
  LoginInput,
  Paginated,
  RegisterByInviteInput,
  Role,
  UpdateProfileInput,
  UpdateUserInput,
  UserDto,
  UserStatus,
} from '@crm/shared';
import { del, get, http, patch, post, put } from '@/lib/http';
import { isApiError } from '@/lib/errors';

interface PageParams {
  page?: number;
  limit?: number;
  search?: string;
}

/** Убирает пустые значения, чтобы не слать `?search=` и `?role=undefined`. */
function clean(params: object): Record<string, string | number> {
  const result: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === 'number') result[key] = value;
    else if (typeof value === 'string' && value !== '') result[key] = value;
  }
  return result;
}

export const authApi = {
  /** Текущий пользователь или null, если сессии нет. */
  me: async (): Promise<UserDto | null> => {
    try {
      const data = await get<AuthResponse>('/auth/me');
      return data.user;
    } catch (error) {
      if (isApiError(error) && error.status === 401) return null;
      throw error;
    }
  },
  login: (input: LoginInput) => post<AuthResponse>('/auth/login', input).then((r) => r.user),
  logout: () => post<void>('/auth/logout'),
  changePassword: (input: ChangePasswordInput) =>
    post<AuthResponse>('/auth/change-password', input).then((r) => r.user),
};

export interface InviteListParams extends PageParams {
  status?: InviteStatus;
}

export const invitesApi = {
  check: (token: string) => get<InviteCheckResponse>(`/invites/check/${encodeURIComponent(token)}`),
  register: (input: RegisterByInviteInput) =>
    post<AuthResponse>('/invites/register', input).then((r) => r.user),
  list: (params: InviteListParams) =>
    get<Paginated<InviteDto>>('/invites', { params: clean(params) }),
  create: (input: CreateInviteInput) => post<CreateInviteResponse>('/invites', input),
  revoke: (id: string) => post<InviteDto>(`/invites/${id}/revoke`),
};

export interface UserListParams extends PageParams {
  role?: Role;
  departmentId?: string;
  status?: UserStatus;
}

export const usersApi = {
  list: (params: UserListParams) => get<Paginated<UserDto>>('/users', { params: clean(params) }),
  update: (id: string, input: UpdateUserInput) => patch<UserDto>(`/users/${id}`, input),
  block: (id: string) => post<UserDto>(`/users/${id}/block`),
  unblock: (id: string) => post<UserDto>(`/users/${id}/unblock`),
  /** Удаление без возможности восстановления; email освобождается. */
  remove: (id: string) => del(`/users/${id}`),
  resetPassword: (id: string, password: string) =>
    post<void>(`/users/${id}/reset-password`, { password }),
};

export const departmentsApi = {
  list: () => get<DepartmentDto[]>('/departments'),
  create: (input: DepartmentInput) => post<DepartmentDto>('/departments', input),
  update: (id: string, input: DepartmentInput) => patch<DepartmentDto>(`/departments/${id}`, input),
  remove: (id: string) => del(`/departments/${id}`),
};

export const profileApi = {
  update: (input: UpdateProfileInput) => patch<UserDto>('/profile', input),
  setAvatar: (fileId: string) => put<UserDto>('/profile/avatar', { fileId }),
  removeAvatar: (): Promise<UserDto> => http.delete<UserDto>('/profile/avatar').then((r) => r.data),
};

export interface EmployeeListParams extends PageParams {
  departmentId?: string;
  role?: Role;
  ids?: string;
}

export const employeesApi = {
  list: (params: EmployeeListParams) =>
    get<Paginated<EmployeeDto>>('/employees', { params: clean(params) }),
  get: (id: string) => get<EmployeeDto>(`/employees/${id}`),
};

export const filesApi = {
  upload: (file: File, onProgress?: (percent: number) => void, signal?: AbortSignal) => {
    const form = new FormData();
    form.append('file', file);
    return post<FileDto>('/files', form, {
      signal,
      onUploadProgress: (event) => {
        if (onProgress && event.total) onProgress(Math.round((event.loaded / event.total) * 100));
      },
    });
  },
  remove: (id: string) => del(`/files/${id}`),
};
