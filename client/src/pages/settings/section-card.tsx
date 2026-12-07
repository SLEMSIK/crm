import type { FormEvent, ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/glass';

export interface SectionFormProps<T> {
  /** Сохранённое значение раздела. */
  initial: T;
  saving: boolean;
  /** Ошибки полей от сервера: путь → сообщение. */
  errors: Record<string, string>;
  onSave: (value: T) => void;
}

interface SectionCardProps {
  title: string;
  description?: string;
  dirty: boolean;
  saving: boolean;
  /** Форма заполнена некорректно — сохранить нельзя. */
  invalid?: boolean;
  onSubmit: () => void;
  onReset: () => void;
  children: ReactNode;
}

/** Карточка раздела настроек со своей кнопкой «Сохранить». */
export function SectionCard({
  title,
  description,
  dirty,
  saving,
  invalid,
  onSubmit,
  onReset,
  children,
}: SectionCardProps) {
  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit();
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <form noValidate onSubmit={handleSubmit} className="flex flex-col gap-5">
        {children}
        <div className="flex flex-wrap gap-2 border-t pt-4">
          <Button type="submit" loading={saving} disabled={!dirty || invalid}>
            Сохранить
          </Button>
          {dirty && (
            <Button variant="ghost" onClick={onReset} disabled={saving}>
              Отменить
            </Button>
          )}
        </div>
      </form>
    </Card>
  );
}

/** Подпись группы полей внутри раздела. */
export function GroupTitle({ children, hint }: { children: ReactNode; hint?: string }) {
  return (
    <div>
      <h3 className="text-sm font-semibold">{children}</h3>
      {hint && <p className="mt-0.5 text-[13px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p role="alert" className="text-[13px] text-danger-text">
      {message}
    </p>
  );
}
