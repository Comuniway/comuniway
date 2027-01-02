import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { expect, it } from 'vitest';

import { admin, mount, ok, server } from './adminTestUtils';

const security = new URL('/api/auth/security', admin).href;
const state = {
  enabled: true,
  mandatory: true,
  remaining: 9,
  adminSeconds: 900,
  confirmSeconds: 0,
  sessions: [{ handle: '00000000-0000-4000-8000-000000000022', current: true }],
  events: [],
};

it('до подключения обязательной 2FA панель не запрашивает сводку и не показывает журнал', async () => {
  let calls = 0;
  server.use(
    http.get(security, () =>
      HttpResponse.json({
        ...state,
        enabled: false,
        adminSeconds: 0,
        sessions: [],
      }),
    ),
    http.get(admin + '/overview', () => {
      calls++;
      return HttpResponse.json({});
    }),
    http.get(admin + '/security', () => {
      calls++;
      return HttpResponse.json({});
    }),
  );
  mount();
  expect(
    await screen.findByRole('button', { name: 'Получить QR-код' }),
  ).toBeEnabled();
  expect(
    screen.queryByRole('navigation', { name: 'Управление форумом' }),
  ).not.toBeInTheDocument();
  expect(calls).toBe(0);
});

it('после простоя ждёт подтверждения и проверяет срок с сервера до показа панели', async () => {
  let unlocked = false;
  server.use(
    http.get(security, () =>
      HttpResponse.json({
        ...state,
        adminSeconds: unlocked ? 900 : 0,
        confirmSeconds: unlocked ? 180 : 0,
      }),
    ),
    http.post(security + '/confirm', async ({ request }) => {
      const data = await request.json();
      unlocked =
        JSON.stringify(data) ===
        JSON.stringify({ password: 'fixture', code: '123456' });
      return unlocked
        ? ok()
        : HttpResponse.json({ message: 'mfa_invalid' }, { status: 403 });
    }),
  );
  const user = mount();
  await screen.findByText(/Время доступа к панели истекло/);
  expect(
    screen.queryByRole('navigation', { name: 'Управление форумом' }),
  ).not.toBeInTheDocument();
  await user.type(screen.getByLabelText('Текущий пароль'), 'fixture');
  const code = screen.getByLabelText('Код приложения или резервный код');
  await user.type(code, '000000');
  await user.click(screen.getByRole('button', { name: 'Подтвердить доступ' }));
  await screen.findByText(/уже использован/);
  expect(code).toHaveValue('');
  await user.type(code, '123456');
  await user.click(screen.getByRole('button', { name: 'Подтвердить доступ' }));
  expect(
    await screen.findByRole('navigation', { name: 'Управление форумом' }),
  ).toBeVisible();
});

it('отображает изменения прав, позволяет фильтровать журнал и оставляет сигналы для ручной проверки', async () => {
  const queries: URLSearchParams[] = [];
  const at = '2027-01-01T10:00:00Z';
  server.use(
    http.get(admin + '/security', ({ request }) => {
      queries.push(new URL(request.url).searchParams);
      return HttpResponse.json({
        at,
        since: at,
        admins: 2,
        protectedAdmins: 1,
        integrity: {
          archived: 5,
          pending: 1,
          problems: 2,
          checkedAt: at,
          head: 'a'.repeat(64),
        },
        total: 1,
        series: [{ at, success: 4, failures: 8, limited: 1 }],
        alerts: [{ kind: 'repeated', count: 5, at, subject: 'reader' }],
        events: [
          {
            id: 15,
            at,
            subject: 'reader',
            actor: 'editor',
            kind: 'forum_role',
            operation: 'StaffGrantPut',
            level: 'high',
            network: '',
            device: '',
            previous: '{"role":"member"}',
            following: '{"role":"moderator"}',
          },
        ],
      });
    }),
  );
  const user = mount();
  await user.click(await screen.findByRole('button', { name: 'Безопасность' }));
  expect(await screen.findByText('Только наблюдение')).toBeVisible();
  expect(screen.getByText(/Не менее пяти ошибок/)).toBeVisible();
  await user.click(screen.getByText('Изменения прав · @editor'));
  expect(screen.getByText('Роль — Участник')).toBeVisible();
  expect(screen.getByText('Роль — Модератор')).toBeVisible();
  await user.selectOptions(
    screen.getByLabelText('Фильтр событий'),
    'permissions',
  );
  await waitFor(() => expect(queries.at(-1)?.get('group')).toBe('permissions'));
  expect(queries.at(-1)?.get('page')).toBe('1');
  expect(await screen.findByText(/Нарушена целостность/)).toBeVisible();
  await user.click(screen.getByText('Ручная сверка и экспорт'));
  expect(screen.getByText('5:' + 'a'.repeat(64))).toBeVisible();
  await user.type(screen.getByLabelText('Администратор'), '@editor');
  await user.type(screen.getByLabelText('Операция'), 'StaffGrantPut');
  await user.selectOptions(screen.getByLabelText('Важность'), 'high');
  await user.click(screen.getByRole('button', { name: 'Применить' }));
  await waitFor(() => expect(queries.at(-1)?.get('actor')).toBe('editor'));
  expect(queries.at(-1)?.get('level')).toBe('high');
  expect(queries.at(-1)?.get('operation')).toBe('StaffGrantPut');
  await user.click(await screen.findByRole('button', { name: 'Сбросить' }));
  await waitFor(() => expect(queries.at(-1)?.get('actor')).toBeNull());
  expect(queries.at(-1)?.get('group')).toBe('all');
});
