import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { expect, it } from 'vitest';

import {
  admin,
  confirmAction,
  dialog,
  mount,
  ok,
  report,
  server,
} from './adminTestUtils';

import type {
  AdminMediaItem,
  AdminMediaSelection,
  AdminMediaStatsResult,
} from '@/shared/api/generated';

const root = admin + '/media';
const now = '2026-01-03T08:30:00Z';
const token = '9ef9a0bb-2246-4939-a28f-7c2645819ccd';
const item: AdminMediaItem = {
  id: 24,
  fileName: 'a'.repeat(43) + '.png',
  revision: 2,
  state: 'active',
  format: 'png',
  bytes: 2048,
  uploads: 2,
  savedBytes: 500,
  drafts: 1,
  storedAt: now,
  canPurge: false,
  canQuarantine: false,
  uploaders: [{ userId: 1, name: 'alice', uploads: 2 }],
  uses: [
    {
      id: 7,
      kind: 'avatar',
      title: '',
      author: 'alice',
      authorId: 1,
      subjectId: 1,
      visible: true,
      detached: false,
      parentHidden: false,
      pending: true,
    },
    {
      id: 8,
      kind: 'post',
      title: 'Пример',
      author: 'alice',
      authorId: 1,
      subjectId: 10,
      visible: true,
      detached: false,
      parentHidden: false,
      pending: false,
    },
  ],
};
const stats: AdminMediaStatsResult = {
  diskTotal: 100000,
  diskAvailable: 8000,
  files: 1,
  bytes: 2048,
  images: 1,
  quarantined: 0,
  quarantineBytes: 0,
  unused: 0,
  unusedBytes: 0,
  uploads: 2,
  duplicates: 1,
  savedBytes: 500,
  trend: [],
  top: [{ id: 1, name: 'alice', files: 1, bytes: 2048 }],
};
async function open(record = item, stale = false) {
  const queries: URLSearchParams[] = [];
  const previews: unknown[] = [];
  const writes: unknown[] = [];
  server.use(
    http.get(root + '/stats', () => HttpResponse.json(stats)),
    http.get(root, ({ request }) => {
      queries.push(new URL(request.url).searchParams);
      return HttpResponse.json({ total: 1, items: [record] });
    }),
    http.post(root + '/preview', async ({ request }) => {
      const plan = (await request.json()) as AdminMediaSelection;
      previews.push(plan);
      return HttpResponse.json({
        ...plan,
        token,
        expiresAt: now,
        items: [record],
      });
    }),
    http.post(root + '/apply', async ({ request }) => {
      writes.push(await request.json());
      return stale
        ? HttpResponse.json(
            { code: 'ErrorStringMessage', message: 'admin_state_changed' },
            { status: 409 },
          )
        : ok();
    }),
  );
  const user = mount();
  await user.click(await screen.findByRole('button', { name: 'Система' }));
  await user.click(await screen.findByRole('button', { name: 'Медиафайлы' }));
  await screen.findByRole('button', { name: 'Открыть файл №24' });
  return { user, queries, previews, writes };
}

it('показывает место на диске и фильтрует каталог на сервере', async () => {
  const { user, queries } = await open();
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Критически мало места',
  );
  expect(screen.getByRole('meter')).toHaveAttribute('aria-valuenow', '92');
  await user.selectOptions(screen.getByLabelText('Статус файла'), 'duplicates');
  await user.selectOptions(
    screen.getByLabelText('Место использования'),
    'avatar',
  );
  await user.selectOptions(screen.getByLabelText('Формат файла'), 'png');
  await user.click(screen.getByRole('button', { name: 'Дата и размер' }));
  await user.type(screen.getByLabelText('Размер от, КБ'), '1');
  await user.type(
    screen.getByRole('searchbox', { name: 'Участник, имя файла или ID' }),
    'alice',
  );
  await waitFor(() => expect(queries.at(-1)?.get('q')).toBe('alice'));
  expect(Object.fromEntries(queries.at(-1)!)).toMatchObject({
    state: 'duplicates',
    kind: 'avatar',
    format: 'png',
    minBytes: '1024',
  });
  await user.click(screen.getByRole('button', { name: 'Статистика' }));
  expect(screen.getByText('По объёму файлов')).toBeVisible();
  await user.click(screen.getByRole('button', { name: /@alice/ }));
  await waitFor(() => expect(queries.at(-1)?.get('q')).toBe('@alice'));
  expect(queries.at(-1)?.has('kind')).toBe(false);
});

