import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import Cropper, { type Area } from 'react-easy-crop';
import { Camera, Sparkles, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import { MAX_FILE_SIZE_MB, PHONE_REGEX, ROLE_LABELS, fullName, type UserDto } from '@crm/shared';
import { filesApi, profileApi } from '@/api';
import { ChangePasswordForm } from '@/components/common/change-password-form';
import { PageHeader } from '@/components/common/page-header';
import { ThemeSegmented } from '@/components/layout/theme-toggle';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle, GlassPanel } from '@/components/ui/glass';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/label';
import { Modal } from '@/components/ui/modal';
import { MessengerPrefsCard } from '@/features/messenger/prefs-card';
import { NotificationPrefsCard } from '@/features/notifications/prefs-card';
import { useCurrentUser, useSetCurrentUser } from '@/hooks/useAuth';
import { formatDateTime } from '@/lib/dates';
import { applyFieldErrors, getErrorMessage } from '@/lib/errors';
import { formatPhone } from '@/lib/utils';

const profileFormSchema = z.object({
  lastName: z.string().trim().min(1, 'Укажите фамилию').max(60, 'Не длиннее 60 символов'),
  firstName: z.string().trim().min(1, 'Укажите имя').max(60, 'Не длиннее 60 символов'),
  middleName: z.string().trim().max(60, 'Не длиннее 60 символов'),
  phone: z.union([z.literal(''), z.string().regex(PHONE_REGEX, 'Формат: +7 (999) 123-45-67')]),
});

type ProfileForm = z.infer<typeof profileFormSchema>;

function toForm(user: UserDto): ProfileForm {
  return {
    lastName: user.lastName,
    firstName: user.firstName,
    middleName: user.middleName,
    phone: user.phone,
  };
}

