import { fireEvent, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, expect, it, vi } from 'vitest';

import {
  admin,
  confirmAction,
  dialog,
  mount,
  ok,
  server,
} from './adminTestUtils';

import type { StaffTeam } from '@/shared/api/generated';

const now = '2026-03-01T12:15:00Z';
const role = {
  id: 3,
  rank: 3,
  permissions: ['reports', 'hide', 'filters'],
  revision: 4,
  name: 'Старший',
  preset: true,
};
const member = {
  userId: 12,
  name: 'Lisa',
  online: true,
  avatarUrl: '',
  roleId: role.id,
  rank: role.rank,
  roleName: role.name,
  permissions: role.permissions,
  allCategories: false,
  categoryIds: [5],
  grantedAt: now,
  grantedBy: 'Owner',
  suspended: false,
  revision: 7,
  active: true,
};
const team: StaffTeam = {
  roles: [role],
  members: [
    {
      ...member,
      userId: 4,
      name: 'Owner',
      roleId: 0,
      rank: 4,
      allCategories: true,
    },
    member,
  ],
  history: [
    {
      id: 7,
      userId: 12,
      subject: 'Lisa',
      actor: 'Owner',
      action: 'grant',
      detail: 'Дизайн',
      reason: 'Запуск раздела',
      createdAt: now,
    },
  ],
};
beforeEach(() => {
  server.use(
    http.get(admin + '/staff', () => HttpResponse.json(team)),
    http.get(admin + '/staff/quality', () =>
      HttpResponse.json({
        items: [
          {
            userId: 12,
            reviewed: 13,
            recentCases: 7,
            recentTemporaryBans: 2,
            recentPermanentBans: 0,
            averageMinutes: 15,
            overdue: 1,
            sanctions: 3,
            appealed: 4,
            reversed: 1,
            mistakenHides: 1,
            lastActivity: now,
          },
        ],
        alerts: [{ userId: 12, message: 'Частые отмены', createdAt: now }],
      }),
    ),
  );
});

async function open(view = 'Модераторы') {
  const user = mount();
  await user.click(await screen.findByRole('button', { name: view }));
  return user;
}

async function confirm(user: ReturnType<typeof mount>, action: string) {
  await user.type(dialog().getByLabelText('Причина изменения'), 'Отпуск');
  await user.type(
    dialog().getByLabelText('Ваш текущий пароль'),
    'test-password',
  );
  await user.click(dialog().getByRole('button', { name: action }));
  await confirmAction(user);
}

it('shows decisions, warnings and audit entries without exposing self edits or global rights to a scoped member', async () => {
  const user = await open();
  expect(await screen.findByText(/Частые отмены/)).toBeVisible();
  expect(screen.getByText('25% (1 из 4)')).toBeVisible();
  expect(screen.getByText('15 мин')).toBeVisible();
  expect(screen.queryByText('Настройка фильтров')).not.toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: /Изменить доступ.*Owner/ }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByText('История изменений'));
  expect(screen.getByText('Запуск раздела')).toBeVisible();
});

it('creates a scoped grant only after choosing the member, sections and role', async () => {
  const save = vi.fn();
  server.use(
    http.post(admin + '/users/search', () =>
      HttpResponse.json({
        total: 2,
        items: [
          { id: 4, username: 'Owner', role: 'superAdmin' },
          { id: 9, username: 'Max', role: 'member' },
        ],
      }),
    ),
    http.put(admin + '/staff/grants', async ({ request }) => {
      save(await request.json());
      return ok();
    }),
  );
  const user = await open();
  await user.click(
    await screen.findByRole('button', { name: 'Назначить модератора' }),
  );
  await user.type(dialog().getByRole('searchbox'), 'Max');
  expect(
    await dialog().findByRole('button', { name: /@Owner/ }),
  ).toBeDisabled();
  await user.click(dialog().getByRole('button', { name: /@Max/ }));
  await user.selectOptions(dialog().getByRole('combobox'), '3');
  expect(
    dialog().getByRole('button', { name: 'Сохранить доступ' }),
  ).toBeDisabled();
  await user.click(dialog().getByRole('checkbox', { name: 'Дизайн' }));
  await user.click(
    dialog().getByRole('checkbox', { name: 'Общее обсуждение' }),
  );
  expect(dialog().queryByText('Настройка фильтров')).not.toBeInTheDocument();
  const until = dialog().getByLabelText(/Доступ до/);
  fireEvent.change(until, { target: { value: '2001-01-02T14:00' } });
  expect(
    dialog().getByRole('button', { name: 'Сохранить доступ' }),
  ).toBeDisabled();
  fireEvent.change(until, { target: { value: '2099-01-02T14:00' } });
  await confirm(user, 'Сохранить доступ');
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith({
      userId: 9,
      roleId: 3,
      roleRevision: 4,
      revision: 0,
      allCategories: false,
      categoryIds: [5, 0],
      expiresAt: new Date('2099-01-02T14:00').toISOString(),
      suspended: false,
      password: 'test-password',
      reason: 'Отпуск',
    }),
  );
});

