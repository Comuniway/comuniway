import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { expect, it, vi } from 'vitest';

import {
  admin,
  categories,
  dialog,
  mount,
  ok,
  report,
  server,
} from './adminTestUtils';
import Desk, { type DeskFilter } from './Desk';

import { ViewerIdContext } from '@/entities/session';

import type {
  AdminAppeal,
  AdminDeskPage,
  AdminSignal,
  DeskCase,
} from '@/shared/api/generated';

const at = '2026-02-01T10:00:00Z';
const item: DeskCase = {
  caseKey: 'post:93:1',
  revision: '2:1',
  kind: 'post',
  targetId: 93,
  title: 'Выбор комплектующих',
  author: 'writer',
  authorId: 10,
  categoryId: 0,
  priority: 'critical',
  recommended: 'high',
  openedAt: at,
  dueAt: '2026-02-01T11:00:00Z',
  overdue: true,
  sources: [
    { source: 'report', id: 24, at, detail: 'Спам' },
    { source: 'report', id: 35, at, detail: 'Нарушение' },
    { source: 'report', id: 12, at, detail: 'Реклама' },
    { source: 'signal', id: 24, at, detail: 'Подозрительная ссылка' },
  ],
  history: [
    {
      actor: 'second',
      action: 'desk_note',
      at,
      note: 'Нужно изучить переписку',
    },
  ],
};
const endpoint = admin + '/desk';
function page(record: DeskCase): AdminDeskPage {
  return {
    total: 1,
    items: [record],
    viewerId: 4,
    admins: [
      { id: 4, name: 'first' },
      { id: 9, name: 'second' },
      { id: 10, name: 'writer' },
    ],
    deadlines: { critical: 1, high: 6, medium: 24, low: 72, revision: 7 },
  };
}
async function show(record = item, initial?: DeskFilter) {
  const queries: URLSearchParams[] = [];
  const data = page(record);
  server.use(
    http.get(endpoint, ({ request }) => {
      queries.push(new URL(request.url).searchParams);
      return HttpResponse.json(data);
    }),
  );
  const notify = vi.fn();
  const openSource = vi.fn();
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ViewerIdContext.Provider value='4'>
        <Desk
          categories={categories}
          notify={notify}
          openSource={openSource}
          initial={initial}
        />
      </ViewerIdContext.Provider>
    </QueryClientProvider>,
  );
  await screen.findByRole('heading', { name: record.title });
  return { user, queries, openSource, notify };
}

it('сохраняет тип каждого основания при одинаковых номерах и открывает конкретное обращение', async () => {
  const { user, queries, openSource } = await show(item, {
    caseKey: item.caseKey,
  });
  expect(queries[0].get('caseKey')).toBe(item.caseKey);
  expect(screen.getByText('Оснований · 4')).toBeVisible();
  expect(screen.getByText(/Просрочено/)).toBeVisible();
  await user.click(
    screen.getByRole('button', { name: 'Открыть · Жалоба №24' }),
  );
  await user.click(screen.getByText('Другие основания · 1'));
  await user.click(
    screen.getByRole('button', { name: 'Открыть · Сигнал №24' }),
  );
  expect(openSource.mock.calls).toEqual([
    ['report', 24],
    ['signal', 24],
  ]);
  await user.click(screen.getByText(/История работы/));
  expect(screen.getByText('Нужно изучить переписку')).toBeVisible();
  await user.click(
    screen.getByRole('button', { name: 'Показать всю очередь' }),
  );
  await waitFor(() => expect(queries.at(-1)?.get('caseKey')).toBeNull());
});

it('фильтрует на сервере, отличает общий раздел от всех и снимает ограничения', async () => {
  const { user, queries } = await show(item, {
    source: 'report',
    status: 'mine',
  });
  expect(queries[0].get('source')).toBe('report');
  expect(queries[0].get('assigneeId')).toBe('-1');
  await user.selectOptions(screen.getByLabelText('Раздел форума'), '0');
  await user.selectOptions(screen.getByLabelText('Тип обращения'), 'signal');
  await user.selectOptions(screen.getByLabelText('Приоритет'), 'critical');
  await user.selectOptions(
    screen.getByLabelText('Статус обращения'),
    'overdue',
  );
  await user.type(screen.getByRole('searchbox'), ' writer ');
  await waitFor(() =>
    expect(Object.fromEntries(queries.at(-1)!)).toMatchObject({
      categoryId: '0',
      source: 'signal',
      priority: 'critical',
      status: 'overdue',
      q: 'writer',
      assigneeId: '-1',
      page: '1',
    }),
  );
  await user.click(screen.getByRole('button', { name: 'Сбросить фильтры' }));
  await waitFor(() =>
    expect(Object.fromEntries(queries.at(-1)!)).toEqual({
      page: '1',
      limit: '10',
    }),
  );
});

