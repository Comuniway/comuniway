import { type FormEvent, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { AdminModal, inputStyle } from './AdminModal';
import {
  errorCode,
  invalidateForum,
  saveError,
  useAdminQueries,
} from './model';
import { primaryButton } from './moderationModel';
import SanctionDuration, { parseDuration } from './SanctionDuration';
import { selectStyle, softButton } from './userModel';

import {
  adminAppealReview,
  adminEscalate,
  adminReportDecide,
  type AdminSanction,
  type StaffAccess,
  type WorkspaceItem,
} from '@/shared/api/generated';

const sanctions = [
  ['warn', 'Предупредить'],
  ['mute', 'Ограничить публикации'],
  ['banTemporary', 'Временно заблокировать'],
  ['banPermanent', 'Заблокировать бессрочно'],
] as const;

type Props = {
  access: StaffAccess;
  item: WorkspaceItem;
  escalate: boolean;
  close: () => void;
  done: (message: string) => void;
};

export default function WorkspaceDialog({
  access,
  item,
  escalate,
  close,
  done,
}: Props) {
  const { kind, id, revision } = item;
  const appeal = kind === 'appeal';
  const can = (permission: string) =>
    item.canModerate &&
    (access.rank === 4 || access.permissions.includes(permission));
  const options = sanctions.filter(([permission]) => can(permission));
  const [action, setAction] = useState('');
  const [sanction, setSanction] = useState('');
  const [duration, setDuration] = useState('60');
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const client = useQueryClient();
  const { key } = useAdminQueries();
  const refresh = () => client.invalidateQueries({ queryKey: key });
  const permanent = sanction === 'banPermanent';
  const timed =
    sanction === 'mute' || sanction === 'banTemporary' || action === 'shorten';
  const hide = action === 'hide';
  const title = escalate
    ? 'Передать дело'
    : appeal
      ? 'Рассмотреть апелляцию'
      : 'Рассмотреть жалобу';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (stale || submitting.current) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const value = (field: string) => String(data.get(field) ?? '').trim();
    const text = value('text');
    if (
      !text ||
      (hide && !value('publicReason')) ||
      (sanction && !value('reason'))
    )
      return setError('Заполните все обязательные поля.');
    const term = timed ? parseDuration(data, duration, false) : undefined;
    if (typeof term === 'string') return setError(term);
    const durationMinutes =
      term && 'durationMinutes' in term ? term.durationMinutes : undefined;
    submitting.current = true;
    setBusy(true);
    try {
      if (escalate) {
        await adminEscalate({
          body: { kind, id, revision, reason: text },
          throwOnError: true,
        });
      } else if (
        appeal &&
        (action === 'reverse' || action === 'uphold' || action === 'shorten')
      ) {
        await adminAppealReview({
          path: { appealId: id },
          body: { action, revision, reply: text, durationMinutes },
          throwOnError: true,
        });
      } else if (
        !appeal &&
        (action === 'dismiss' || action === 'resolve' || action === 'hide')
      ) {
        const penalty: AdminSanction | undefined = sanction
          ? {
              action:
                sanction === 'warn' || sanction === 'mute' ? sanction : 'ban',
              reason: value('reason'),
              authorId: item.authorId,
              expectedRole: item.authorRole,
              revision,
              durationMinutes,
              permanent: permanent || undefined,
            }
          : undefined;
        await adminReportDecide({
          path: { reportId: id },
          throwOnError: true,
          body: {
            action,
            note: text,
            publicReason: hide ? value('publicReason') : undefined,
            sanction: penalty,
            password: permanent ? String(data.get('password')) : undefined,
          },
        });
      } else return setError('Выберите решение.');
      if (!escalate) invalidateForum(client);
      await refresh();
      done(
        escalate
          ? 'Дело передано главному администратору'
          : appeal
            ? 'Ответ на апелляцию отправлен'
            : 'Решение по жалобе сохранено',
      );
    } catch (failure) {
      if (
        [
          'admin_forbidden',
          'admin_state_changed',
          'admin_protected_account',
        ].includes(errorCode(failure))
      ) {
        setStale(true);
        void refresh();
      }
      setError(saveError(failure));
    } finally {
      const password = form.elements.namedItem('password');
      if (password instanceof HTMLInputElement) password.value = '';
      setBusy(false);
      submitting.current = false;
    }
  }

  return (
    <AdminModal title={title} busy={busy} close={close}>
      <form
        onSubmit={submit}
        onChange={() => {
          if (!stale) setError('');
        }}
      >
        <fieldset
          disabled={busy || stale}
          className='grid min-w-0 gap-4 text-sm'
        >
          <p className='font-medium wrap-anywhere'>
            {appeal ? 'Апелляция' : 'Жалоба'} №{id} · @{item.author}
            <br />
            {item.title}
          </p>
          {escalate ? (
            <p className='text-slate-300'>
              Дело останется открытым. Дальнейшее решение примет главный
              администратор.
            </p>
          ) : (
            <label className='grid gap-2'>
              Решение
              <select
                className={selectStyle}
                required
                value={action}
                onChange={(event) => {
                  setAction(event.target.value);
                  setSanction('');
                }}
              >
                <option value=''>Выберите решение</option>
                {appeal ? (
                  <>
                    <option value='uphold'>Оставить в силе</option>
                    <option value='reverse'>
                      {item.decisionActive
                        ? 'Отменить решение'
                        : 'Признать решение ошибочным'}
                    </option>
                    {item.decisionActive &&
                      (item.subject === 'ban' || item.subject === 'mute') && (
                        <option value='shorten'>Сократить срок</option>
                      )}
                  </>
                ) : (
                  <>
                    <option value='dismiss'>Отклонить жалобу</option>
                    <option value='resolve'>Подтвердить без скрытия</option>
                    {can('hide') && (
                      <option value='hide'>
                        Скрыть{' '}
                        {item.subject === 'comment' ? 'комментарий' : 'пост'}
                      </option>
                    )}
                  </>
                )}
              </select>
            </label>
          )}
          <label>
            {escalate
              ? 'Причина передачи'
              : appeal
                ? 'Ответ автору'
                : 'Внутренняя причина решения'}
            <textarea
              name='text'
              maxLength={1000}
              rows={3}
              className={inputStyle}
              required
            />
          </label>
          {hide && (
            <label>
              Причина скрытия для автора
              <textarea
                name='publicReason'
                maxLength={1000}
                rows={2}
                className={inputStyle}
                required
              />
              <span className='text-xs text-slate-300'>
                Связанные жалобы на этот материал также закроются.
              </span>
            </label>
          )}
          {(hide || action === 'resolve') && options.length > 0 && (
            <label className='grid gap-2'>
              Мера в отношении автора
              <select
                className={selectStyle}
                value={sanction}
                onChange={(event) => setSanction(event.target.value)}
              >
                <option value=''>Без наказания</option>
                {options.map(([code, label]) => (
                  <option key={code} value={code}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {sanction && (
            <label>
              Причина наказания для автора
              <textarea
                name='reason'
                maxLength={1000}
                rows={2}
                className={inputStyle}
                required
              />
            </label>
          )}
          {timed && (
            <SanctionDuration
              action='mute'
              busy={busy}
              duration={duration}
              setDuration={setDuration}
            />
          )}
          {permanent && (
            <>
              <label className='flex gap-2 text-rose-200'>
                <input type='checkbox' required />
                Подтверждаю бессрочную блокировку @{item.author}
              </label>
              <label>
                Ваш текущий пароль
                <input
                  className={inputStyle}
                  required
                  type='password'
                  name='password'
                  autoComplete='current-password'
                />
              </label>
            </>
          )}
          {error && (
            <p role='alert' className='text-rose-300'>
              {error}
            </p>
          )}
        </fieldset>
        <div className='mt-5 flex flex-wrap justify-end gap-2'>
          <button
            type='button'
            className={softButton}
            disabled={busy}
            onClick={close}
          >
            Отмена
          </button>
          <button
            type='submit'
            disabled={busy || stale}
            className={primaryButton}
          >
            {busy
              ? 'Сохранение…'
              : escalate
                ? 'Передать дело'
                : sanction
                  ? 'Подтвердить оба действия'
                  : 'Сохранить решение'}
          </button>
        </div>
      </form>
    </AdminModal>
  );
}
