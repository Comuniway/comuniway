import { screen, waitFor } from '@testing-library/react';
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

import { siteDefaults } from '@/shared/config/site-settings';

const path = admin + '/site/settings';
const send = vi.fn();
const settings = { ...siteDefaults, likes: false };
const active = {
  revision: 2,
  author: 'Admin',
  summary: 'Лайки',
  createdAt: '2026-03-01T10:00:00Z',
  settings,
};

beforeEach(() => {
  send.mockReset();
  server.use(
    http.get(path, () =>
      HttpResponse.json({
        items: [active, { ...active, revision: 1, settings: siteDefaults }],
      }),
    ),
    http.put(path, async ({ request }) => {
      send(await request.json());
      return ok();
    }),
  );
});

async function open(label: string) {
  const user = mount();
  await user.click(await screen.findByRole('button', { name: 'Настройки' }));
  await user.click(await screen.findByRole('button', { name: label }));
  await screen.findByText('Версия №2 · dev');
  return user;
}

it('previews changes, requires a password and sends the original version', async () => {
  const user = await open('Функциональность');
  const likes = screen.getByRole('switch', { name: 'Лайки' });
  expect(likes).toHaveAttribute('aria-checked', 'false');
  await user.click(likes);
  await user.click(screen.getByRole('button', { name: 'Сохранить настройки' }));
  expect(dialog().getByText('Включено')).toBeVisible();
  expect(send).not.toHaveBeenCalled();
  await user.type(dialog().getByLabelText('Ваш текущий пароль'), 'demo');
  await user.click(
    dialog().getByRole('button', { name: 'Применить изменения' }),
  );
  await confirmAction(user);
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith({
      revision: 2,
      settings: siteDefaults,
      password: 'demo',
    }),
  );
});

it('restores a stored revision without trusting values from the browser', async () => {
  const user = await open('Общие настройки');
  expect(screen.getByLabelText('Название сайта')).toHaveValue(
    siteDefaults.name,
  );
  await user.click(screen.getByText('История настроек'));
  await user.click(
    screen.getByRole('button', { name: 'Восстановить версию №1' }),
  );
  await user.type(dialog().getByLabelText('Ваш текущий пароль'), 'demo');
  await user.click(dialog().getByRole('button', { name: 'Восстановить' }));
  await confirmAction(user);
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith({
      revision: 2,
      restoreRevision: 1,
      password: 'demo',
    }),
  );
});

it('warns before entering maintenance and allows cancellation', async () => {
  const user = await open('Общие настройки');
  await user.click(screen.getByRole('switch', { name: 'Технические работы' }));
  await user.click(screen.getByRole('button', { name: 'Сохранить настройки' }));
  expect(dialog().getByText(/закроется для посетителей/)).toBeVisible();
  await user.click(dialog().getByRole('button', { name: 'Отмена' }));
  expect(send).not.toHaveBeenCalled();
});

it('asks before leaving settings, keeps the edits on cancel and discards only when requested', async () => {
  const user = await open('Общие настройки');
  const box = screen.getByLabelText('Название сайта');
  await user.clear(box);
  await user.paste('New forum');
  const features = screen.getByRole('button', { name: 'Функциональность' });
  await user.click(features);
  await user.click(dialog().getByRole('button', { name: 'Остаться' }));
  expect(screen.getByLabelText('Название сайта')).toHaveValue('New forum');
  await user.click(features);
  await user.click(
    dialog().getByRole('button', { name: 'Выйти без сохранения' }),
  );
  expect(await screen.findByRole('switch', { name: 'Лайки' })).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Общие настройки' }));
  expect(await screen.findByLabelText('Название сайта')).toHaveValue(
    settings.name,
  );
  expect(send).not.toHaveBeenCalled();
});
