import { EVENT_SCOPES, EVENT_SCOPE_LABELS, type EventScope } from '@crm/shared';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';

interface ScopeDialogProps {
  open: boolean;
  title: string;
  description?: string;
  destructive?: boolean;
  loading?: boolean;
  onSelect: (scope: EventScope) => void;
  onCancel: () => void;
}

const HINTS: Record<EventScope, string> = {
  single: 'Остальные повторы не изменятся',
  following: 'Изменится это событие и все повторы после него',
};

/** Вопрос для регулярного события: менять только это вхождение или это и следующие. */
export function ScopeDialog({
  open,
  title,
  description,
  destructive,
  loading,
  onSelect,
  onCancel,
}: ScopeDialogProps) {
  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
      title={title}
      description={description ?? 'Это регулярное событие'}
      size="sm"
      footer={
        <Button variant="secondary" onClick={onCancel} disabled={loading}>
          Отмена
        </Button>
      }
    >
      <div className="flex flex-col gap-2">
        {EVENT_SCOPES.map((scope) => (
          <button
            key={scope}
            type="button"
            disabled={loading}
            onClick={() => onSelect(scope)}
            className={
              destructive
                ? 'rounded-lg bg-danger/10 px-4 py-3 text-left transition hover:bg-danger/20 disabled:opacity-50'
                : 'rounded-lg bg-fill/10 px-4 py-3 text-left transition hover:bg-fill/20 disabled:opacity-50'
            }
          >
            <span
              className={
                destructive
                  ? 'block text-sm font-semibold text-danger-text'
                  : 'block text-sm font-semibold'
              }
            >
              {EVENT_SCOPE_LABELS[scope]}
            </span>
            <span className="block text-[13px] text-muted-foreground">{HINTS[scope]}</span>
          </button>
        ))}
      </div>
    </Modal>
  );
}
