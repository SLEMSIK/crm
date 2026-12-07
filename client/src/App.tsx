import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from 'react-router-dom';
import { Toaster } from 'sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useApplyTheme } from '@/hooks/useTheme';
import { queryClient } from '@/lib/queryClient';
import { useUiStore } from '@/stores/ui';
import { router } from './router';

function ThemedShell() {
  useApplyTheme();
  const theme = useUiStore((state) => state.theme);
  return (
    <TooltipProvider delayDuration={300}>
      <RouterProvider router={router} />
      <Toaster
        theme={theme}
        position="top-right"
        closeButton
        toastOptions={{
          classNames: {
            toast: 'glass-strong !rounded-xl !border-border/10 !text-foreground !font-sans',
            description: '!text-muted-foreground',
            actionButton: '!bg-primary !text-primary-foreground',
          },
        }}
      />
    </TooltipProvider>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemedShell />
    </QueryClientProvider>
  );
}
