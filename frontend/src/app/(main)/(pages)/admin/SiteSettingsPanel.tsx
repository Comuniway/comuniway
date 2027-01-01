import { type FormEvent, useRef, useState } from 'react';
import {
  LuHistory,
  LuImagePlus,
  LuShieldCheck,
  LuTriangleAlert,
  LuUndo2,
} from 'react-icons/lu';
import Image from 'next/image';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { AdminModal, inputStyle } from './AdminModal';
import { ExitPrompt, useEditorExit } from './EditorExit';
import {
  errorCode,
  readAdminData,
  saveError,
  TemporaryAdminError,
  useAdminQueries,
} from './model';
import { softButton } from './userModel';

import {
  adminSiteSettings,
  adminSiteSettingsSave,
  mediaUpload,
  type SiteRevision,
  type SiteSettings,
} from '@/shared/api/generated';
import { brandUrl, siteSettingsKey } from '@/shared/config/site-settings';
import { isMediaUrl } from '@/shared/guards/isMediaUrl';
import { cn } from '@/shared/lib/classNames';
import { Bone, Button } from '@/shared/ui';

type Feature =
  | 'registration'
  | 'posts'
  | 'comments'
  | 'likes'
  | 'images'
  | 'support'
  | 'maintenance';
const switches: Record<Feature, [string, string]> = {
  registration: [
    'Регистрация',
    'Разрешить создавать новые аккаунты. Вход в существующие аккаунты сохранится.',
  ],
  posts: [
    'Публикация постов',
    'Черновики и чтение опубликованных постов останутся доступны.',
  ],
  comments: [
    'Комментарии',
    'Отключение остановит новые ответы. Старые комментарии останутся видны.',
  ],
  likes: ['Лайки', 'Избранное работает независимо от лайков.'],
  images: [
    'Загрузка изображений',
    'Включая фотографии профиля, обложки, вложения в постах и поддержке.',
  ],
  support: [
    'Техническая поддержка',
    'При отключении история обращений останется доступна для чтения.',
  ],
  maintenance: [
    'Технические работы',
    'Доступ к форуму сохранится только у главных администраторов.',
  ],
};
const labels: Record<keyof SiteSettings, string> = {
  name: 'Название',
  description: 'Описание',
  logo: 'Логотип',
  icon: 'Значок сайта',
  uploadLimitMiB: 'Лимит файла',
  maintenanceMessage: 'Сообщение о работах',
  ...(Object.fromEntries(
    Object.entries(switches).map(([id, [label]]) => [id, label]),
  ) as Record<Feature, string>),
};
const keys = Object.keys(labels) as Array<keyof SiteSettings>;
const flags = Object.keys(switches) as Feature[];
const card = 'rounded-2xl bg-dark-1b border border-white/10 p-4 sm:p-6';
const changed = (a: SiteSettings, b: SiteSettings) =>
  keys.filter((k) => a[k] !== b[k]);

type Props = { features: boolean; notify: (msg: string) => void };
type Update = { value: SiteSettings; restore?: number };

function Value({
  value,
  field,
}: {
  value: SiteSettings;
  field: keyof SiteSettings;
}) {
  const item = value[field];
  if (typeof item === 'boolean') return item ? 'Включено' : 'Выключено';
  if (field === 'uploadLimitMiB') return item + ' МБ';
  if (field === 'logo' || field === 'icon')
    return value[field] ? (
      <Image
        unoptimized
        width={90}
        height={40}
        className='max-h-12 object-contain'
        alt={labels[field]}
        src={brandUrl(value[field])}
      />
    ) : (
      'Стандартный'
    );
  return item;
}

