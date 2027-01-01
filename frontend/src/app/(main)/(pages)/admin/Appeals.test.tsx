import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { expect, it } from 'vitest';

import { admin, dialog, mount, ok, server } from './adminTestUtils';

import type { AdminAppeal, AdminTemplate } from '@/shared/api/generated';

const now = '2026-01-03T08:30:00Z';
const item: AdminAppeal = {
  appeal: {
    id: 5,
    status: 'new',
    createdAt: now,
    message: 'Прошу вернуть публикацию',
  },
  decision: {
    id: 12,
    kind: 'comment',
    itemId: 88,
    createdAt: now,
    state: 'active',
    reason: 'Правила раздела',
    excerpt: 'Текст ответа',
  },
  authorId: 7,
  author: 'reader',
  decidedBy: 'admin1',
  revision: 4,
  internalNote: 'Заметка для коллег',
  privateReason: 'Внутреннее решение',
};
const template: AdminTemplate = {
  id: 3,
  revision: 6,
  name: 'Исправление',
  body: 'Мы пересмотрели решение.',
};
const list = admin + '/appeals';
const templates = admin + '/templates';

async function open(record: AdminAppeal = item) {
  const queries: URLSearchParams[] = [];
  server.use(
    http.get(list, ({ request }) => {
      queries.push(new URL(request.url).searchParams);
      return HttpResponse.json({ total: 1, items: [record] });
    }),
    http.get(templates, () => HttpResponse.json({ items: [template] })),
  );
  const user = mount();
  await user.click(await screen.findByRole('button', { name: 'Система' }));
  await user.click(await screen.findByRole('button', { name: /Апелляции/ }));
  await screen.findByText(item.appeal.message);
  return { user, queries };
}

it('фильтрует открытые апелляции и отделяет служебный текст от ответа участнику', async () => {
  let body: unknown;
  server.use(
    http.put(list + '/5', async ({ request }) => {
      body = await request.json();
      return ok();
    }),
  );
  const { user, queries } = await open();
  expect(queries[0].get('status')).toBe('open');
  await user.selectOptions(screen.getByLabelText('Вид решения'), 'comment');
  await waitFor(() => expect(queries.at(-1)?.get('kind')).toBe('comment'));
  await user.selectOptions(screen.getByLabelText('Статус апелляции'), 'new');
  await waitFor(() => expect(queries.at(-1)?.get('status')).toBe('new'));
  await user.click(
    await screen.findByRole('button', { name: 'Принять решение' }),
  );
  expect(dialog().queryByText(item.internalNote)).toBeNull();
  expect(dialog().queryByRole('option', { name: 'Сократить срок' })).toBeNull();
  await user.selectOptions(
    dialog().getByLabelText('Результат рассмотрения'),
    'reverse',
  );
  const reply = dialog().getByLabelText('Ответ участнику');
  expect(reply).toHaveValue('');
  await user.click(dialog().getByRole('button', { name: 'Вставить шаблон' }));
  await user.selectOptions(
    await dialog().findByLabelText('Шаблон сообщения'),
    '3',
  );
  expect(reply).toHaveValue(template.body);
  await user.type(reply, ' Ответ восстановлен.');
  await user.click(
    dialog().getByRole('button', { name: 'Сохранить и отправить' }),
  );
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(body).toEqual({
    revision: 4,
    action: 'reverse',
    reply: template.body + ' Ответ восстановлен.',
  });
});

it('не отправляет заметку как личное сообщение и блокирует повтор при конфликте', async () => {
  let body: unknown;
  server.use(
    http.put(list + '/5', async ({ request }) => {
      body = await request.json();
      return HttpResponse.json(
        { message: 'admin_state_changed' },
        { status: 409 },
      );
    }),
  );
  const { user } = await open();
  await user.click(screen.getByRole('button', { name: 'Изменить заметку' }));
  const note = dialog().getByLabelText('Заметка для суперадминов');
  expect(note).toHaveValue(item.internalNote);
  await user.clear(note);
  await user.type(note, 'Проверено');
  await user.click(dialog().getByRole('button', { name: 'Сохранить заметку' }));
  expect(await dialog().findByRole('alert')).toHaveTextContent(
    'Данные уже изменились',
  );
  expect(body).toEqual({ revision: 4, action: 'note', note: 'Проверено' });
  expect(
    dialog().queryByRole('button', { name: 'Сохранить заметку' }),
  ).toBeNull();
});

it('позволяет сократить бессрочную блокировку до конечного срока', async () => {
  let body: unknown;
  server.use(
    http.put(list + '/5', async ({ request }) => {
      body = await request.json();
      return ok();
    }),
  );
  const { user } = await open({
    ...item,
    decision: {
      id: 42,
      kind: 'ban',
      state: 'active',
      reason: 'Спам',
      createdAt: now,
    },
  });
  await user.click(screen.getByRole('button', { name: 'Принять решение' }));
  await user.selectOptions(
    dialog().getByLabelText('Результат рассмотрения'),
    'shorten',
  );
  expect(dialog().queryByRole('option', { name: 'Бессрочно' })).toBeNull();
  await user.selectOptions(dialog().getByLabelText('Срок'), '1440');
  await user.type(
    dialog().getByLabelText('Ответ участнику'),
    'Срок пересмотрен',
  );
  await user.click(
    dialog().getByRole('button', { name: 'Сохранить и отправить' }),
  );
  await waitFor(() =>
    expect(body).toEqual({
      revision: 4,
      action: 'shorten',
      durationMinutes: 1440,
      reply: 'Срок пересмотрен',
    }),
  );
});

it('редактирует шаблон с проверкой версии и показывает статистику решений', async () => {
  let body: unknown;
  server.use(
    http.put(templates + '/3', async ({ request }) => {
      body = {
        revision: new URL(request.url).searchParams.get('revision'),
        ...((await request.json()) as object),
      };
      return ok();
    }),
    http.get(admin + '/automod/stats', () =>
      HttpResponse.json({
        since: now,
        reports: 0,
        bans: 0,
        mutes: 0,
        warnings: 0,
        hidden: 0,
        restored: 0,
        signals: 0,
        matches: 0,
        pending: 0,
        confirmed: 0,
        falsePositives: 0,
        rules: [],
        appeals: {
          submitted: 3,
          reviewed: 3,
          approved: 1,
          reviewedSanctions: 3,
          reversedSanctions: 1,
          repeatViolations: 2,
          averageSeconds: 5700,
        },
      }),
    ),
  );
  const { user } = await open();
  await user.click(screen.getByRole('button', { name: 'Шаблоны решений' }));
  await user.click(
    await screen.findByRole('button', { name: /Изменить шаблон/ }),
  );
  const content = dialog().getByLabelText('Текст сообщения');
  await user.clear(content);
  await user.type(content, 'Новый ответ');
  await user.click(dialog().getByRole('button', { name: 'Сохранить шаблон' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(body).toEqual({
    revision: '6',
    body: 'Новый ответ',
    name: template.name,
  });
  await user.click(screen.getByRole('button', { name: 'Статистика' }));
  expect(await screen.findByText('33%')).toBeVisible();
  expect(screen.getByText('1 ч 35 мин.')).toBeVisible();
});
