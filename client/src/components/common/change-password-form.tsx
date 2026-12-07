import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { z } from 'zod';
import { passwordSchema, type UserDto } from '@crm/shared';
import { authApi } from '@/api';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/label';
import { useSetCurrentUser } from '@/hooks/useAuth';
import { applyFieldErrors, getErrorMessage } from '@/lib/errors';
import { PasswordInput, PasswordStrength } from './password-input';

const formSchema = z
  .object({
    currentPassword: z.string().min(1, 'Введите текущий пароль'),
    newPassword: passwordSchema,
    newPasswordRepeat: z.string().min(1, 'Повторите пароль'),
  })
  .refine((values) => values.newPassword === values.newPasswordRepeat, {
    path: ['newPasswordRepeat'],
    message: 'Пароли не совпадают',
  })
  .refine((values) => values.newPassword !== values.currentPassword, {
    path: ['newPassword'],
    message: 'Новый пароль должен отличаться от текущего',
  });

type PasswordForm = z.infer<typeof formSchema>;

interface ChangePasswordFormProps {
  currentLabel?: string;
  submitLabel?: string;
  size?: 'md' | 'lg';
  onChanged?: (user: UserDto) => void;
}

/** Смена пароля: текущий + новый с повтором. Используется в профиле и при обязательной смене. */
export function ChangePasswordForm({
  currentLabel = 'Текущий пароль',
  submitLabel = 'Сменить пароль',
  size = 'md',
  onChanged,
}: ChangePasswordFormProps) {
  const setCurrentUser = useSetCurrentUser();
  const {
    register,
    handleSubmit,
    setError,
    reset,
    watch,
    formState: { errors },
  } = useForm<PasswordForm>({
    resolver: zodResolver(formSchema),
    defaultValues: { currentPassword: '', newPassword: '', newPasswordRepeat: '' },
  });
  const newPassword = watch('newPassword');

  const mutation = useMutation({
    mutationFn: (values: PasswordForm) =>
      authApi.changePassword({
        currentPassword: values.currentPassword,
        newPassword: values.newPassword,
      }),
    onSuccess: (user) => {
      setCurrentUser(user);
      reset();
      onChanged?.(user);
    },
    onError: (error) => {
      if (!applyFieldErrors(error, setError, ['currentPassword', 'newPassword'])) {
        setError('root', { message: getErrorMessage(error, 'Не удалось сменить пароль') });
      }
    },
  });

  return (
    <form
      className="flex flex-col gap-4"
      noValidate
      onSubmit={handleSubmit((values) => mutation.mutate(values))}
    >
      <Field label={currentLabel} htmlFor="pwd-current" error={errors.currentPassword?.message}>
        <PasswordInput
          id="pwd-current"
          autoComplete="current-password"
          aria-invalid={Boolean(errors.currentPassword)}
          {...register('currentPassword')}
        />
      </Field>
      <Field
        label="Новый пароль"
        htmlFor="pwd-new"
        error={errors.newPassword?.message}
        hint="Минимум 8 символов"
      >
        <PasswordInput
          id="pwd-new"
          autoComplete="new-password"
          aria-invalid={Boolean(errors.newPassword)}
          {...register('newPassword')}
        />
        <PasswordStrength password={newPassword} />
      </Field>
      <Field
        label="Повтор нового пароля"
        htmlFor="pwd-repeat"
        error={errors.newPasswordRepeat?.message}
      >
        <PasswordInput
          id="pwd-repeat"
          autoComplete="new-password"
          aria-invalid={Boolean(errors.newPasswordRepeat)}
          {...register('newPasswordRepeat')}
        />
      </Field>
      {errors.root?.message && (
        <p role="alert" className="rounded-md bg-danger/10 px-3 py-2.5 text-sm text-danger-text">
          {errors.root.message}
        </p>
      )}
      <Button
        type="submit"
        size={size}
        loading={mutation.isPending}
        className={size === 'md' ? 'self-start' : undefined}
      >
        {submitLabel}
      </Button>
    </form>
  );
}