it('does not retry or overwrite a concurrent grant change on revoke', async () => {
  const save = vi.fn();
  server.use(
    http.put(admin + '/staff/grants', async ({ request }) => {
      save(await request.json());
      return HttpResponse.json(
        { message: 'admin_state_changed' },
        { status: 409 },
      );
    }),
  );
  const user = await open();
  await user.click(
    await screen.findByRole('button', { name: /Отозвать права.*Lisa/ }),
  );
  await confirm(user, 'Отозвать права');
  expect(
    await dialog().findByText(/Проверьте обновлённый список/),
  ).toBeVisible();
  expect(
    dialog().getByRole('button', { name: 'Отозвать права' }),
  ).toBeDisabled();
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({
      userId: 12,
      roleId: 0,
      roleRevision: 0,
      revision: 7,
      categoryIds: [],
    }),
  );
});

it('clears an invalid password and suspends the grant without editing the account', async () => {
  const save = vi.fn();
  server.use(
    http.put(admin + '/staff/grants', async ({ request }) => {
      save(await request.json());
      return save.mock.calls.length === 1
        ? HttpResponse.json(
            { message: 'admin_wrong_password' },
            { status: 403 },
          )
        : ok();
    }),
  );
  const user = await open();
  await user.click(
    await screen.findByRole('button', { name: /Изменить доступ.*Lisa/ }),
  );
  await user.click(dialog().getByLabelText(/Приостановить полномочия/));
  await confirm(user, 'Сохранить доступ');
  expect(
    await dialog().findByText('Неверный пароль администратора.'),
  ).toBeVisible();
  const field = dialog().getByLabelText('Ваш текущий пароль');
  expect(field).toHaveValue('');
  await user.type(field, 'second-password');
  await user.click(dialog().getByRole('button', { name: 'Сохранить доступ' }));
  await confirmAction(user);
  await waitFor(() =>
    expect(save).toHaveBeenLastCalledWith(
      expect.objectContaining({
        userId: 12,
        roleRevision: 4,
        revision: 7,
        suspended: true,
        password: 'second-password',
      }),
    ),
  );
});

it('drops elevated permissions on downgrade and protects preset roles', async () => {
  const save = vi.fn();
  server.use(
    http.put(admin + '/staff/roles', async ({ request }) => {
      save(await request.json());
      return ok();
    }),
  );
  const user = await open('Роли и права');
  await user.click(
    await screen.findByRole('button', { name: /Изменить роль Старший/ }),
  );
  expect(
    dialog().getByRole('checkbox', { name: 'Настройка фильтров' }),
  ).toBeChecked();
  await user.selectOptions(dialog().getByRole('combobox'), '1');
  expect(
    dialog().getByRole('checkbox', { name: 'Настройка фильтров' }),
  ).toBeDisabled();
  expect(
    dialog().getByRole('checkbox', { name: 'Разбор жалоб' }),
  ).toBeChecked();
  expect(
    screen.queryByRole('button', { name: /Удалить роль/ }),
  ).not.toBeInTheDocument();
  await confirm(user, 'Сохранить роль');
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 3,
        revision: 4,
        rank: 1,
        permissions: ['reports', 'hide'],
      }),
    ),
  );
});

