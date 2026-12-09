import { Field } from '@/components/ui/label';
import { SimpleSelect } from '@/components/ui/select';
import { useProjects } from './api';

const NONE = 'none';

interface ProjectFieldProps {
  value: string | null;
  onChange: (projectId: string | null) => void;
  /** Проект, уже выбранный у задачи или встречи: показывается, даже если он в архиве. */
  current?: { id: string; name: string } | null;
  error?: string;
}

/**
 * Поле «Проект» в формах задачи и встречи: активные проекты пользователя.
 * Если проектов нет и ничего не выбрано — поле не показывается.
 */
export function ProjectField({ value, onChange, current, error }: ProjectFieldProps) {
  const { data } = useProjects();
  const active = (data ?? []).filter((project) => project.status === 'active');
  const options = [
    { value: NONE, label: 'Без проекта' },
    ...active.map((project) => ({ value: project.id, label: project.name })),
  ];
  // Выбранный проект может быть архивным или ещё не загруженным — подпись берём из данных формы.
  if (value && !active.some((project) => project.id === value)) {
    const known = (data ?? []).find((project) => project.id === value);
    options.push({
      value,
      label: known?.name ?? (current?.id === value ? current.name : 'Проект'),
    });
  }
  if (active.length === 0 && !value && !current) return null;

  return (
    <Field label="Проект" error={error}>
      <SimpleSelect
        aria-label="Проект"
        value={value ?? NONE}
        onValueChange={(next) => onChange(next === NONE ? null : next)}
        options={options}
      />
    </Field>
  );
}
