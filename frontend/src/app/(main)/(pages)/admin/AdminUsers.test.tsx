import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import {
  admin,
  confirmAction,
  dialog,
  mount,
  ok,
  report,
  server,
} from './adminTestUtils';

import type { AdminUser } from '@/shared/api/generated';
import { restrictionMessage } from '@/shared/lib/helpers/accountRestriction';

const sample: AdminUser = {
  id: 7,
  username: 'author',
  displayName: 'Мария',
  role: 'member',
  email: 'author@example.com',
  postCount: 4,
  commentCount: 8,
  pendingReports: 1,
  reviewedReports: 2,
  revision: 12,
  sessionCount: 2,
  createdAt: '2026-03-01T10:00:00Z',
  lastActivity: '2026-03-20T10:00:00Z',
};
const actions = admin + '/users/7/actions';
const search = admin + '/users/search';
const details = admin + '/users/7';
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const confirm = (name: string) => dialog().getByRole('button', { name });
const reason = () => dialog().getByLabelText('Причина решения');

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

function fixtures(account: AdminUser = sample) {
  server.use(
    http.post(search, () => HttpResponse.json({ total: 1, items: [account] })),
    http.get(admin + '/users/' + account.id, () =>
      HttpResponse.json({ total: 0, account, history: [] }),
    ),
  );
}
async function openCard() {
  const user = mount();
  await user.click(await screen.findByRole('button', { name: /Пользователи/ }));
  await user.click(
    await screen.findByRole('button', { name: 'Открыть карточку @author' }),
  );
  await screen.findByRole('region', { name: 'Карточка пользователя' });
  return user;
}

it('keeps the search term in the body and combines it with role and status filters', async () => {
  const requests = vi.fn();
  server.use(
    http.post(search, async ({ request }) => {
      requests(request.url, await request.json());
      return HttpResponse.json({ total: 0, items: [] });
    }),
  );
  const user = mount();
  await user.click(await screen.findByRole('button', { name: /Пользователи/ }));
  await user.type(
    screen.getByRole('textbox', { name: /Поиск по имени/ }),
    sample.email,
  );
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Роль' }),
    'member',
  );
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Состояние' }),
    'ban',
  );
  await screen.findByText('Пользователи не найдены');
  await waitFor(() =>
    expect(requests).toHaveBeenLastCalledWith(
      expect.stringContaining('?page=1&limit=6'),
      { search: sample.email, role: 'member', status: 'ban', withCounts: true },
    ),
  );
  expect(requests.mock.calls.every(([url]) => !url.includes('author'))).toBe(
    true,
  );
  await user.click(button('Сбросить фильтры'));
  await waitFor(() =>
    expect(requests).toHaveBeenLastCalledWith(expect.any(String), {
      withCounts: true,
    }),
  );
});

it('opens the first card beside the directory and sends scoped filters to the server', async () => {
  const requests = vi.fn();
  const other = { ...sample, id: 8, username: 'other', displayName: 'Анна' };
  fixtures();
  server.use(
    http.post(search, async ({ request }) => {
      requests(await request.json());
      return HttpResponse.json({
        items: [sample, other],
        total: 14,
        counts: { all: 14, online: 9, members: 12, restricted: 3, rude: 1 },
      });
    }),
    http.get(admin + '/users/8', () =>
      HttpResponse.json({ account: other, total: 0, history: [] }),
    ),
  );
  const user = mount();
  await user.click(await screen.findByRole('button', { name: /Пользователи/ }));
  await screen.findByRole('region', { name: 'Карточка пользователя' });
  expect(button('Открыть карточку @author')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await user.click(button('Открыть карточку @other'));
  await screen.findByRole('heading', { name: 'Анна' });
  expect(button('Открыть карточку @author')).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await user.click(button(/^В сети\s*9$/));
  await waitFor(() =>
    expect(requests).toHaveBeenLastCalledWith({
      scope: 'online',
      withCounts: true,
    }),
  );
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Сортировка' }),
    'name',
  );
  await waitFor(() =>
    expect(requests).toHaveBeenLastCalledWith({
      scope: 'online',
      order: 'name',
      withCounts: true,
    }),
  );
  await user.click(
    await screen.findByRole('button', { name: /^Ограничения\s*3$/ }),
  );
  await waitFor(() =>
    expect(requests).toHaveBeenLastCalledWith({
      scope: 'restricted',
      withCounts: true,
    }),
  );
  await user.click(button('Команда'));
  await waitFor(() =>
    expect(requests).toHaveBeenLastCalledWith({
      scope: 'team',
      withCounts: true,
    }),
  );
});