export default function ProfilePage() {
  const user = useCurrentUser();
  const setCurrentUser = useSetCurrentUser();
  const [searchParams] = useSearchParams();
  const needsName = !user.lastName || !user.firstName;
  const welcome = searchParams.get('welcome') === '1';

  const {
    register,
    control,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isDirty },
  } = useForm<ProfileForm>({
    resolver: zodResolver(profileFormSchema),
    defaultValues: toForm(user),
  });

  const save = useMutation({
    mutationFn: (values: ProfileForm) => profileApi.update(values),
    onSuccess: (updated) => {
      setCurrentUser(updated);
      reset(toForm(updated));
      toast.success('Профиль сохранён');
    },
    onError: (error) => {
      if (!applyFieldErrors(error, setError, ['lastName', 'firstName', 'middleName', 'phone'])) {
        toast.error(getErrorMessage(error, 'Не удалось сохранить профиль'));
      }
    },
  });

  return (
    <>
      <PageHeader title="Личный кабинет" />

      {needsName && (
        <GlassPanel
          tone="subtle"
          className="mb-4 flex items-start gap-3 border-accent/30 bg-accent/10 p-4"
          role="status"
        >
          <Sparkles className="mt-0.5 size-5 shrink-0 text-accent-text" aria-hidden />
          <div>
            <p className="text-sm font-semibold">
              {welcome ? 'Добро пожаловать! Заполните профиль' : 'Заполните профиль'}
            </p>
            <p className="mt-0.5 text-[13px] text-muted-foreground">
              Укажите фамилию и имя, добавьте телефон и фото — так коллегам будет проще вас найти.
            </p>
          </div>
        </GlassPanel>
      )}

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,420px)]">
        <div className="flex flex-col gap-4">
          <Card>
            <div className="mb-6 flex flex-col items-center gap-4 sm:flex-row sm:items-center">
              <AvatarEditor user={user} />
              <div className="min-w-0 text-center sm:text-left">
                <p className="truncate text-xl font-bold">{fullName(user)}</p>
                <p className="mt-0.5 text-sm text-muted-foreground">
                  {user.position || 'Должность не указана'}
                </p>
                <div className="mt-2 flex flex-wrap justify-center gap-1.5 sm:justify-start">
                  <Badge variant="accent">{ROLE_LABELS[user.role]}</Badge>
                  <Badge>{user.departmentName ?? 'Без отдела'}</Badge>
                </div>
              </div>
            </div>

            <form
              className="grid gap-4 sm:grid-cols-2"
              noValidate
              onSubmit={handleSubmit((values) => save.mutate(values))}
            >
              <Field label="Фамилия" htmlFor="profile-last" error={errors.lastName?.message}>
                <Input
                  id="profile-last"
                  autoComplete="family-name"
                  aria-invalid={Boolean(errors.lastName)}
                  {...register('lastName')}
                />
              </Field>
              <Field label="Имя" htmlFor="profile-first" error={errors.firstName?.message}>
                <Input
                  id="profile-first"
                  autoComplete="given-name"
                  aria-invalid={Boolean(errors.firstName)}
                  {...register('firstName')}
                />
              </Field>
              <Field label="Отчество" htmlFor="profile-middle" error={errors.middleName?.message}>
                <Input
                  id="profile-middle"
                  autoComplete="additional-name"
                  aria-invalid={Boolean(errors.middleName)}
                  {...register('middleName')}
                />
              </Field>
              <Field label="Телефон" htmlFor="profile-phone" error={errors.phone?.message}>
                <Controller
                  control={control}
                  name="phone"
                  render={({ field }) => (
                    <Input
                      id="profile-phone"
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      placeholder="+7 (___) ___-__-__"
                      aria-invalid={Boolean(errors.phone)}
                      ref={field.ref}
                      name={field.name}
                      value={field.value}
                      onBlur={field.onBlur}
                      onChange={(event) => field.onChange(formatPhone(event.target.value))}
                    />
                  )}
                />
              </Field>
              <Field label="Email" htmlFor="profile-email" hint="Email используется для входа">
                <Input id="profile-email" value={user.email} readOnly />
              </Field>
              <Field label="Должность" htmlFor="profile-position" hint="Задаёт администратор">
                <Input id="profile-position" value={user.position || '—'} readOnly />
              </Field>
              <Field label="Отдел" htmlFor="profile-department" hint="Задаёт администратор">
                <Input id="profile-department" value={user.departmentName ?? '—'} readOnly />
              </Field>
              <Field label="Последний вход" htmlFor="profile-last-login">
                <Input id="profile-last-login" value={formatDateTime(user.lastLoginAt)} readOnly />
              </Field>
              <div className="flex gap-2 sm:col-span-2">
                <Button type="submit" loading={save.isPending} disabled={!isDirty}>
                  Сохранить
                </Button>
                {isDirty && (
                  <Button variant="ghost" onClick={() => reset(toForm(user))}>
                    Отменить
                  </Button>
                )}
              </div>
            </form>
          </Card>
          <NotificationPrefsCard user={user} />
          <MessengerPrefsCard user={user} />
        </div>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle>Оформление</CardTitle>
              <CardDescription>Выбор сохраняется за вашей учётной записью</CardDescription>
            </CardHeader>
            <ThemeSegmented />
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Смена пароля</CardTitle>
              <CardDescription>Понадобится текущий пароль</CardDescription>
            </CardHeader>
            <ChangePasswordForm onChanged={() => toast.success('Пароль изменён')} />
          </Card>
        </div>
      </div>
    </>
  );
}

const AVATAR_SIZE = 512;
const AVATAR_ACCEPT = 'image/jpeg,image/png,image/webp';

async function cropToFile(source: string, area: Area): Promise<File> {
  const image = new Image();
  image.src = source;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = AVATAR_SIZE;
  canvas.height = AVATAR_SIZE;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Браузер не поддерживает обработку изображений');
  context.drawImage(image, area.x, area.y, area.width, area.height, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', 0.9),
  );
  if (!blob) throw new Error('Не удалось обработать изображение');
  return new File([blob], 'avatar.jpg', { type: 'image/jpeg' });
}

