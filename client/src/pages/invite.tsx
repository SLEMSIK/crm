import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { Link2Off } from 'lucide-react';
import { z } from 'zod';
import { ROLE_LABELS, emailSchema, passwordSchema } from '@crm/shared';
import { invitesApi } from '@/api';
import { PasswordInput, PasswordStrength } from '@/components/common/password-input';
import { AuthShell } from '@/components/layout/auth-shell';
import { FullScreenLoader } from '@/components/layout/page-fallback';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { useAuth, useSetCurrentUser } from '@/hooks/useAuth';
import { applyFieldErrors, getErrorMessage } from '@/lib/errors';
import { queryKeys } from '@/lib/queryClient';

const formSchema = z
  .object({
    email: emailSchema,
    password: passwordSchema,
    passwordRepeat: z.string().min(1, 'Повторите пароль'),
  })
  .refine((values) => values.password === values.passwordRepeat, {
    path: ['passwordRepeat'],
    message: 'Пароли не совпадают',
  });

type InviteForm = z.infer<typeof formSchema>;

export default function InvitePage() {
  const { token = '' } = useParams();
  const [registered, setRegistered] = useState(false);
  const { user, isLoading: authLoading } = useAuth();
  const setCurrentUser = useSetCurrentUser();

  const check = useQuery({
    queryKey: queryKeys.inviteCheck(token),
    queryFn: () => invitesApi.check(token),
    retry: false,
    staleTime: 0,
  });

  const {
    register,
    handleSubmit,
    setError,
    watch,
    formState: { errors },
  } = useForm<InviteForm>({
    resolver: zodResolver(formSchema),
    defaultValues: { email: '', password: '', passwordRepeat: '' },
  });
  const password = watch('password');

  const registration = useMutation({
    mutationFn: (values: InviteForm) =>
      invitesApi.register({ token, email: values.email, password: values.password }),
    onSuccess: (created) => {
      // Флаг ставится раньше пользователя, чтобы редирект ниже увёл в профиль, а не на главную
      setRegistered(true);
      setCurrentUser(created);
    },
    onError: (error) => {
      if (!applyFieldErrors(error, setError, ['email', 'password'])) {
        setError('root', { message: getErrorMessage(error, 'Не удалось зарегистрироваться') });
      }
    },
  });

  if (authLoading || check.isPending) return <FullScreenLoader />;
  if (user) return <Navigate to={registered ? '/profile?welcome=1' : '/'} replace />;

  if (check.isError || !check.data.valid) {
    return (
      <AuthShell title="Приглашение недействительно">
        <EmptyState
          className="px-0 py-2"
          icon={Link2Off}
          title="Ссылка больше не работает"
          description="Приглашение уже использовано, отозвано или ссылка скопирована не полностью. Попросите администратора прислать новое."
          action={
            <Button variant="secondary" asChild>
              <Link to="/login">На страницу входа</Link>
            </Button>
          }
        />
      </AuthShell>
    );
  }

  const { role, departmentName } = check.data;

  return (
    <AuthShell
      title="Регистрация по приглашению"
      description={
        role
          ? `Роль: ${ROLE_LABELS[role]}${departmentName ? ` · отдел «${departmentName}»` : ''}`
          : 'Придумайте пароль для входа'
      }
    >
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={handleSubmit((values) => registration.mutate(values))}
      >
        <Field label="Email" htmlFor="invite-email" error={errors.email?.message}>
          <Input
            id="invite-email"
            type="email"
            autoComplete="username"
            autoFocus
            placeholder="name@company.ru"
            aria-invalid={Boolean(errors.email)}
            {...register('email')}
          />
        </Field>
        <Field
          label="Пароль"
          htmlFor="invite-password"
          error={errors.password?.message}
          hint="Минимум 8 символов"
        >
          <PasswordInput
            id="invite-password"
            autoComplete="new-password"
            aria-invalid={Boolean(errors.password)}
            {...register('password')}
          />
          <PasswordStrength password={password} />
        </Field>
        <Field label="Повтор пароля" htmlFor="invite-repeat" error={errors.passwordRepeat?.message}>
          <PasswordInput
            id="invite-repeat"
            autoComplete="new-password"
            aria-invalid={Boolean(errors.passwordRepeat)}
            {...register('passwordRepeat')}
          />
        </Field>
        {errors.root?.message && (
          <p role="alert" className="rounded-md bg-danger/10 px-3 py-2.5 text-sm text-danger-text">
            {errors.root.message}
          </p>
        )}
        <Button type="submit" size="lg" loading={registration.isPending} className="mt-1">
          Зарегистрироваться
        </Button>
      </form>
    </AuthShell>
  );
}