it('берёт карточку в работу с версией и обновляет очередь', async () => {
  let body: unknown;
  server.use(
    http.post(endpoint + '/action', async ({ request }) => {
      body = await request.json();
      return ok();
    }),
  );
  const { user, queries, notify } = await show();
  await user.click(screen.getByRole('button', { name: 'Взять в работу' }));
  await waitFor(() =>
    expect(notify).toHaveBeenCalledWith('Карточка у вас в работе'),
  );
  expect(queries).toHaveLength(2);
  expect(body).toEqual({
    action: 'assign',
    caseKey: item.caseKey,
    revision: item.revision,
    assigneeId: 4,
  });
});

it('передаёт карточку другому администратору и не предлагает её автору', async () => {
  let body: unknown;
  server.use(
    http.post(endpoint + '/action', async ({ request }) => {
      body = await request.json();
      return ok();
    }),
  );
  const { user } = await show({ ...item, assigneeId: 4, assignee: 'first' });
  expect(screen.getByText('У вас в работе')).toBeVisible();
  await user.click(
    screen.getByRole('button', { name: 'Сменить ответственного' }),
  );
  expect(dialog().queryByRole('option', { name: '@writer' })).toBeNull();
  expect(dialog().queryByRole('option', { name: '@first' })).toBeNull();
  await user.selectOptions(dialog().getByLabelText('Ответственный'), '9');
  await user.type(
    dialog().getByLabelText('Комментарий (необязательно)'),
    ' Проверь детали ',
  );
  await user.click(dialog().getByRole('button', { name: 'Сохранить' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(body).toEqual({
    action: 'assign',
    assigneeId: 9,
    note: 'Проверь детали',
    revision: item.revision,
    caseKey: item.caseKey,
  });
});

it('оставляет комментарий внутренним и отклоняет пробелы', async () => {
  let body: unknown;
  server.use(
    http.post(endpoint + '/action', async ({ request }) => {
      body = await request.json();
      return ok();
    }),
  );
  const { user } = await show();
  await user.click(screen.getByRole('button', { name: 'Комментировать' }));
  const input = dialog().getByLabelText('Комментарий');
  await user.type(input, '   ');
  await user.click(
    dialog().getByRole('button', { name: 'Добавить комментарий' }),
  );
  expect(dialog().getByRole('alert')).toHaveTextContent('Введите текст');
  expect(body).toBeUndefined();
  await user.type(input, 'Проверено');
  await user.click(
    dialog().getByRole('button', { name: 'Добавить комментарий' }),
  );
  await waitFor(() =>
    expect(body).toEqual({
      action: 'note',
      caseKey: item.caseKey,
      revision: item.revision,
      note: 'Проверено',
    }),
  );
});

it('после конфликта не позволяет повторно отправить устаревший приоритет', async () => {
  let body: unknown;
  server.use(
    http.post(endpoint + '/action', async ({ request }) => {
      body = await request.json();
      return HttpResponse.json(
        { message: 'admin_state_changed' },
        { status: 409 },
      );
    }),
  );
  const { user } = await show();
  await user.click(screen.getByRole('button', { name: 'Изменить приоритет' }));
  await user.selectOptions(
    dialog().getByLabelText('Новый приоритет'),
    'medium',
  );
  expect(dialog().getByText(/Новый срок/)).toHaveAttribute(
    'datetime',
    '2026-02-02T10:00:00.000Z',
  );
  await user.click(dialog().getByRole('button', { name: 'Сохранить' }));
  expect(await dialog().findByRole('alert')).toHaveTextContent(
    'Данные уже изменились',
  );
  expect(body).toEqual({
    action: 'priority',
    caseKey: item.caseKey,
    revision: item.revision,
    priority: 'medium',
  });
  expect(dialog().queryByRole('button', { name: 'Сохранить' })).toBeNull();
});

it('проверяет порядок сроков и сохраняет только изменённую конфигурацию с версией', async () => {
  let body: unknown;
  server.use(
    http.put(endpoint + '/deadlines', async ({ request }) => {
      body = await request.json();
      return ok();
    }),
  );
  const { user } = await show();
  await user.click(screen.getByRole('button', { name: 'Сроки рассмотрения' }));
  await user.click(dialog().getByRole('button', { name: 'Сохранить' }));
  expect(dialog().getByRole('alert')).toHaveTextContent('Сроки не изменились.');
  expect(body).toBeUndefined();
  const input = dialog().getByLabelText('Высокий');
  await user.clear(input);
  await user.type(input, '25');
  await user.click(dialog().getByRole('button', { name: 'Сохранить' }));
  expect(dialog().getByRole('alert')).toHaveTextContent(
    'более высокого приоритета',
  );
  expect(body).toBeUndefined();
  await user.clear(input);
  await user.type(input, '5');
  await user.click(dialog().getByRole('button', { name: 'Сохранить' }));
  await waitFor(() =>
    expect(body).toEqual({
      critical: 1,
      high: 5,
      medium: 24,
      low: 72,
      revision: 7,
    }),
  );
});

it('переходит к нужной апелляции и может вернуть её в общую очередь', async () => {
  let body: unknown;
  server.use(
    http.post(endpoint + '/action', async ({ request }) => {
      body = await request.json();
      return ok();
    }),
  );
  const { user, openSource } = await show({
    ...item,
    kind: 'appeal',
    categoryId: undefined,
    targetId: 14,
    caseKey: 'appeal:14:902',
    assigneeId: 9,
    assignee: 'second',
    sources: [
      { source: 'appeal', id: 14, at, detail: 'Прошу вернуть публикацию' },
    ],
  });
  await user.click(
    screen.getByRole('button', { name: 'Открыть · Апелляция №14' }),
  );
  expect(openSource).toHaveBeenCalledWith('appeal', 14);
  await user.click(
    screen.getByRole('button', { name: 'Сменить ответственного' }),
  );
  await user.selectOptions(dialog().getByLabelText('Ответственный'), '0');
  await user.click(dialog().getByRole('button', { name: 'Сохранить' }));
  await waitFor(() =>
    expect(body).toEqual({
      caseKey: 'appeal:14:902',
      revision: item.revision,
      action: 'assign',
      assigneeId: 0,
    }),
  );
});

const focusedSignal: AdminSignal = {
  id: 9,
  status: 'pending',
  policyVersion: 3,
  detectedAt: at,
  item: {
    id: 93,
    postId: 93,
    kind: 'post',
    title: item.title,
    author: item.author,
    authorId: item.authorId,
    revision: 1,
    excerpt: 'Реклама',
    available: true,
    hidden: false,
    parentHidden: false,
    createdAt: at,
  },
  matches: [
    {
      code: 'suspiciousLink',
      action: 'block',
      detail: 'Подозрительная ссылка',
    },
  ],
};
const focusedAppeal: AdminAppeal = {
  appeal: {
    id: 45,
    status: 'new',
    createdAt: at,
    message: 'Пересмотрите решение',
  },
  decision: {
    id: 22,
    kind: 'warn',
    state: 'active',
    reason: 'Спам',
    createdAt: at,
  },
  author: item.author,
  authorId: item.authorId,
  decidedBy: 'second',
  internalNote: '',
  revision: 1,
};

it.each([
  {
    source: 'report',
    label: 'Жалоба',
    path: '/reports',
    id: report.id,
    row: report,
    action: 'Принять меры',
  },
  {
    source: 'signal',
    label: 'Сигнал',
    path: '/automod/signals',
    id: focusedSignal.id,
    row: focusedSignal,
    action: 'Ложное срабатывание',
  },
  {
    source: 'appeal',
    label: 'Апелляция',
    path: '/appeals',
    id: focusedAppeal.appeal.id,
    row: focusedAppeal,
    action: 'Принять решение',
  },
] as const)(
  'открывает одно основание ($label) в админке и возвращается с тем же фильтром',
  async ({ source, label, path, id, row, action }) => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const record = page({
      ...item,
      sources: [{ source, id, at, detail: 'На рассмотрении' }],
    });
    const queries: URLSearchParams[] = [];
    server.use(
      http.get(endpoint, () => HttpResponse.json(record)),
      http.get(admin + path, ({ request }) => {
        queries.push(new URL(request.url).searchParams);
        return HttpResponse.json({ total: 1, items: [row] });
      }),
    );
    const user = mount();
    await user.click(await screen.findByRole('button', { name: 'Система' }));
    await user.click(await screen.findByRole('button', { name: 'Очередь' }));
    await user.selectOptions(
      await screen.findByLabelText('Приоритет'),
      'critical',
    );
    await user.click(
      await screen.findByRole('button', {
        name: 'Открыть · ' + label + ' №' + id,
      }),
    );
    expect(await screen.findByRole('button', { name: action })).toBeVisible();
    expect(queries[0].get('sourceId')).toBe(String(id));
    if (source === 'signal')
      expect(screen.getByText('Только наблюдение')).toBeVisible();
    await user.click(screen.getByRole('button', { name: /К очереди/ }));
    expect(
      await screen.findByRole('heading', { name: item.title }),
    ).toBeVisible();
    expect(screen.getByLabelText('Приоритет')).toHaveValue('critical');
  },
);

it('не даёт администратору назначить или изменить собственную карточку', async () => {
  await show({ ...item, authorId: 4 });
  expect(
    screen.getByText(/должен рассмотреть другой суперадмин/),
  ).toBeVisible();
  expect(
    screen.queryByRole('button', {
      name: /Взять в работу|Комментировать|Изменить приоритет|Назначить/,
    }),
  ).toBeNull();
});