function Confirmation({
  current,
  update,
  close,
  saved,
  refresh,
}: {
  current: SiteRevision;
  update: Update;
  close: () => void;
  saved: () => void;
  refresh: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const lock = useRef(false);
  const changes = changed(current.settings, update.value);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current || stale) return;
    const password = event.currentTarget.elements.namedItem('password');
    if (!(password instanceof HTMLInputElement) || !password.value) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await adminSiteSettingsSave({
        body: {
          revision: current.revision,
          password: password.value,
          ...(update.restore
            ? { restoreRevision: update.restore }
            : { settings: update.value }),
        },
        throwOnError: true,
      });
      saved();
    } catch (failure) {
      const code = errorCode(failure);
      if (code === 'admin_state_changed') {
        setStale(true);
        refresh();
      }
      setError(
        code === 'invalid_admin_input'
          ? 'Проверьте поля и доступность изображений этой версии.'
          : saveError(failure),
      );
    } finally {
      password.value = '';
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <AdminModal
      title={
        update.restore
          ? 'Восстановить версию №' + update.restore
          : 'Подтвердить изменения'
      }
      busy={busy}
      close={close}
    >
      <form onSubmit={submit} className='grid min-w-0 gap-4 text-sm'>
        {update.restore && (
          <p>
            Восстановятся общие настройки и все переключатели. Текущая версия
            останется в истории.
          </p>
        )}
        {update.value.maintenance && !current.settings.maintenance && (
          <p className='rounded-xl bg-amber-400/10 p-3 text-amber-200'>
            После сохранения форум закроется для посетителей до отключения
            технических работ.
          </p>
        )}
        <dl className='grid gap-3'>
          {changes.map((field) => (
            <div key={field} className='border-b border-white/10 pb-2'>
              <dt className='mb-1 font-semibold'>{labels[field]}</dt>
              <dd className='grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 wrap-anywhere'>
                <span className='text-slate-400'>
                  <Value field={field} value={current.settings} />
                </span>
                <span aria-hidden>→</span>
                <span className='text-violet-200'>
                  <Value field={field} value={update.value} />
                </span>
              </dd>
            </div>
          ))}
        </dl>
        <label>
          Ваш текущий пароль
          <input
            className={inputStyle}
            type='password'
            autoComplete='current-password'
            required
            maxLength={256}
            name='password'
            disabled={busy || stale}
          />
        </label>
        {error && (
          <p role='alert' className='text-rose-300'>
            {error}
          </p>
        )}
        <div className='flex flex-wrap justify-end gap-3'>
          <button
            type='button'
            className={softButton}
            onClick={close}
            disabled={busy}
          >
            Отмена
          </button>
          <Button disabled={busy || stale} type='submit'>
            {busy
              ? 'Сохранение…'
              : update.restore
                ? 'Восстановить'
                : 'Применить изменения'}
          </Button>
        </div>
      </form>
    </AdminModal>
  );
}

