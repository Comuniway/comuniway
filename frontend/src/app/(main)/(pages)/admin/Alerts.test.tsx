import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { expect, it, vi } from 'vitest';

import { admin, mount, ok, server } from './adminTestUtils';

import type { AdminAlert, AdminAlertSettings } from '@/shared/api/generated';

const settings: AdminAlertSettings = {
  revision: 0,
  urgent: true,
  appeal: true,
  assignment: true,
  overdue: true,
  spike: true,
  disk: true,
};
const item: AdminAlert = {
  kind: 'urgent',
  receipt: { key: 'urgent:post:37:1', version: '78:high' },
  title: 'Спорное обсуждение',
  caseKey: 'post:37:1',
  count: 3,
  read: false,
  at: '2026-02-01T10:00:00Z',
};

async function openFeed() {
  const user = mount();
  await user.click(
    await screen.findByRole('button', {
      name: /Уведомления администрации · новых 1/,
    }),
  );
  return user;
}

it('opens a grouped reminder and acknowledges only the visible version', async () => {
  const mark = vi.fn();
  server.use(
    http.get(admin + '/alerts', () =>
      HttpResponse.json({
        total: 1,
        items: [{ ...item, read: !!mark.mock.calls.length }],
        settings,
        unread: mark.mock.calls.length ? 0 : 1,
      }),
    ),
    http.post(admin + '/alerts/read', async ({ request }) => {
      mark(await request.json());
      return ok();
    }),
  );
  const user = await openFeed();
  expect(
    await screen.findByText(/Спорное обсуждение · Открытых жалоб 3/),
  ).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Прочитано' }));
  await waitFor(() => expect(mark).toHaveBeenCalledWith(item.receipt));
  expect(await screen.findByText(/Непрочитанных 0/)).toBeInTheDocument();
  expect(screen.getByText(/Спорное обсуждение/)).toBeVisible();
});

it('navigates from the bell to just the matching case', async () => {
  const desk = vi.fn();
  server.use(
    http.get(admin + '/alerts', () =>
      HttpResponse.json({ total: 1, items: [item], settings, unread: 1 }),
    ),
    http.get(admin + '/desk', ({ request }) => {
      desk(new URL(request.url).searchParams.get('caseKey'));
      return HttpResponse.json({
        total: 0,
        items: [],
        admins: [],
        viewerId: 4,
        deadlines: { critical: 1, high: 6, medium: 24, low: 72, revision: 1 },
      });
    }),
  );
  const user = await openFeed();
  await user.click(await screen.findByRole('button', { name: 'К обращению' }));
  await waitFor(() => expect(desk).toHaveBeenCalledWith(item.caseKey));
  expect(screen.getByRole('button', { name: 'Очередь' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

it('saves only personal settings and refreshes the bell', async () => {
  const save = vi.fn();
  server.use(
    http.get(admin + '/alerts', () =>
      HttpResponse.json(
        save.mock.calls.length
          ? {
              total: 0,
              items: [],
              settings: { ...settings, urgent: false, revision: 1 },
              unread: 0,
            }
          : { total: 1, items: [item], settings, unread: 1 },
      ),
    ),
    http.put(admin + '/alerts/preferences', async ({ request }) => {
      save(await request.json());
      return ok();
    }),
  );
  const user = await openFeed();
  await user.click(
    await screen.findByRole('button', { name: 'Настроить уведомления' }),
  );
  await user.click(screen.getByRole('checkbox', { name: 'Срочные жалобы' }));
  await user.click(screen.getByRole('button', { name: 'Сохранить настройки' }));
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith({ ...settings, urgent: false }),
  );
  expect(
    await screen.findByText('Активных уведомлений нет'),
  ).toBeInTheDocument();
  expect(
    await screen.findByText('Настройки уведомлений сохранены'),
  ).toBeInTheDocument();
});

it('does not request alert data without permission', async () => {
  const run = vi.fn(() =>
    HttpResponse.json({ items: [], settings, total: 0, unread: 0 }),
  );
  server.use(http.get(admin + '/alerts', run));
  mount('moderator');
  await screen.findByText(/доступен только главному/);
  expect(run).not.toHaveBeenCalled();
});

it('ведёт из пассивного предупреждения к показателям сервера', async () => {
  server.use(
    http.get(admin + '/alerts', () =>
      HttpResponse.json({
        total: 1,
        unread: 1,
        settings,
        items: [
          {
            ...item,
            caseKey: undefined,
            kind: 'server',
            title: 'Пропущены замеры',
          },
        ],
      }),
    ),
  );
  const user = await openFeed();
  await user.click(await screen.findByRole('button', { name: 'К серверу' }));
  expect(await screen.findByRole('button', { name: 'Сервер' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});
