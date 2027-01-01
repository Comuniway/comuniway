import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { expect, it, vi } from 'vitest';

import { admin, mount, server } from './adminTestUtils';

it('opens a selected post from the header and keeps keyboard cancellation local', async () => {
  const search = vi.fn();
  server.use(
    http.post(admin + '/users/search', () =>
      HttpResponse.json({ total: 0, items: [] }),
    ),
    http.get(admin + '/posts', ({ request }) => {
      const q = new URL(request.url).searchParams;
      search(q.get('q'));
      return HttpResponse.json({
        total: 1,
        items: [
          {
            id: 7,
            title: 'Выбор ноутбука',
            author: 'author',
            authorId: 2,
            categoryId: 0,
            createdAt: '2026-01-03T08:30:00Z',
            revision: 1,
            locked: false,
            pinned: false,
          },
        ],
      });
    }),
  );
  const user = mount();
  const input = await screen.findByRole('searchbox', {
    name: 'Поиск по Comuniway',
  });
  await user.type(input, 'ноутбук');
  const box = within(screen.getByRole('search'));
  await box.findByText('Выбор ноутбука');
  await user.keyboard('{Escape}');
  expect(box.queryByText('Выбор ноутбука')).toBeNull();
  await user.click(input);
  await user.click(await box.findByText('Выбор ноутбука'));
  await screen.findByRole('heading', { name: 'Управление контентом' });
  await waitFor(() => expect(search).toHaveBeenCalledWith('#7'));
});
it('does not send an email address to the post search or a URL', async () => {
  const posts = vi.fn();
  server.use(
    http.post(admin + '/users/search', () =>
      HttpResponse.json({ total: 0, items: [] }),
    ),
    http.get(admin + '/posts', () => {
      posts();
      return HttpResponse.json({ items: [], total: 0 });
    }),
  );
  const user = mount();
  const input = await screen.findByRole('searchbox', {
    name: 'Поиск по Comuniway',
  });
  await user.click(input);
  await user.paste('member@example.org');
  await screen.findByText('Ничего не найдено');
  expect(posts).not.toHaveBeenCalled();
});
it('switches real statistics by period and opens server resources', async () => {
  const user = mount();
  const switchPeriod = async (label: string) => {
    const button = await screen.findByRole('button', { name: label });
    await user.click(button);
    expect(button).toHaveAttribute('aria-pressed', 'true');
  };
  await switchPeriod('Сегодня');
  await switchPeriod('Неделя');
  await switchPeriod('Год');
  await user.click(
    await screen.findByRole('button', { name: /Перейти к статистике/ }),
  );
  expect(await screen.findByRole('button', { name: 'Год' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await switchPeriod('Месяц');
  expect(screen.getByRole('combobox', { name: 'Период обзора' })).toHaveValue(
    'month',
  );
  await user.click(screen.getByRole('button', { name: 'Сервер' }));
  await screen.findByRole('heading', { name: 'Ресурсы сервера сейчас' });
  expect(screen.getByRole('meter')).toHaveAttribute('aria-valuenow', '10');
  const menu = within(
    screen.getByRole('navigation', { name: 'Управление форумом' }),
  );
  await user.click(menu.getByRole('button', { name: 'Обзор' }));
  expect(await screen.findByRole('button', { name: 'Месяц' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});
