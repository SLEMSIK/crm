import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import type { z } from 'zod';
import { loginSchema, type LoginInput } from '@crm/shared';
import { authApi } from '@/api';
import { PasswordInput } from '@/components/common/password-input';
import { AuthShell } from '@/components/layout/auth-shell';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { useSetCurrentUser } from '@/hooks/useAuth';
import { applyFieldErrors, getErrorMessage } from '@/lib/errors';

type LoginForm = z.input<typeof loginSchema>;

export default function LoginPage() {
  const setCurrentUser = useSetCurrentUser();
  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<LoginForm, unknown, LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '', remember: true },
  });

  const login = useMutation({
    mutationFn: authApi.login,
    // Гард GuestOnly сам уведёт в систему, как только появится пользователь
    onSuccess: (user) => setCurrentUser(user),
    onError: (error) => {
      if (!applyFieldErrors(error, setError, ['email', 'password'])) {
        setError('root', { message: getErrorMessage(error, 'Не удалось войти') });
      }
    },
  });

  return (
    <AuthShell
      title="Вход в систему"
      description="Введите рабочий email и пароль"
      footer="Нет учётной записи? Попросите администратора прислать приглашение."
    >
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={handleSubmit((values) => login.mutate(values))}
      >
        <Field label="Email" htmlFor="login-email" error={errors.email?.message}>
          <Input
            id="login-email"
            type="email"
            autoComplete="username"
            autoFocus
            placeholder="name@company.ru"
            aria-invalid={Boolean(errors.email)}
            {...register('email')}
          />
        </Field>
        <Field label="Пароль" htmlFor="login-password" error={errors.password?.message}>
          <PasswordInput
            id="login-password"
            autoComplete="current-password"
            aria-invalid={Boolean(errors.password)}
            {...register('password')}
          />
        </Field>
        <label className="flex cursor-pointer items-center gap-2.5 text-sm">
          <Controller
            control={control}
            name="remember"
            render={({ field }) => (
              <Checkbox
                checked={field.value ?? false}
                onCheckedChange={(checked) => field.onChange(checked === true)}
              />
            )}
          />
          Запомнить меня
        </label>
        {errors.root?.message && (
          <p role="alert" className="rounded-md bg-danger/10 px-3 py-2.5 text-sm text-danger-text">
            {errors.root.message}
          </p>
        )}
        <Button type="submit" size="lg" loading={login.isPending} className="mt-1">
          Войти
        </Button>
      </form>
    </AuthShell>
  );
}
