import { type FormEvent, useRef, useState } from 'react';
import { LuEye, LuPlus, LuRefreshCw, LuX } from 'react-icons/lu';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';

import { ListResults, useListSearch } from './AdminCollection';
import { AdminModal, inputStyle } from './AdminModal';
import { errorCode, pageSize, saveError, useAdminQueries } from './model';
import { card, type Notify, primaryButton } from './moderationModel';
import { accountDate, roles, softButton } from './userModel';

import { AnnouncementView } from '@/widgets/site-announcements';

import {
  type AdminSiteAnnouncement,
  adminSiteAnnouncements,
  adminSiteAnnouncementSave,
  type SiteAnnouncementAudience,
  type SiteAnnouncementEdit,
} from '@/shared/api/generated';

const audienceLabels: Record<SiteAnnouncementAudience, string> = {
  guest: 'Гости',
  ...roles,
};
const audiences = Object.keys(audienceLabels) as SiteAnnouncementAudience[];
const placements = {
  home: 'Баннер на главной',
  global: 'Уведомление на всех страницах',
};
const local = (iso: string) => format(new Date(iso), "yyyy-MM-dd'T'HH:mm");

function draft(): SiteAnnouncementEdit {
  const startsAt = new Date();
  const endsAt = new Date(startsAt);
  endsAt.setDate(endsAt.getDate() + 1);
  return {
    id: 0,
    revision: 0,
    placement: 'home',
    title: '',
    body: '',
    published: false,
    audience: audiences,
    startsAt: startsAt.toISOString(),
    endsAt: endsAt.toISOString(),
  };
}

function status(item: AdminSiteAnnouncement, now: number) {
  if (!item.published) return 'Черновик';
  if (Date.parse(item.endsAt) <= now) return 'Показ завершён';
  return Date.parse(item.startsAt) > now ? 'Запланировано' : 'Показывается';
}

