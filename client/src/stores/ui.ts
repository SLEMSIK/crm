import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Theme } from '@crm/shared';

export type EmployeesView = 'cards' | 'table';

interface UiState {
  theme: Theme;
  sidebarCollapsed: boolean;
  employeesView: EmployeesView;
  setTheme: (theme: Theme) => void;
  toggleSidebar: () => void;
  setEmployeesView: (view: EmployeesView) => void;
}

export const useUiStore = create<UiState>()(
  persist(
    (set) => ({
      theme: 'system',
      sidebarCollapsed: false,
      employeesView: 'cards',
      setTheme: (theme) => set({ theme }),
      toggleSidebar: () => set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
      setEmployeesView: (employeesView) => set({ employeesView }),
    }),
    { name: 'crm-ui' },
  ),
);