it('opens only account actions in the user history and navigates to the selected account', async () => {
  fixtures();
  const scope = vi.fn();
  server.use(
    http.get(admin + '/journal', ({ request }) => {
      scope(new URL(request.url).searchParams.get('scope'));
      return HttpResponse.json({
        total: 1,
        items: [
          {
            id: 'account-11',
            actor: 'owner',
            actorId: 4,
            scope: 'accounts',
            subject: 'profile',
            targetId: 7,
            label: 'author',
            action: 'warn',
            at: sample.lastActivity,
          },
        ],
      });
    }),
  );
  const user = mount();
  await user.click(await screen.findByRole('button', { name: /Пользователи/ }));
  await user.click(button('История действий'));
  await user.click(
    await screen.findByRole('button', { name: /Предупреждение/ }),
  );
  expect(scope).toHaveBeenCalledWith('accounts');
  await screen.findByRole('region', { name: 'Карточка пользователя' });
  expect(screen.getByRole('textbox', { name: /Поиск по имени/ })).toHaveValue(
    '#7',
  );
});

it('opens an author by ID from the report and returns to the queue', async () => {
  fixtures();
  server.use(
    http.get(admin + '/reports', () =>
      HttpResponse.json({ items: [report], total: 1 }),
    ),
  );
  const user = mount();
  await user.click(await screen.findByRole('button', { name: /Жалобы/ }));
  await user.click(
    await screen.findByRole('button', { name: 'Открыть карточку @author' }),
  );
  await user.click(
    await screen.findByRole('button', { name: /История участника/ }),
  );
  expect(await screen.findByText(sample.email)).toBeInTheDocument();
  await user.click(button('К жалобам'));
  expect(
    await screen.findByRole('button', { name: 'Скрыть пост' }),
  ).toBeInTheDocument();
});

it.each([
  { id: 4, role: 'superAdmin' },
  { id: 7, role: 'superAdmin' },
] as const)(
  'protects the current administrator and peers, ID $id',
  async (v) => {
    fixtures({ ...sample, ...v });
    await openCard();
    expect(screen.queryByRole('button', { name: 'Заблокировать' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Изменить роль' })).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Завершить сеансы' }),
    ).toBeNull();
  },
);

it.each([
  [
    'Предупредить',
    'Отправить предупреждение',
    'warn',
    'Предупреждение отправлено',
  ],
  ['Завершить сеансы', 'Завершить сеансы', 'logout', 'Все сеансы завершены'],
  ['Снять мут', 'Снять мут', 'unmute', 'Мут снят'],
] as const)(
  'sends a single %s decision and refreshes the account',
  async (open, submit, action, result) => {
    const account = {
      ...sample,
      mute: { id: 11, reason: 'Флуд', expiresAt: '2031-12-30T12:15:00Z' },
    };
    fixtures(account);
    const send = vi.fn();
    server.use(
      http.post(actions, async ({ request }) => {
        send(await request.json());
        return ok();
      }),
      http.get(details, () =>
        HttpResponse.json({
          account: send.mock.calls.length
            ? {
                ...account,
                revision: 13,
                mute: action === 'unmute' ? undefined : account.mute,
                sessionCount: action === 'logout' ? 0 : account.sessionCount,
              }
            : account,
          total: send.mock.calls.length,
          history: send.mock.calls.length
            ? [
                {
                  id: 13,
                  action,
                  reason: 'Проверено',
                  actor: 'owner',
                  actorId: 4,
                  endedSessions: action === 'logout' ? 2 : 0,
                  createdAt: '2026-03-20T11:00:00Z',
                },
              ]
            : [],
        }),
      ),
    );
    const user = await openCard();
    await user.click(button('Проверить меру'));
    await user.click(button(open));
    expect(
      dialog().getByText(
        action === 'logout' ? /только суперадмины/ : /Участник увидит причину/,
      ),
    ).toBeInTheDocument();
    await user.type(reason(), 'Проверено');
    await user.click(confirm(submit));
    await screen.findByText(result, { selector: 'p' });
    expect(screen.getByText(result, { selector: 'p' })).toHaveAttribute(
      'role',
      'status',
    );
    expect(send).toHaveBeenCalledExactlyOnceWith({
      action,
      reason: 'Проверено',
      expectedRole: 'member',
      revision: 12,
      ...(action === 'unmute' ? { restrictionId: 11 } : {}),
    });
    if (action === 'unmute') expect(button('Назначить мут')).toBeEnabled();
    if (action === 'logout') expect(button('Завершить сеансы')).toBeDisabled();
    await user.click(button('К карточке участника'));
    await user.click(button(/История участника/));
    await screen.findByText('Проверено');
  },
);

it('requires a reason and converts a custom mute duration into minutes', async () => {
  fixtures();
  const send = vi.fn();
  server.use(
    http.post(actions, async ({ request }) => {
      send(await request.json());
      return ok();
    }),
  );
  const user = await openCard();
  await user.click(button('Принять меры'));
  await user.click(button('Назначить мут'));
  await user.click(confirm('Назначить мут'));
  expect(dialog().getByRole('alert')).toHaveTextContent('Укажите причину');
  expect(send).not.toHaveBeenCalled();
  await user.selectOptions(
    dialog().getByRole('combobox', { name: 'Срок' }),
    'custom',
  );
  const amount = dialog().getByRole('spinbutton', { name: 'Длительность' });
  await user.clear(amount);
  await user.type(amount, '3');
  await user.selectOptions(dialog().getByLabelText('Единица времени'), '60');
  await user.type(reason(), '  Флуд  ');
  await user.click(confirm('Назначить мут'));
  await screen.findByText('Публикации ограничены');
  expect(send).toHaveBeenCalledExactlyOnceWith({
    action: 'mute',
    durationMinutes: 180,
    reason: 'Флуд',
    expectedRole: 'member',
    revision: 12,
  });
});