function SiteEditor({
  features,
  notify,
  items,
  reload,
}: { items: SiteRevision[]; reload: () => void } & Props) {
  const [base, setBase] = useState(items[0]);
  const [draft, setDraft] = useState(base.settings);
  const [update, setUpdate] = useState<Update>();
  const [uploading, setUploading] = useState('');
  const [error, setError] = useState('');
  const client = useQueryClient();
  const active = items[0];
  const stale = active.revision !== base.revision;
  const changes = changed(base.settings, draft);
  const exit = useEditorExit(changes.length > 0, !!uploading);
  function reset() {
    setBase(active);
    setDraft(active.settings);
    setUpdate(undefined);
    setError('');
  }
  function change(next: Partial<SiteSettings>) {
    setDraft((old) => ({ ...old, ...next }));
    setError('');
  }
  async function upload(field: 'logo' | 'icon', file: File) {
    const limit = base.settings.uploadLimitMiB;
    if (!base.settings.images || uploading) return;
    if (
      !['image/png', 'image/webp', 'image/jpeg', 'image/gif'].includes(
        file.type,
      ) ||
      !file.size ||
      file.size > limit * 1024 * 1024
    ) {
      return setError('Выберите PNG, JPG, WebP или GIF до ' + limit + ' МБ.');
    }
    setUploading(field);
    setError('');
    try {
      const { data } = await mediaUpload({
        body: { content: file },
        throwOnError: true,
      });
      if (!isMediaUrl(data.url)) throw new Error();
      const name = new URL(data.url).pathname.split('/').pop();
      if (!name || !/^[-\w]{43}\.(png|jpe?g|gif|webp)$/.test(name))
        throw new Error();
      change({ [field]: name });
    } catch {
      setError(
        'Не удалось загрузить изображение. Проверьте формат и размер файла.',
      );
    } finally {
      setUploading('');
    }
  }
  function toggle(field: Feature) {
    const [label, hint] = switches[field];
    return (
      <div key={field} className='flex items-center justify-between gap-5 py-4'>
        <div>
          <p className='font-semibold'>{label}</p>
          <p
            id={'hint-' + field}
            className='mt-1 text-sm leading-5 text-slate-400'
          >
            {hint}
          </p>
        </div>
        <button
          type='button'
          role='switch'
          aria-checked={draft[field]}
          aria-label={label}
          aria-describedby={'hint-' + field}
          onClick={() => change({ [field]: !draft[field] })}
          className={cn(
            'inline-flex h-7 w-12 shrink-0 items-center rounded-full p-1 transition-colors focus-visible:ring-2 focus-visible:ring-violet-300',
            draft[field] ? 'bg-purple-67' : 'bg-slate-600',
          )}
        >
          <span
            className={cn(
              'size-5 rounded-full bg-white transition-transform',
              draft[field] && 'translate-x-5',
            )}
          />
        </button>
      </div>
    );
  }
  function saved() {
    const next = update?.value;
    setUpdate(undefined);
    if (next) {
      client.setQueryData(siteSettingsKey, next);
      setBase({ ...base, revision: base.revision + 1, settings: next });
      setDraft(next);
    }
    void client.invalidateQueries({ queryKey: siteSettingsKey });
    void client.invalidateQueries({ queryKey: ['admin'] });
    notify(
      update?.restore ? 'Версия восстановлена' : 'Настройки сайта сохранены',
    );
  }
  return (
    <section
      className='grid min-w-0 gap-5'
      aria-label={features ? 'Функциональность' : 'Общие настройки'}
    >
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <h2 className='text-2xl font-semibold'>
          {features ? 'Функциональность' : 'Общие настройки'}
        </h2>
        <span className='text-sm text-slate-400'>
          Версия №{active.revision} · dev
        </span>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!stale && changes.length && !uploading)
            setUpdate({ value: draft });
        }}
        className='grid min-w-0 gap-5'
      >
        <fieldset
          className='grid min-w-0 gap-5'
          disabled={!!uploading || stale}
        >
          {features ? (
            <div className={cn(card, 'divide-y divide-white/10')}>
              {flags.filter((f) => f !== 'maintenance').map(toggle)}
            </div>
          ) : (
            <div className={cn(card, 'grid gap-5')}>
              <label className='font-medium'>
                Название сайта
                <input
                  required
                  minLength={2}
                  maxLength={60}
                  value={draft.name}
                  onChange={(e) => change({ name: e.target.value })}
                  className={inputStyle}
                />
              </label>
              <label className='font-medium'>
                Описание
                <textarea
                  rows={3}
                  required
                  maxLength={250}
                  value={draft.description}
                  onChange={(e) => change({ description: e.target.value })}
                  className={inputStyle}
                />
              </label>
              <div className='grid gap-4 sm:grid-cols-2'>
                {(['logo', 'icon'] as const).map((field) => (
                  <div
                    key={field}
                    className='rounded-xl border border-white/10 p-4'
                  >
                    <p className='font-medium'>{labels[field]}</p>
                    <div className='bg-dark-0e my-3 flex h-20 items-center justify-center rounded-lg text-sm text-slate-400'>
                      {draft[field] ? (
                        <Image
                          unoptimized
                          width={field === 'logo' ? 160 : 36}
                          height={40}
                          className='max-h-16 max-w-full object-contain'
                          src={brandUrl(draft[field])}
                          alt={labels[field]}
                        />
                      ) : field === 'logo' ? (
                        'Стандартный логотип'
                      ) : (
                        'Стандартный значок'
                      )}
                    </div>
                    <div className='flex flex-wrap items-center gap-3 text-sm'>
                      {base.settings.images && (
                        <label className='inline-flex min-h-10 cursor-pointer items-center gap-2 text-violet-300 focus-within:ring-2'>
                          <LuImagePlus aria-hidden />
                          {uploading === field ? 'Загрузка…' : 'Загрузить'}
                          <input
                            type='file'
                            className='sr-only'
                            aria-label={'Загрузить — ' + labels[field]}
                            accept='image/jpeg,image/png,image/webp,image/gif'
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              e.target.value = '';
                              if (file) void upload(field, file);
                            }}
                          />
                        </label>
                      )}
                      {draft[field] && (
                        <button
                          type='button'
                          className='text-slate-300'
                          onClick={() => change({ [field]: '' })}
                        >
                          Сбросить
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
              <p className='text-sm text-slate-400'>
                {base.settings.images
                  ? 'Изображения загружаются в медиатеку сразу. На сайте они появятся после сохранения.'
                  : 'Загрузки отключены в разделе «Функциональность».'}
              </p>
              <label className='font-medium'>
                Максимальный размер файла
                <select
                  className={inputStyle}
                  value={draft.uploadLimitMiB}
                  onChange={(e) =>
                    change({ uploadLimitMiB: Number(e.target.value) })
                  }
                >
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n} МБ
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
          <div className={cn(card, draft.maintenance && 'border-amber-400/40')}>
            {toggle('maintenance')}
            {!features && (
              <label>
                Сообщение для посетителей
                <textarea
                  className={inputStyle}
                  rows={3}
                  maxLength={500}
                  required
                  value={draft.maintenanceMessage}
                  onChange={(e) =>
                    change({ maintenanceMessage: e.target.value })
                  }
                />
              </label>
            )}
            {features && draft.maintenance && (
              <p className='rounded-xl bg-amber-400/10 p-3 text-sm wrap-anywhere text-amber-100'>
                {draft.maintenanceMessage}
              </p>
            )}
          </div>
        </fieldset>
        {error && (
          <p className='text-rose-300' role='alert'>
            {error}
          </p>
        )}
        {stale && (
          <p className='flex items-center gap-2 text-amber-200' role='alert'>
            <LuTriangleAlert aria-hidden />
            Настройки изменились. Загрузите актуальную версию.
          </p>
        )}
        <div className='flex flex-wrap items-center gap-3'>
          <p className='mr-auto flex items-center gap-2 text-sm text-slate-400'>
            <LuShieldCheck aria-hidden size={18} />
            Для сохранения нужен пароль
          </p>
          {(stale || changes.length > 0) && (
            <button
              type='button'
              className={softButton}
              onClick={reset}
              disabled={!!uploading}
            >
              {stale ? 'Загрузить версию' : 'Отменить'}
            </button>
          )}
          <Button
            type='submit'
            disabled={!changes.length || stale || !!uploading}
          >
            Сохранить настройки
          </Button>
        </div>
      </form>
      <details className={card}>
        <summary className='cursor-pointer font-semibold'>
          <LuHistory aria-hidden className='mr-2 inline' />
          История настроек
        </summary>
        <p className='mt-2 text-sm text-slate-400'>
          Последние 50 версий настроек и переключателей. Перед восстановлением
          можно проверить все изменения.
        </p>
        <ol className='divide-y divide-white/10'>
          {items.map((row) => (
            <li
              key={row.revision}
              className='flex flex-wrap items-center justify-between gap-3 py-4'
            >
              <div className='min-w-0 flex-1 basis-52'>
                <p className='text-sm text-slate-400'>
                  №{row.revision} ·{' '}
                  {new Date(row.createdAt).toLocaleString('ru-RU')} ·{' '}
                  {row.author}
                </p>
                <p className='mt-1 text-sm wrap-anywhere'>{row.summary}</p>
              </div>
              {row.revision === active.revision ? (
                <span className='text-sm text-emerald-300'>Текущая</span>
              ) : (
                <button
                  type='button'
                  className={softButton}
                  disabled={
                    stale ||
                    !!uploading ||
                    !changed(active.settings, row.settings).length
                  }
                  aria-label={'Восстановить версию №' + row.revision}
                  onClick={() =>
                    setUpdate({ restore: row.revision, value: row.settings })
                  }
                >
                  <LuUndo2 aria-hidden className='mr-2 inline' />
                  Восстановить
                </button>
              )}
            </li>
          ))}
        </ol>
      </details>
      <ExitPrompt exit={exit} busy={!!uploading} />
      {update && (
        <Confirmation
          current={base}
          update={update}
          close={() => setUpdate(undefined)}
          saved={saved}
          refresh={reload}
        />
      )}
    </section>
  );
}

export default function SiteSettingsPanel({ features, notify }: Props) {
  const { key, privateQuery } = useAdminQueries();
  const history = useQuery({
    ...privateQuery,
    queryKey: [...key, 'site-settings'],
    queryFn: async ({ signal }) =>
      readAdminData(
        await adminSiteSettings({
          signal,
          cache: 'no-store',
        }),
      ),
  });
  const issue = history.isError && (
    <div role='alert'>
      Не удалось получить настройки.{' '}
      <button className={softButton} onClick={() => void history.refetch()}>
        Повторить
      </button>
    </div>
  );
  if (
    history.isError &&
    !(history.isRefetchError && history.error instanceof TemporaryAdminError)
  )
    return issue;
  if (!history.data?.items.length) return <Bone className='h-60 rounded-2xl' />;
  return (
    <>
      {issue}
      <SiteEditor
        features={features}
        items={history.data.items}
        notify={notify}
        reload={() => void history.refetch()}
      />
    </>
  );
}