function AnnouncementDialog({
  item,
  close,
  saved,
  refresh,
}: {
  item: SiteAnnouncementEdit;
  close: () => void;
  saved: Notify;
  refresh: () => void;
}) {
  const [values, setValues] = useState({
    ...item,
    startsAt: local(item.startsAt),
    endsAt: local(item.endsAt),
  });
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const withdraw = item.published && !values.published;
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current || stale) return;
    const pass = event.currentTarget.elements.namedItem('password');
    const title = values.title.trim();
    const body = values.body.trim();
    const start = new Date(values.startsAt);
    const end = new Date(values.endsAt);
    if (!title || !body) return setError('Заполните заголовок и текст.');
    if (!values.audience.length)
      return setError('Выберите хотя бы одну группу.');
    if (!(start < end))
      return setError('Конец показа должен быть позже начала.');
    if (values.published && end.getTime() <= Date.now())
      return setError('Укажите будущее время окончания.');
    setBusy(true);
    lock.current = true;
    try {
      await adminSiteAnnouncementSave({
        throwOnError: true,
        body: {
          id: item.id,
          revision: item.revision,
          title,
          body,
          audience: values.audience,
          placement: values.placement,
          startsAt: start.toISOString(),
          endsAt: end.toISOString(),
          published: values.published,
          password:
            (values.published || withdraw) && pass instanceof HTMLInputElement
              ? pass.value
              : undefined,
        },
      });
      saved(
        values.published
          ? start.getTime() > Date.now()
            ? 'Показ запланирован'
            : 'Объявление опубликовано'
          : withdraw
            ? 'Объявление снято с публикации'
            : 'Черновик сохранён',
      );
    } catch (failure) {
      setError(saveError(failure));
      if (
        ['admin_forbidden', 'admin_state_changed'].includes(errorCode(failure))
      ) {
        setStale(true);
        refresh();
      }
    } finally {
      if (pass instanceof HTMLInputElement) pass.value = '';
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <AdminModal
      title={item.id ? 'Изменить объявление' : 'Новое объявление'}
      busy={busy}
      close={close}
    >
      <form
        onSubmit={save}
        onChange={() => {
          if (!stale) setError('');
        }}
      >
        <fieldset
          disabled={busy || stale}
          className='grid min-w-0 gap-4 text-sm'
        >
          <label>
            Место показа
            <select
              className={inputStyle + ' scheme-dark'}
              value={values.placement}
              onChange={(event) =>
                setValues({
                  ...values,
                  placement: event.target.value === 'home' ? 'home' : 'global',
                })
              }
            >
              <option value='home'>{placements.home}</option>
              <option value='global'>{placements.global}</option>
            </select>
          </label>
          <label>
            Заголовок
            <input
              required
              maxLength={120}
              className={inputStyle}
              value={values.title}
              onChange={(event) =>
                setValues({ ...values, title: event.target.value })
              }
            />
          </label>
          <label>
            Текст объявления
            <textarea
              required
              maxLength={1000}
              rows={4}
              className={inputStyle}
              value={values.body}
              onChange={(event) =>
                setValues({ ...values, body: event.target.value })
              }
            />
          </label>
          <div className='grid min-w-0 gap-2'>
            <p className='font-semibold text-slate-300'>Предпросмотр</p>
            <AnnouncementView
              message={{
                placement: values.placement,
                title: values.title || 'Заголовок',
                body: values.body || 'Текст объявления',
              }}
            />
          </div>
          <fieldset className='grid min-w-0 gap-2 rounded-xl border border-white/10 p-3'>
            <legend className='px-1'>Кому показывать</legend>
            <div className='flex flex-wrap gap-x-5 gap-y-3'>
              {audiences.map((role) => (
                <label key={role} className='flex items-center gap-2'>
                  <input
                    type='checkbox'
                    checked={values.audience.includes(role)}
                    onChange={(event) =>
                      setValues({
                        ...values,
                        audience: event.target.checked
                          ? [...values.audience, role]
                          : values.audience.filter((r) => r !== role),
                      })
                    }
                    className='size-4 accent-violet-500'
                  />
                  {audienceLabels[role]}
                </label>
              ))}
            </div>
          </fieldset>
          <div className='grid min-w-0 gap-3 sm:grid-cols-2'>
            <label className='min-w-0'>
              Начало показа
              <input
                required
                type='datetime-local'
                className={inputStyle + ' min-w-0 scheme-dark'}
                value={values.startsAt}
                onChange={(event) =>
                  setValues({ ...values, startsAt: event.target.value })
                }
              />
            </label>
            <label className='min-w-0'>
              Конец показа
              <input
                required
                type='datetime-local'
                className={inputStyle + ' min-w-0 scheme-dark'}
                value={values.endsAt}
                onChange={(event) =>
                  setValues({ ...values, endsAt: event.target.value })
                }
              />
            </label>
          </div>
          <p className='text-xs text-slate-400'>
            Время вашего устройства ·{' '}
            {Intl.DateTimeFormat().resolvedOptions().timeZone}
          </p>
          <label className='flex items-center gap-2'>
            <input
              type='checkbox'
              className='size-4 accent-violet-500'
              checked={values.published}
              onChange={(event) =>
                setValues({ ...values, published: event.target.checked })
              }
            />
            Показывать в указанный период
          </label>
          {(values.published || withdraw) && (
            <label>
              Ваш текущий пароль
              <input
                name='password'
                type='password'
                required
                autoComplete='current-password'
                className={inputStyle}
              />
            </label>
          )}
          {withdraw && (
            <p className='text-amber-200'>
              После сохранения объявление перейдёт в черновики.
            </p>
          )}
          {error && (
            <p role='alert' className='text-rose-300'>
              {error}
            </p>
          )}
        </fieldset>
        <div className='mt-5 flex flex-wrap justify-end gap-3'>
          <button
            type='button'
            className={softButton}
            onClick={close}
            disabled={busy}
          >
            Отмена
          </button>
          <button
            type='submit'
            className={primaryButton}
            disabled={busy || stale}
          >
            {busy
              ? 'Сохранение…'
              : values.published
                ? 'Опубликовать'
                : withdraw
                  ? 'Снять с публикации'
                  : 'Сохранить черновик'}
          </button>
        </div>
      </form>
    </AdminModal>
  );
}