it('скрывает только выбранное размещение и разделяет публичную причину и запись в журнале', async () => {
  const { user, previews, writes } = await open();
  await user.click(screen.getByRole('button', { name: 'Открыть файл №24' }));
  expect(dialog().getByText(/В черновиках/)).toBeVisible();
  expect(dialog().getByRole('img')).toHaveAttribute(
    'src',
    expect.stringContaining('/api/admin/media/24/image'),
  );
  await user.click(
    dialog().getAllByRole('button', { name: 'Скрыть здесь' })[0],
  );
  await screen.findByText(/Другие размещения/);
  expect(previews).toEqual([{ action: 'hide', ids: [24], linkId: 7 }]);
  expect(writes).toEqual([]);
  const button = dialog().getByRole('button', { name: 'Скрыть изображение' });
  expect(button).toBeDisabled();
  await user.type(dialog().getByLabelText('Объяснение для автора'), 'Правила');
  await user.type(dialog().getByLabelText('Заметка для журнала'), 'Закрыто');
  await user.click(dialog().getByRole('checkbox'));
  await user.click(button);
  await confirmAction(user);
  await screen.findByText('Изображение скрыто в выбранном месте.');
  expect(writes).toEqual([{ token, note: 'Закрыто', publicReason: 'Правила' }]);
});

it('после нового использования файла отклоняет весь устаревший список', async () => {
  const { user, queries, previews, writes } = await open(
    { ...item, state: 'unused', uses: [], drafts: 0, canQuarantine: true },
    true,
  );
  await user.click(screen.getByRole('button', { name: 'Очистка' }));
  await user.click(
    await screen.findByRole('checkbox', { name: 'Выбрать файл №24' }),
  );
  expect(queries.at(-1)?.get('state')).toBe('cleanup');
  await user.click(
    screen.getByRole('button', { name: 'Проверить перед переносом' }),
  );
  await screen.findByText(/Все выбранные файлы/);
  expect(writes).toHaveLength(0);
  await user.type(dialog().getByLabelText('Заметка для журнала'), 'Нет ссылок');
  await user.click(dialog().getByRole('checkbox'));
  const submit = dialog().getByRole('button', { name: 'Перенести в карантин' });
  await user.click(submit);
  await confirmAction(user);
  await screen.findByText(/Файл изменился/);
  expect(submit).toBeDisabled();
  expect(previews).toEqual([{ action: 'quarantine', ids: [24] }]);
  expect(writes).toEqual([{ token, note: 'Нет ссылок' }]);
});

it.each([false, true])(
  'ручное удаление доступно только по окончании срока карантина (%s)',
  async (canPurge) => {
    const { user, previews, writes } = await open({
      ...item,
      state: 'quarantine',
      quarantinedAt: now,
      purgeAfter: now,
      canPurge,
      uses: [],
      drafts: 0,
    });
    await user.click(screen.getByRole('button', { name: 'Карантин' }));
    await user.click(
      await screen.findByRole('button', { name: 'Открыть файл №24' }),
    );
    expect(
      dialog().getByRole('button', { name: 'Вернуть из карантина' }),
    ).toBeEnabled();
    const purge = dialog().queryByRole('button', { name: 'Удалить навсегда' });
    if (!canPurge) {
      expect(purge).toBeNull();
      expect(previews).toHaveLength(0);
      return;
    }
    await user.click(purge!);
    await screen.findByText(/безвозвратно удалён/);
    expect(previews).toEqual([{ action: 'purge', ids: [24] }]);
    expect(writes).toHaveLength(0);
    await user.type(
      dialog().getByLabelText('Заметка для журнала'),
      'Проверено',
    );
    await user.type(
      dialog().getByLabelText('Пароль администратора'),
      'local-proof',
    );
    await user.click(dialog().getByRole('checkbox'));
    await user.click(
      dialog().getByRole('button', { name: 'Удалить навсегда' }),
    );
    await confirmAction(user);
    await screen.findByText('Файл удалён с диска.');
    expect(writes).toEqual([
      { token, note: 'Проверено', password: 'local-proof' },
    ]);
  },
);

it('отмечает заменённую картинку в очереди и не предлагает скрывать новую', async () => {
  const record = {
    ...report,
    kind: 'media',
    mediaId: 24,
    mediaLinkId: 7,
    mediaChanged: true,
    title: 'Обложка профиля №1',
    postId: undefined,
  };
  server.use(
    http.get(admin + '/reports', () =>
      HttpResponse.json({ items: [record], total: 1 }),
    ),
  );
  const user = mount();
  await user.click(await screen.findByRole('button', { name: /Жалобы/ }));
  await screen.findByText(/уже заменено/);
  expect(
    screen.queryByRole('button', { name: 'Скрыть изображение' }),
  ).toBeNull();
  expect(screen.getByRole('button', { name: 'Отклонить' })).toBeEnabled();
  expect(screen.queryByText(/undefined/)).toBeNull();
});