/** Аватар с загрузкой и обрезкой в круг. */
function AvatarEditor({ user }: { user: UserDto }) {
  const setCurrentUser = useSetCurrentUser();
  const inputRef = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState<string | null>(null);
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [area, setArea] = useState<Area | null>(null);

  useEffect(() => {
    return () => {
      if (source) URL.revokeObjectURL(source);
    };
  }, [source]);

  const close = useCallback(() => {
    setSource(null);
    setArea(null);
    setZoom(1);
    setCrop({ x: 0, y: 0 });
  }, []);

  const upload = useMutation({
    mutationFn: async () => {
      if (!source || !area) throw new Error('Выберите область изображения');
      const file = await cropToFile(source, area);
      const uploaded = await filesApi.upload(file);
      return profileApi.setAvatar(uploaded.id);
    },
    onSuccess: (updated) => {
      setCurrentUser(updated);
      close();
      toast.success('Фото обновлено');
    },
    onError: (error) => {
      toast.error(
        getErrorMessage(
          error,
          error instanceof Error ? error.message : 'Не удалось загрузить фото',
        ),
      );
    },
  });

  const remove = useMutation({
    mutationFn: profileApi.removeAvatar,
    onSuccess: (updated) => {
      setCurrentUser(updated);
      toast.success('Фото удалено');
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось удалить фото')),
  });

  const handleFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!AVATAR_ACCEPT.split(',').includes(file.type)) {
      toast.error('Подойдёт изображение JPG, PNG или WebP');
      return;
    }
    if (file.size > MAX_FILE_SIZE_MB * 1024 * 1024) {
      toast.error(`Файл больше ${MAX_FILE_SIZE_MB} МБ`);
      return;
    }
    setSource(URL.createObjectURL(file));
  };

  return (
    <div className="flex flex-col items-center gap-2">
      <div className="relative">
        <Avatar user={user} size="xl" />
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="absolute -bottom-1 -right-1 flex size-9 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-glass ring-2 ring-surface transition hover:bg-primary/90"
          aria-label="Загрузить фото"
        >
          <Camera className="size-4" aria-hidden />
        </button>
        <input
          ref={inputRef}
          type="file"
          accept={AVATAR_ACCEPT}
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={handleFile}
        />
      </div>
      {user.avatarFileId && (
        <Button
          variant="ghost"
          size="sm"
          className="text-danger-text hover:bg-danger/15"
          loading={remove.isPending}
          onClick={() => remove.mutate()}
        >
          <Trash2 aria-hidden />
          Удалить фото
        </Button>
      )}

      <Modal
        open={source !== null}
        onOpenChange={(open) => {
          if (!open && !upload.isPending) close();
        }}
        title="Фото профиля"
        description="Перетащите изображение и подберите масштаб"
        footer={
          <>
            <Button variant="secondary" onClick={close} disabled={upload.isPending}>
              Отмена
            </Button>
            <Button onClick={() => upload.mutate()} loading={upload.isPending} disabled={!area}>
              Сохранить
            </Button>
          </>
        }
      >
        {source && (
          <div className="flex flex-col gap-4">
            <div className="relative h-[min(60dvh,340px)] w-full overflow-hidden rounded-xl bg-overlay/80">
              <Cropper
                image={source}
                crop={crop}
                zoom={zoom}
                aspect={1}
                cropShape="round"
                showGrid={false}
                onCropChange={setCrop}
                onZoomChange={setZoom}
                onCropComplete={(_, pixels) => setArea(pixels)}
              />
            </div>
            <label className="flex items-center gap-3 text-[13px] text-muted-foreground">
              Масштаб
              <input
                type="range"
                min={1}
                max={3}
                step={0.01}
                value={zoom}
                onChange={(event) => setZoom(Number(event.target.value))}
                className="h-1 flex-1 accent-[rgb(var(--accent))]"
              />
            </label>
          </div>
        )}
      </Modal>
    </div>
  );
}