export default function SiteAnnouncements({
  notify,
  create = false,
}: {
  notify: Notify;
  create?: boolean;
}) {
  const search = useListSearch();
  const { key, privateQuery } = useAdminQueries();
  const client = useQueryClient();
  const [editor, setEditor] = useState<SiteAnnouncementEdit | undefined>(() =>
    create ? draft() : undefined,
  );
  const announcements = useQuery({
    ...privateQuery,
    queryKey: [...key, 'site-announcements', search.page],
    queryFn: async ({ signal }) =>
      (
        await adminSiteAnnouncements({
          query: { page: search.page, limit: pageSize },
          signal,
          throwOnError: true,
          cache: 'no-store',
        })
      ).data,
  });
  const refresh = () => {
    void client.invalidateQueries({ queryKey: key });
    void client.invalidateQueries({ queryKey: ['site-announcements'] });
  };
  return (
    <section className='grid min-w-0 gap-4' aria-label='Объявления'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <h2 className='text-xl font-semibold'>Объявления</h2>
        <div className='flex flex-wrap gap-2'>
          <button
            className={softButton}
            type='button'
            disabled={announcements.isFetching}
            onClick={() => void announcements.refetch()}
          >
            <LuRefreshCw aria-hidden />
            Обновить
          </button>
          <button
            type='button'
            className={primaryButton}
            onClick={() => setEditor(draft())}
          >
            <LuPlus aria-hidden />
            Создать объявление
          </button>
        </div>
      </div>
      <p className='max-w-3xl text-sm leading-6 text-slate-300'>
        Для каждой версии считаем один показ и одно закрытие на браузер.
        Статистика суммируется за все версии. После правок объявление появится
        снова.
      </p>
      <ListResults
        search={search}
        total={announcements.data?.total}
        error={announcements.error}
        retry={() => void announcements.refetch()}
      >
        {announcements.data?.items.map((item) => (
          <article key={item.id} className={card}>
            <div className='flex flex-wrap items-center justify-between gap-2 text-sm'>
              <span className='rounded-lg bg-violet-400/10 px-3 py-1 text-violet-200'>
                {status(item, announcements.dataUpdatedAt)}
              </span>
              <span className='text-slate-300'>
                {placements[item.placement]}
              </span>
            </div>
            <AnnouncementView message={item} />
            <div className='grid gap-2 text-sm text-slate-300'>
              <p>
                {accountDate(item.startsAt)} — {accountDate(item.endsAt)}
              </p>
              <p>
                {item.audience.map((role) => audienceLabels[role]).join(' · ')}
              </p>
            </div>
            <div className='flex flex-wrap items-center gap-4 text-sm'>
              <span className='flex items-center gap-2'>
                <LuEye aria-hidden />
                Показы {item.views}
              </span>
              <span className='flex items-center gap-2'>
                <LuX aria-hidden />
                Закрытия {item.dismissals}
              </span>
              <button
                type='button'
                className={softButton + ' sm:ml-auto'}
                onClick={() => setEditor(item)}
              >
                Изменить
              </button>
            </div>
          </article>
        ))}
      </ListResults>
      {editor && (
        <AnnouncementDialog
          item={editor}
          close={() => setEditor(undefined)}
          refresh={refresh}
          saved={(message) => {
            setEditor(undefined);
            search.setPage(1);
            refresh();
            notify(message);
          }}
        />
      )}
    </section>
  );
}
