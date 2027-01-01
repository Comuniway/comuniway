import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, expect, it, vi } from 'vitest';

import { admin, dialog, mount, ok, server } from './adminTestUtils';

import type { StaffAccess, SupportTicket } from '@/shared/api/generated';

const now = '2026-03-01T12:15:00Z';
const ticket: SupportTicket = {
  id: 14,
  requesterId: 21,
  requester: 'Alice',
  subject: 'Не загружается обложка',
  revision: 3,
  status: 'new',
  priority: 'high',
  category: 'technical',
  createdAt: now,
  updatedAt: now,
  dueAt: now,
  escalated: false,
  overdue: true,
};
const specialist: StaffAccess = {
  roleName: 'Поддержка',
  rank: 1,
  permissions: ['supportTechnical'],
  categoryIds: [],
  allCategories: false,
};
const thread = {
  ticket,
  messages: [
    {
      id: 2,
      author: 'Alice',
      body: 'Ошибка загрузки',
      imageIds: [],
      private: false,
      staff: false,
      createdAt: now,
    },
  ],
  reviewers: [{ id: 4, name: 'Test' }],
  events: [],
};
const queue = admin + '/support';
beforeEach(() => {
  server.use(
    http.get(queue, () => HttpResponse.json({ total: 1, items: [ticket] })),
    http.get(queue + '/14', () => HttpResponse.json(thread)),
    http.get(queue + '/templates', () =>
      HttpResponse.json({
        items: [
          { id: 3, revision: 4, title: 'Приветствие', body: 'Здравствуйте!' },
        ],
      }),
    ),
  );
});
it('collapses navigation groups and closes the mobile menu after changing views', async () => {
  const user = mount();
  const menu = await screen.findByRole('button', { name: 'Меню управления' });
  await user.click(menu);
  expect(menu).toHaveAttribute('aria-expanded', 'true');
  await user.click(screen.getByRole('button', { name: 'Система' }));
  const group = screen.getByRole('button', { name: 'Поддержка' });
  expect(group).toHaveAttribute('aria-expanded', 'false');
  await user.click(group);
  expect(group).toHaveAttribute('aria-expanded', 'true');
  await user.click(screen.getByRole('button', { name: 'Все обращения' }));
  expect(menu).toHaveAttribute('aria-expanded', 'false');
  expect(screen.getByRole('button', { name: 'Все обращения' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

async function open(tab = 'Все обращения', staff = false) {
  const user = staff ? mount('member', specialist) : mount();
  if (!staff) {
    await user.click(await screen.findByRole('button', { name: 'Система' }));
    await user.click(await screen.findByRole('button', { name: 'Поддержка' }));
  }
  await user.click(await screen.findByRole('button', { name: tab }));
  return user;
}
async function inspect(staff = false) {
  const user = await open('Все обращения', staff);
  await user.click(
    await screen.findByRole('button', { name: /Не загружается обложка/ }),
  );
  await screen.findByText('Ошибка загрузки');
  return user;
}

it('limits assignments and category filters to the delegated support view', async () => {
  const find = vi.fn();
  server.use(
    http.get(queue, ({ request }) => {
      find(Object.fromEntries(new URL(request.url).searchParams));
      return HttpResponse.json({ total: 1, items: [ticket] });
    }),
  );
  const user = await open('Мои обращения', true);
  expect(await screen.findByText(/Просрочено/)).toBeVisible();
  expect(
    screen.queryByRole('option', { name: 'Жалоба на сотрудника' }),
  ).toBeNull();
  expect(
    screen.queryByRole('button', { name: 'Статистика поддержки' }),
  ).toBeNull();
  await user.selectOptions(
    screen.getByLabelText('Категория обращения'),
    'technical',
  );
  await user.click(screen.getByLabelText('Просроченные'));
  await user.type(screen.getByRole('searchbox'), 'Alice');
  await waitFor(() =>
    expect(find).toHaveBeenLastCalledWith(
      expect.objectContaining({
        q: 'Alice',
        overdue: 'true',
        category: 'technical',
        assigneeId: '-1',
      }),
    ),
  );
});

it('keeps internal notes separate from replies and sends a template only after confirmation', async () => {
  const save = vi.fn();
  server.use(
    http.post(queue + '/14', async ({ request }) => {
      save(await request.json());
      return ok();
    }),
  );
  const user = await inspect();
  await user.click(screen.getByRole('button', { name: 'Внутренняя заметка' }));
  await user.type(
    screen.getByLabelText('Текст внутренней заметки'),
    'Приватно',
  );
  await user.click(screen.getByRole('button', { name: 'Ответ участнику' }));
  expect(screen.getByLabelText('Текст ответа')).toHaveValue('');
  await user.selectOptions(
    await screen.findByLabelText('Вставить шаблон'),
    '3',
  );
  expect(save).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Отправить ответ' }));
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith({
      revision: 3,
      action: 'reply',
      body: 'Здравствуйте!',
      imageIds: [],
    }),
  );
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Внутренняя заметка' }),
    ).toBeEnabled(),
  );
  await user.click(screen.getByRole('button', { name: 'Внутренняя заметка' }));
  expect(screen.getByLabelText('Текст внутренней заметки')).toHaveValue(
    'Приватно',
  );
  await user.click(screen.getByRole('button', { name: 'Сохранить заметку' }));
  await waitFor(() =>
    expect(save).toHaveBeenLastCalledWith({
      revision: 3,
      action: 'note',
      body: 'Приватно',
      imageIds: [],
    }),
  );
});

it('escalates with a reason and returns to the available cases', async () => {
  const save = vi.fn();
  server.use(
    http.post(queue + '/14', async ({ request }) => {
      save(await request.json());
      return ok();
    }),
  );
  const user = await inspect(true);
  await user.click(screen.getByText('Передать главному администратору'));
  expect(
    screen.getByRole('button', { name: 'Передать обращение' }),
  ).toBeDisabled();
  await user.type(screen.getByLabelText('Причина передачи'), 'Проверка');
  await user.click(screen.getByRole('button', { name: 'Передать обращение' }));
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith({
      action: 'escalate',
      revision: 3,
      body: 'Проверка',
    }),
  );
  expect(await screen.findByRole('searchbox')).toBeVisible();
});

it('prevents replying to a stale conversation without reviewing the latest message', async () => {
  let changed = false;
  server.use(
    http.get(queue + '/14', () =>
      HttpResponse.json({
        ...thread,
        ticket: { ...ticket, revision: changed ? 4 : 3 },
      }),
    ),
    http.post(queue + '/14', () => {
      changed = true;
      return HttpResponse.json(
        { message: 'admin_state_changed' },
        { status: 409 },
      );
    }),
  );
  const user = await inspect();
  await user.type(screen.getByLabelText('Текст ответа'), 'Проверяем');
  const submit = screen.getByRole('button', { name: 'Отправить ответ' });
  await user.click(submit);
  expect(
    await screen.findByRole('button', { name: 'Я проверил изменения' }),
  ).toBeVisible();
  expect(submit).toBeDisabled();
  expect(screen.getByLabelText('Текст ответа')).toHaveValue('Проверяем');
});

it('uses the creation period and displays per-staff response metrics', async () => {
  const requestDays = vi.fn();
  server.use(
    http.get(queue + '/stats', ({ request }) => {
      requestDays(new URL(request.url).searchParams.get('days'));
      return HttpResponse.json({
        total: 4,
        averageFirstMinutes: 100,
        averageResolutionMinutes: 240,
        overdue: 2,
        averageRating: 4,
        ratings: 2,
        categories: [{ category: 'technical', count: 4 }],
        staff: [
          {
            userId: 8,
            name: 'Marina',
            assigned: 4,
            resolved: 3,
            overdue: 2,
            ratings: 2,
            averageRating: 4,
          },
        ],
      });
    }),
  );
  const user = await open('Статистика поддержки');
  expect(await screen.findByText('@Marina')).toBeVisible();
  expect(screen.getByText('1 ч 40 мин')).toBeVisible();
  expect(screen.getByText('Техническая проблема')).toBeVisible();
  expect(requestDays).toHaveBeenLastCalledWith('30');
  for (const value of ['1', '7', '90', '365']) {
    await user.selectOptions(screen.getByLabelText('Период статистики'), value);
    await waitFor(() => expect(requestDays).toHaveBeenLastCalledWith(value));
  }
  expect(screen.getByText(/за последние 365 дней по UTC/)).toBeVisible();
});

it('saves versioned template changes', async () => {
  const save = vi.fn();
  server.use(
    http.put(queue + '/templates', async ({ request }) => {
      save(await request.json());
      return ok();
    }),
  );
  const user = await open('Шаблоны ответов');
  await user.click(
    await screen.findByRole('button', { name: 'Изменить шаблон Приветствие' }),
  );
  await user.type(dialog().getByLabelText('Текст ответа'), ' Спасибо.');
  await user.click(dialog().getByRole('button', { name: 'Сохранить шаблон' }));
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith({
      id: 3,
      revision: 4,
      title: 'Приветствие',
      body: 'Здравствуйте! Спасибо.',
    }),
  );
});
