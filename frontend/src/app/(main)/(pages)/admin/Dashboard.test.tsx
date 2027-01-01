import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { expect, it, vi } from 'vitest';

import { admin, mount, report, server } from './adminTestUtils';
import Dashboard from './Dashboard';

import { ViewerIdContext } from '@/entities/session';

import type { AdminDashboard } from '@/shared/api/generated';

const now = '2026-03-08T11:25:00Z';
const counts = {
  registrations: 3,
  active: 5,
  posts: 7,
  comments: 29,
  signals: 2,
};
const prior = { ...counts, posts: 9, comments: 12 };
const summary: AdminDashboard = {
  since: '2026-03-02T00:00:00Z',
  until: now,
  previousSince: '2026-02-23T00:00:00Z',
  previousUntil: '2026-03-01T11:25:00Z',
  current: counts,
  previous: prior,
  series: [counts],
  comparison: [prior],
  pendingAppeals: 4,
  pendingReports: 12,
  latest: [
    {
      id: 'desk-1',
      actor: 'admin',
      action: 'move',
      label: 'Переезд темы',
      at: now,
    },
  ],
};

function setup(failure = false) {
  const navigate = vi.fn();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const requests: URLSearchParams[] = [];
  server.use(
    http.get(admin + '/dashboard', ({ request }) => {
      const period = new URL(request.url).searchParams.get('period');
      return HttpResponse.json({
        ...summary,
        ...(failure ? {} : { diskTotal: 100, diskAvailable: 15 }),
        current: period === 'today' ? { ...counts, comments: 17 } : counts,
      });
    }),
    http.get(admin + '/dashboard/details', ({ request }) => {
      const query = new URL(request.url).searchParams;
      requests.push(query);
      return HttpResponse.json({
        total: 11,
        items: [
          {
            id: 98,
            author: 'alice',
            label: 'Пример ' + query.get('metric') + ' ' + query.get('page'),
            at: now,
          },
        ],
      });
    }),
  );
  render(
    <QueryClientProvider client={client}>
      <ViewerIdContext.Provider value='4'>
        <Dashboard navigate={navigate} />
      </ViewerIdContext.Provider>
    </QueryClientProvider>,
  );
  return { navigate, requests, user: userEvent.setup() };
}

it('открывает обзор при входе и переходит к ожидающим жалобам', async () => {
  const filter = vi.fn();
  server.use(
    http.get(admin + '/reports', ({ request }) => {
      filter(new URL(request.url).searchParams.get('queue'));
      return HttpResponse.json({ total: 1, items: [report] });
    }),
  );
  const user = mount();
  expect(await screen.findByRole('button', { name: 'Обзор' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await user.click(
    await screen.findByRole('button', { name: /Открытые жалобы/ }),
  );
  expect(await screen.findByText(report.reason)).toBeInTheDocument();
  expect(filter).toHaveBeenCalledWith('pending');
});

it('сравнивает равные интервалы и раскрывает доступную таблицу динамики', async () => {
  const { user, requests } = setup();
  const posts = await screen.findByRole('button', { name: /Публикации/ });
  await user.click(posts);
  expect(posts).toHaveTextContent('-2 · было 9');
  expect(posts).toHaveAttribute('aria-pressed', 'true');
  await user.click(screen.getByText('Данные графика'));
  const table = within(screen.getByRole('table'));
  expect(table.getByText('7')).toBeInTheDocument();
  expect(table.getByText(/23.02 · 9/)).toBeInTheDocument();
  await user.click(screen.getByRole('checkbox', { name: 'Сравнить периоды' }));
  expect(table.queryByText('Предыдущий период')).not.toBeInTheDocument();
  expect(posts).not.toHaveTextContent('было');
  expect(requests).toHaveLength(1);
});

it('фильтрует подробности по показателю и периоду и сбрасывает номер страницы', async () => {
  const { user, requests } = setup();
  await user.click(await screen.findByRole('button', { name: /Комментарии/ }));
  await screen.findByText(/Пример comments 1/);
  expect(requests[0].get('period')).toBe('week');
  await user.click(screen.getByRole('button', { name: 'Следующая страница' }));
  await screen.findByText(/Пример comments 2/);
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Период обзора' }),
    'today',
  );
  await screen.findByText(/Пример comments 1/);
  expect(requests.at(-1)?.get('period')).toBe('today');
  expect(screen.getByRole('button', { name: /Комментарии/ })).toHaveTextContent(
    '17',
  );
  expect(
    screen.getByRole('heading', { name: 'Комментарии по часам' }),
  ).toBeInTheDocument();
  for (const [title, metric] of [
    ['Регистрации', 'registrations'],
    ['Активные участники', 'active'],
    ['Новые посты', 'posts'],
    ['Сигналы фильтров', 'signals'],
  ]) {
    await user.click(
      within(screen.getByRole('region', { name: 'Подробности' })).getByRole(
        'button',
        { name: new RegExp(title) },
      ),
    );
    await screen.findByText(new RegExp('Пример ' + metric + ' 1'));
  }
  expect(requests).toHaveLength(7);
});

it('показывает предупреждение о диске и открывает связанные разделы', async () => {
  const { user, navigate } = setup();
  expect(await screen.findByRole('meter')).toHaveAttribute(
    'aria-valuenow',
    '85',
  );
  expect(await screen.findByText('Переезд темы')).toBeInTheDocument();
  expect(screen.getByText(/Пост перенесён/)).toBeInTheDocument();
  for (const [name, target] of [
    ['Открытые жалобы · 12', 'pending'],
    ['Открытые апелляции · 4', 'appeals'],
    ['Весь журнал', 'journal'],
    ['Открыть медиатеку', 'media'],
  ]) {
    await user.click(screen.getByRole('button', { name }));
    expect(navigate).toHaveBeenLastCalledWith(target);
  }
  await user.click(screen.getByRole('button', { name: /Сигналы фильтров/ }));
  await user.click(
    await screen.findByRole('button', { name: 'Перейти к сигналам' }),
  );
  expect(navigate).toHaveBeenLastCalledWith('automod');
});

it('сохраняет независимые блоки при ошибке статистики диска', async () => {
  setup(true);
  expect(
    await screen.findByText('Свободное место на диске недоступно.'),
  ).toBeInTheDocument();
  expect(await screen.findByText('Переезд темы')).toBeInTheDocument();
  expect(
    await screen.findByRole('figure', {
      name: 'Динамика · Активные участники',
    }),
  ).toBeInTheDocument();
});
