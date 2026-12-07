import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { ChangePasswordForm } from '@/components/common/change-password-form';
import { AuthShell } from '@/components/layout/auth-shell';
import { Button } from '@/components/ui/button';
import { useCurrentUser, useLogout } from '@/hooks/useAuth';

export default function ChangePasswordPage() {
  const user = useCurrentUser();
  const navigate = useNavigate();
  const logout = useLogout();

  return (
    <AuthShell
      title="Смените пароль"
      description={
        user.mustChangePassword
          ? 'Администратор выдал вам временный пароль. Задайте свой, чтобы продолжить работу.'
          : 'Задайте новый пароль для входа'
      }
      footer={
        <Button variant="link" onClick={() => logout.mutate()}>
          Выйти из системы
        </Button>
      }
    >
      <ChangePasswordForm
        currentLabel={user.mustChangePassword ? 'Временный пароль' : 'Текущий пароль'}
        submitLabel="Сохранить и продолжить"
        size="lg"
        onChanged={() => {
          toast.success('Пароль изменён');
          navigate('/', { replace: true });
        }}
      />
    </AuthShell>
  );
}