it('requires extra confirmation for permanent bans and defaults to 24 hours', async () => {
  fixtures();
  const send = vi.fn();
  server.use(
    http.post(actions, async ({ request }) => {
      send(await request.json());
      return ok();
    }),
  );
  const user = await openCard();
  await user.click(button('Принять меры'));
  await user.click(button('Заблокировать'));
  const duration = dialog().getByRole('combobox', { name: 'Срок' });
  expect(duration).toHaveValue('1440');
  await user.selectOptions(duration, 'permanent');
  await user.type(reason(), 'Спам');
  await user.click(confirm('Заблокировать'));
  expect(send).not.toHaveBeenCalled();
  expect(dialog().getByRole('alert')).toHaveTextContent('Подтвердите');
  await user.click(dialog().getByRole('checkbox'));
  await user.click(confirm('Заблокировать'));
  expect(send).not.toHaveBeenCalled();
  await user.type(dialog().getByLabelText('Ваш пароль'), 'test-password');
  await user.click(confirm('Заблокировать'));
  await confirmAction(user);
  await screen.findByText('Аккаунт заблокирован');
  expect(send).toHaveBeenCalledExactlyOnceWith({
    action: 'ban',
    permanent: true,
    currentPassword: 'test-password',
    reason: 'Спам',
    expectedRole: 'member',
    revision: 12,
  });
});

it('never offers superAdmin and clears an incorrect confirmation password', async () => {
  fixtures();
  server.use(
    http.post(actions, () =>
      HttpResponse.json({ message: 'admin_wrong_password' }, { status: 403 }),
    ),
  );
  const user = await openCard();
  await user.click(button('Изменить роль'));
  expect(dialog().queryByRole('option', { name: 'Суперадмин' })).toBeNull();
  await user.selectOptions(dialog().getByRole('combobox'), 'moderator');
  await user.type(reason(), 'Обновление роли');
  const password = dialog().getByLabelText('Ваш пароль');
  await user.type(password, 'incorrect');
  await user.click(confirm('Изменить роль'));
  await confirmAction(user);
  expect(await screen.findByRole('alert')).toHaveTextContent('Неверный пароль');
  expect(password).toHaveValue('');
  expect(reason()).toHaveValue('Обновление роли');
});

it('identifies a specific ban and refuses to repeat a stale decision', async () => {
  fixtures({ ...sample, ban: { id: 5, reason: 'Нарушение' }, sessionCount: 0 });
  const send = vi.fn();
  server.use(
    http.post(actions, async ({ request }) => {
      send(await request.json());
      return HttpResponse.json(
        { message: 'admin_state_changed' },
        { status: 409 },
      );
    }),
  );
  const user = await openCard();
  await user.click(button('Проверить меру'));
  expect(button('Завершить сеансы')).toBeDisabled();
  await user.click(button('Разблокировать'));
  await user.type(reason(), 'Ошибка');
  await user.click(confirm('Разблокировать'));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Данные уже изменились',
  );
  expect(dialog().queryByRole('button', { name: 'Разблокировать' })).toBeNull();
  expect(send).toHaveBeenCalledExactlyOnceWith({
    action: 'unban',
    restrictionId: 5,
    reason: 'Ошибка',
    expectedRole: 'member',
    revision: 12,
  });
});

it('hides the currently open account when access is revoked', async () => {
  fixtures();
  const user = await openCard();
  await user.click(button(/История участника/));
  expect(await screen.findByText(sample.email)).toBeInTheDocument();
  server.use(
    http.get(details, () =>
      HttpResponse.json({ message: 'admin_forbidden' }, { status: 403 }),
    ),
  );
  await user.click(button('Обновить данные'));
  expect(await screen.findByRole('alert')).toHaveTextContent('нет прав');
  expect(screen.queryByText(sample.email)).toBeNull();
});

it('shows reasons for a mute or ban without exposing generic server messages', () => {
  expect(restrictionMessage({ kind: 'ban', reason: 'Спам' })).toMatch(
    /бессрочно.*Спам/,
  );
  expect(
    restrictionMessage({
      kind: 'mute',
      reason: 'Флуд',
      expiresAt: '2031-12-30T12:15:00Z',
    }),
  ).toMatch(/ограничена до .*2031.*Флуд/);
  expect(
    restrictionMessage({ message: 'internal server error' }),
  ).toBeUndefined();
});
