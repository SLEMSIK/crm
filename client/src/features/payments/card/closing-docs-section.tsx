import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Download, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  CLOSING_DOC_TYPES,
  CLOSING_DOC_TYPE_LABELS,
  fullName,
  type ClosingDocType,
  type FileDto,
  type PaymentDetail,
  type PaymentDocDto,
} from '@crm/shared';
import { filesApi } from '@/api';
import { paymentKeys, paymentsApi } from '@/api/payments';
import { Badge } from '@/components/ui/badge';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { SimpleSelect } from '@/components/ui/select';
import { getErrorMessage } from '@/lib/errors';
import { fileUrl, formatFileSize } from '@/lib/utils';
import { fileIcon, isPreviewable } from '../file-utils';
import { FileDrop, FilePreviewModal } from '../files';

const DOC_TYPE_OPTIONS = CLOSING_DOC_TYPES.map((type) => ({
  value: type,
  label: CLOSING_DOC_TYPE_LABELS[type],
}));

/** Закрывающие документы заявки: список, тип каждого, добавление и удаление. */
export function ClosingDocsSection({ payment }: { payment: PaymentDetail }) {
  const queryClient = useQueryClient();
  const [docType, setDocType] = useState<ClosingDocType>('act');
  const [preview, setPreview] = useState<FileDto | null>(null);
  const [removing, setRemoving] = useState<PaymentDocDto | null>(null);
  const canAdd = payment.permissions.canAddDocs;

  const apply = (updated: PaymentDetail) => {
    queryClient.setQueryData(paymentKeys.detail(payment.id), updated);
    void queryClient.invalidateQueries({ queryKey: paymentKeys.all });
  };

  const add = useMutation({
    mutationFn: (input: { file: FileDto; docType: ClosingDocType }) =>
      paymentsApi.addClosingDoc(payment.id, input.file.id, input.docType),
    onSuccess: apply,
    onError: (error, input) => {
      toast.error(getErrorMessage(error, 'Не удалось добавить документ'));
      filesApi.remove(input.file.id).catch(() => undefined);
    },
  });

  const changeType = useMutation({
    mutationFn: (input: { fileId: string; docType: ClosingDocType }) =>
      paymentsApi.updateClosingDoc(payment.id, input.fileId, input.docType),
    onSuccess: apply,
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось изменить тип документа')),
  });

  const remove = useMutation({
    mutationFn: (fileId: string) => paymentsApi.removeClosingDoc(payment.id, fileId),
    onSuccess: (updated) => {
      setRemoving(null);
      apply(updated);
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось удалить документ')),
  });

  return (
    <section aria-label="Закрывающие документы" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">
          Закрывающие документы
          {payment.closingDocs.length > 0 && (
            <span className="ml-1.5 font-normal tabular-nums text-muted-foreground">
              {payment.closingDocs.length}
            </span>
          )}
        </h3>
        {canAdd && (
          <SimpleSelect
            className="h-8 w-44 text-[13px]"
            aria-label="Тип добавляемых документов"
            value={docType}
            onValueChange={(value) => setDocType(value as ClosingDocType)}
            options={DOC_TYPE_OPTIONS}
          />
        )}
      </div>

      {payment.closingDocs.length === 0 && !canAdd && (
        <p className="text-sm text-subtle-foreground">Документов пока нет</p>
      )}

      {payment.closingDocs.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {payment.closingDocs.map((doc) => {
            const Icon = fileIcon(doc.file.originalName);
            return (
              <li
                key={doc.file.id}
                className="flex flex-wrap items-center gap-2.5 rounded-lg border bg-surface/50 px-3 py-2"
              >
                <Icon className="size-5 shrink-0 text-accent-text" aria-hidden />
                <div className="min-w-0 flex-1 basis-40">
                  {isPreviewable(doc.file) ? (
                    <button
                      type="button"
                      className="block max-w-full truncate text-left text-sm font-medium hover:text-accent-text"
                      title="Открыть предпросмотр"
                      onClick={() => setPreview(doc.file)}
                    >
                      {doc.file.originalName}
                    </button>
                  ) : (
                    <p className="truncate text-sm font-medium">{doc.file.originalName}</p>
                  )}
                  <p className="truncate text-xs text-subtle-foreground">
                    {formatFileSize(doc.file.size)}
                    {doc.addedBy && ` · ${fullName(doc.addedBy)}`}
                  </p>
                </div>
                {doc.canRemove ? (
                  <SimpleSelect
                    className="h-8 w-36 text-[13px]"
                    aria-label={`Тип документа: ${doc.file.originalName}`}
                    value={doc.docType}
                    disabled={changeType.isPending}
                    onValueChange={(value) =>
                      changeType.mutate({
                        fileId: doc.file.id,
                        docType: value as ClosingDocType,
                      })
                    }
                    options={DOC_TYPE_OPTIONS}
                  />
                ) : (
                  <Badge>{CLOSING_DOC_TYPE_LABELS[doc.docType]}</Badge>
                )}
                <a
                  href={fileUrl(doc.file.id, 'download')}
                  download={doc.file.originalName}
                  className="flex size-8 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition hover:bg-fill/15 hover:text-foreground"
                  aria-label={`Скачать ${doc.file.originalName}`}
                >
                  <Download className="size-4" aria-hidden />
                </a>
                {doc.canRemove && (
                  <button
                    type="button"
                    className="flex size-8 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition hover:bg-danger/15 hover:text-danger-text"
                    aria-label={`Удалить ${doc.file.originalName}`}
                    onClick={() => setRemoving(doc)}
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {canAdd && (
        <FileDrop
          multiple
          compact
          what="акты, счета-фактуры, УПД"
          onUploaded={(file) => add.mutate({ file, docType })}
        />
      )}

      <FilePreviewModal file={preview} onClose={() => setPreview(null)} />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
        title="Удалить документ?"
        description={
          removing ? `«${removing.file.originalName}» будет удалён из заявки.` : undefined
        }
        confirmLabel="Удалить"
        destructive
        loading={remove.isPending}
        onConfirm={() => {
          if (removing) remove.mutate(removing.file.id);
        }}
      />
    </section>
  );
}
