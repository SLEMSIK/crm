import type { AnalyticsParams, AnalyticsReport, DashboardDto } from '@crm/shared';
import { fileNameFrom } from '@/lib/download';
import { get, http } from '@/lib/http';

function clean(params: object): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === 'string' && value !== '') result[key] = value;
  }
  return result;
}

export const dashboardApi = {
  get: () => get<DashboardDto>('/dashboard'),
};

export const analyticsApi = {
  report: (params: AnalyticsParams) =>
    get<AnalyticsReport>('/analytics', { params: clean(params) }),
  /** Выгрузка текущего отчёта в Excel (по листу на блок). */
  exportXlsx: async (params: AnalyticsParams): Promise<{ blob: Blob; fileName: string }> => {
    const response = await http.get<Blob>('/analytics/export', {
      params: clean(params),
      responseType: 'blob',
    });
    return {
      blob: response.data,
      fileName: fileNameFrom(response.headers['content-disposition'], 'Аналитика.xlsx'),
    };
  },
};

export const dashboardKeys = {
  all: ['dashboard'] as const,
};

export const analyticsKeys = {
  all: ['analytics'] as const,
  report: (params: unknown) => ['analytics', 'report', params] as const,
};
