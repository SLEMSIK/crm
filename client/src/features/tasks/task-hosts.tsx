import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/label';
import { inputClasses } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { cn } from '@/lib/utils';
import { TaskFormModal } from './task-form-modal';
import { useTaskUi, type StatusCommentRequest } from './task-ui-store';

function StatusCommentDialog({ request }: { request: StatusCommentRequest }) {
  const uid = useId();
  const [comment, setComment] = useState('');
  const [touched, setTouched] = useState(false);
  const text = comment.trim();

  const confirm = () => {
    setTouched(true);
    if (text) request.resolve(text);
  };

  return (
    <Modal
      open
      onOpenChange={(open) => {
        if (!open) request.resolve(null);
      }}
      title={request.transition.label}
      description={request.task.title}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={() => request.resolve(null)}>
            Отмена
          </Button>
          <Button onClick={confirm}>{request.transition.label}</Button>
        </>
      }
    >
      <Field
        label="Комментарий"
        htmlFor={`${uid}-comment`}
        error={touched && !text ? 'Напишите, что нужно доработать' : undefined}
        hint="Исполнители увидят его в задаче"
      >
        <textarea
          id={`${uid}-comment`}
          autoFocus
          rows={4}
          maxLength={2000}
          value={comment}
          aria-invalid={touched && !text}
          onChange={(event) => setComment(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              confirm();
            }
          }}
          className={cn(inputClasses, 'h-auto resize-y py-2')}
        />
      </Field>
    </Modal>
  );
}

/** Глобальные окна задач: форма создания/редактирования и диалог комментария к смене статуса. */
export function TaskHosts() {
  const form = useTaskUi((state) => state.form);
  const closeForm = useTaskUi((state) => state.closeForm);
  const statusRequest = useTaskUi((state) => state.statusRequest);

  return (
    <>
      {form && <TaskFormModal key={form.key} state={form} onClose={closeForm} />}
      {statusRequest && <StatusCommentDialog request={statusRequest} />}
    </>
  );
}