it('allows a support-only role without any forum rights or section grants', async () => {
  const support = {
    ...role,
    id: 8,
    rank: 1,
    name: 'Поддержка',
    permissions: ['supportAccount'],
  };
  const saveRole = vi.fn();
  const saveGrant = vi.fn();
  server.use(
    http.get(admin + '/staff', () =>
      HttpResponse.json({ ...team, roles: [role, support] }),
    ),
    http.put(admin + '/staff/roles', async ({ request }) => {
      saveRole(await request.json());
      return ok();
    }),
    http.put(admin + '/staff/grants', async ({ request }) => {
      saveGrant(await request.json());
      return ok();
    }),
  );
  const user = await open('Роли и права');
  await user.click(await screen.findByRole('button', { name: 'Создать роль' }));
  await user.type(dialog().getByLabelText('Название роли'), 'Справка');
  await user.click(dialog().getByLabelText('Разбор жалоб'));
  expect(dialog().getByLabelText('Муты')).toBeDisabled();
  expect(
    dialog().getByRole('button', { name: 'Сохранить роль' }),
  ).toBeDisabled();
  await user.click(dialog().getByLabelText(/Поддержка · Аккаунт/));
  await confirm(user, 'Сохранить роль');
  await waitFor(() =>
    expect(saveRole).toHaveBeenCalledWith(
      expect.objectContaining({ permissions: ['supportAccount'] }),
    ),
  );
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
  );
  await user.click(screen.getByRole('button', { name: 'Модераторы' }));
  await user.click(
    await screen.findByRole('button', { name: /Изменить доступ.*Lisa/ }),
  );
  await user.selectOptions(dialog().getByRole('combobox'), '8');
  expect(dialog().queryByText('Разделы форума')).not.toBeInTheDocument();
  await confirm(user, 'Сохранить доступ');
  await waitFor(() =>
    expect(saveGrant).toHaveBeenCalledWith(
      expect.objectContaining({
        roleId: 8,
        allCategories: false,
        categoryIds: [],
      }),
    ),
  );
});
it('filters the staff list and preserves the selected member while inspecting their access', async () => {
  const user = await open();
  const field = await screen.findByRole('searchbox', {
    name: 'Найти модератора',
  });
  await user.type(field, '@Own');
  expect(screen.getByRole('heading', { name: 'Owner' })).toBeVisible();
  expect(
    screen.queryByRole('button', { name: /Изменить доступ/ }),
  ).not.toBeInTheDocument();
  await user.clear(field);
  await user.click(screen.getByRole('button', { name: /^На паузе/ }));
  expect(
    screen.getByText('Нет сотрудников с такими параметрами.'),
  ).toBeVisible();
  await user.click(screen.getByRole('button', { name: /^Действующие/ }));
  await user.click(screen.getByRole('button', { name: /^Права модератора$/ }));
  expect(
    screen.getByRole('heading', { name: 'Полномочия · @Lisa' }),
  ).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'История ролей' }));
  expect(screen.getByText('Запуск раздела')).toBeVisible();
});

it('inspects scoped role conditions and shows only differences without mutating grants', async () => {
  const user = await open('Роли и права');
  const filter = await screen.findByRole('switch', { name: 'Только различия' });
  const label = /Старший · Разбирать жалобы · Доступно/;
  expect(screen.getByRole('button', { name: label })).toBeVisible();
  await user.click(filter);
  expect(filter).toBeChecked();
  expect(screen.queryByRole('button', { name: label })).not.toBeInTheDocument();
  await user.click(
    screen.getByRole('button', {
      name: /Старший · Настраивать фильтры · С условиями/,
    }),
  );
  expect(screen.getByText(/Требуется доступ ко всем разделам/)).toBeVisible();
  expect(
    screen.queryByRole('button', { name: 'Изменить роль Суперадмин' }),
  ).not.toBeInTheDocument();
  await user.click(
    screen.getByRole('button', { name: 'Подробнее о правилах' }),
  );
  expect(screen.getByText('Суперадмина назначают разработчики')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'К матрице прав' }));
  expect(
    screen.getByRole('heading', { name: 'Сравнение ролей' }),
  ).toBeVisible();
});
it('confirms the pause shortcut with a reason and the current account and role revisions', async () => {
  const save = vi.fn();
  server.use(
    http.put(admin + '/staff/grants', async ({ request }) => {
      save(await request.json());
      return ok();
    }),
  );
  const user = await open();
  await user.click(
    await screen.findByRole('button', { name: /Приостановить доступ.*Lisa/ }),
  );
  await user.click(
    dialog().getByRole('radio', { name: /попросил о перерыве/ }),
  );
  expect(save).not.toHaveBeenCalled();
  await user.type(
    dialog().getByLabelText('Ваш текущий пароль'),
    'test-password',
  );
  await user.click(dialog().getByRole('button', { name: 'Приостановить' }));
  await confirmAction(user);
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 12,
        roleId: 3,
        roleRevision: 4,
        revision: 7,
        categoryIds: [5],
        suspended: true,
        reason: 'Сотрудник попросил о перерыве до возвращения в команду.',
      }),
    ),
  );
});
