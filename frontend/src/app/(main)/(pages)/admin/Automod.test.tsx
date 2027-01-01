import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { expect, it, vi } from 'vitest';

import {
  admin,
  confirmAction,
  dialog,
  mount,
  ok,
  server,
} from './adminTestUtils';
import { ruleNames } from './moderationModel';

import type {
  AdminItem,
  AdminRuleCode,
  AdminSignal,
} from '@/shared/api/generated';

const root = admin + '/automod';
const at = '2026-03-05T12:15:00Z';
const item: AdminItem = {
  id: 19,
  revision: 4,
  author: 'writer',
  authorId: 7,
  title: 'Пример обсуждения',
  kind: 'comment',
  postId: 12,
  createdAt: at,
  excerpt: 'Пример ссылки https://bit.ly/one',
  available: true,
  hidden: false,
  parentHidden: false,
};
const signal: AdminSignal = {
  id: 9,
  status: 'pending',
  policyVersion: 3,
  detectedAt: at,
  item,
  matches: [
    {
      code: 'suspiciousLink',
      action: 'block',
      detail: 'Использован сокращатель',
    },
  ],
};
const select = (name: string) => screen.getByRole('combobox', { name });
const button = (name: string) => screen.getByRole('button', { name });

async function open(entries: AdminSignal[] = [signal]) {
  server.use(
    http.get(root + '/signals', () =>
      HttpResponse.json({ total: entries.length, items: entries }),
    ),
  );
  const user = mount();
  await user.click(await screen.findByRole('button', { name: 'Система' }));
  await user.click(
    await screen.findByRole('button', { name: /Автомодерация/ }),
  );
  await screen.findByText('Только наблюдение');
  return user;
}

it('records a false positive with a private note without applying a forecast', async () => {
  const save = vi.fn();
  const execute = vi.fn();
  server.use(
    http.put(root + '/signals/9', async ({ request }) => {
      save(await request.json());
      return ok();
    }),
    http.put(root + '/batch', () => {
      execute();
      return ok();
    }),
  );
  const user = await open();
  expect(
    await screen.findByText(/Прогноз · Заблокировать/),
  ).toBeInTheDocument();
  await user.click(button('Ложное срабатывание'));
  const send = dialog().getByRole('button', { name: 'Отметить как ложное' });
  expect(send).toBeDisabled();
  await user.type(
    dialog().getByLabelText('Причина решения'),
    ' Учебная ссылка ',
  );
  await user.click(send);
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith({
      status: 'falsePositive',
      note: 'Учебная ссылка',
    }),
  );
  expect(execute).not.toHaveBeenCalled();
});

it('only saves observation settings and checks domain conflicts', async () => {
  const save = vi.fn();
  const settings = {
    version: 3,
    mode: 'observe',
    phrases: [],
    blockedDomains: [],
    trustedDomains: ['comuniway.com'],
    rules: (Object.keys(ruleNames) as AdminRuleCode[]).map((code) => ({
      code,
      enabled: true,
      threshold: code === 'postInterval' ? 60 : 10,
      action: 'review',
    })),
  };
  server.use(
    http.get(root, () => HttpResponse.json(settings)),
    http.put(root, async ({ request }) => {
      save(await request.json());
      return HttpResponse.json({ ...settings, version: 4 });
    }),
  );
  const user = await open([]);
  await user.click(button('Фильтры'));
  await screen.findByText('Правила наблюдения');
  const limit = screen.getByLabelText('Интервал между постами, сек.');
  await user.clear(limit);
  await user.type(limit, '90');
  const blocked = screen.getByRole('textbox', { name: 'Запрещённые домены' });
  await user.type(blocked, 'news.comuniway.com');
  await user.click(button('Сохранить настройки'));
  expect(await screen.findByRole('alert')).toHaveTextContent('обоих списках');
  expect(save).not.toHaveBeenCalled();
  await user.clear(blocked);
  await user.type(blocked, ' BAD.example ');
  await user.selectOptions(
    select('Прогноз для правила «Интервал между постами»'),
    'block',
  );
  await user.click(button('Сохранить настройки'));
  await confirmAction(user);
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'observe',
        version: 3,
        blockedDomains: ['bad.example'],
        rules: expect.arrayContaining([
          {
            code: 'postInterval',
            threshold: 90,
            enabled: true,
            action: 'block',
          },
        ]),
      }),
    ),
  );
});

it('requires a preview and fresh explicit confirmation to hide, sends no account action by default', async () => {
  const preview = vi.fn();
  const apply = vi.fn();
  server.use(
    http.post(root + '/preview', async ({ request }) => {
      preview(await request.json());
      return HttpResponse.json({
        token: 'once',
        expiresAt: at,
        items: [item],
        action: 'hide',
        banAuthorId: 7,
      });
    }),
    http.put(root + '/batch', async ({ request }) => {
      apply(await request.json());
      return HttpResponse.json({ batchId: 11, count: 1 });
    }),
  );
  const user = await open();
  await user.click(
    await screen.findByRole('button', { name: 'Подтвердить и скрыть…' }),
  );
  await screen.findByText('Причина для журнала');
  expect(
    dialog().getByText(/Скроются только выбранные комментарии/),
  ).toBeInTheDocument();
  expect(preview).toHaveBeenCalledWith({
    action: 'hide',
    targets: [{ kind: 'comment', id: 19, revision: 4 }],
    signalId: 9,
  });
  expect(apply).not.toHaveBeenCalled();
  const execute = dialog().getByRole('button', { name: 'Скрыть материалы' });
  const note = dialog().getByLabelText('Причина для журнала');
  await user.type(
    dialog().getByLabelText('Объяснение для автора'),
    'Повтор сообщения',
  );
  await user.type(note, 'Отметка');
  expect(execute).toBeDisabled();
  const confirm = dialog().getByRole('checkbox');
  await user.click(confirm);
  expect(execute).toBeEnabled();
  await user.type(note, ' спама');
  expect(execute).toBeDisabled();
  await user.click(confirm);
  await user.click(execute);
  await confirmAction(user);
  await waitFor(() =>
    expect(apply).toHaveBeenCalledWith({
      token: 'once',
      note: 'Отметка спама',
      publicReason: 'Повтор сообщения',
    }),
  );
  await screen.findByRole('button', { name: 'Просмотреть восстановление' });
  expect(preview).toHaveBeenCalledTimes(1);
});

it('separates reports from materials, never hides the subject of excessive complaints', async () => {
  await open([
    {
      ...signal,
      item: { ...item, kind: 'report' },
      matches: [
        { code: 'reportsHour', action: 'warn', detail: 'Частые обращения' },
      ],
    },
  ]);
  await screen.findByText('Частые обращения');
  expect(
    screen.queryByRole('button', { name: /скрыть/i }),
  ).not.toBeInTheDocument();
  expect(button('Подтвердить сигнал')).toBeInTheDocument();
});

it('previews selected posts and comments together and refuses a stale confirmation', async () => {
  const preview = vi.fn();
  const post = { ...item, id: 12, kind: 'post', revision: 1 };
  server.use(
    http.get(root + '/items', () =>
      HttpResponse.json({ items: [post, item], total: 2 }),
    ),
    http.post(root + '/preview', async ({ request }) => {
      preview(await request.json());
      return HttpResponse.json({
        token: 'expired',
        expiresAt: at,
        items: [post, item],
        action: 'hide',
      });
    }),
    http.put(root + '/batch', () =>
      HttpResponse.json({ message: 'admin_state_changed' }, { status: 409 }),
    ),
  );
  const user = await open([]);
  await user.click(button('Массовые действия'));
  await user.click(await screen.findByLabelText('Выбрать всю страницу'));
  await user.click(button('Предпросмотр'));
  await screen.findByText('Причина для журнала');
  expect(preview).toHaveBeenCalledWith({
    action: 'hide',
    targets: [
      { kind: 'post', id: 12, revision: 1 },
      { kind: 'comment', id: 19, revision: 4 },
    ],
  });
  await user.type(dialog().getByLabelText('Причина для журнала'), 'Причина');
  await user.type(
    dialog().getByLabelText('Объяснение для автора'),
    'Причина скрытия',
  );
  await user.click(dialog().getByRole('checkbox'));
  const execute = dialog().getByRole('button', { name: 'Скрыть материалы' });
  await user.click(execute);
  await confirmAction(user);
  expect(await dialog().findByRole('alert')).toHaveTextContent(
    'новый предпросмотр',
  );
  expect(execute).toBeDisabled();
});

it('calculates the false positive rate over reviewed signals and changes the period', async () => {
  const period = vi.fn();
  server.use(
    http.get(root + '/stats', ({ request }) => {
      period(new URL(request.url).searchParams.get('period'));
      return HttpResponse.json({
        since: at,
        reports: 8,
        bans: 0,
        mutes: 1,
        warnings: 1,
        hidden: 2,
        restored: 1,
        signals: 10,
        matches: 12,
        pending: 6,
        confirmed: 3,
        falsePositives: 1,
        rules: [{ code: 'phrase', matches: 5, falsePositives: 1 }],
      });
    }),
  );
  const user = await open([]);
  await user.click(button('Статистика'));
  await screen.findByText('25%');
  expect(period).toHaveBeenLastCalledWith('today');
  for (const value of ['week', 'month', 'year']) {
    await user.selectOptions(select('Период статистики'), value);
    await waitFor(() => expect(period).toHaveBeenLastCalledWith(value));
  }
});

it('previews one author for a period and requires a separate private reason for a manual ban', async () => {
  const preview = vi.fn();
  const apply = vi.fn();
  server.use(
    http.get(root + '/items', () =>
      HttpResponse.json({ total: 1, items: [item] }),
    ),
    http.get(admin + '/users/7', () =>
      HttpResponse.json({ account: { id: 7, role: 'member', revision: 4 } }),
    ),
    http.post(root + '/preview', async ({ request }) => {
      preview(await request.json());
      return HttpResponse.json({
        token: 'once',
        expiresAt: at,
        items: [item],
        action: 'hide',
        banAuthorId: 7,
      });
    }),
    http.put(root + '/batch', async ({ request }) => {
      apply(await request.json());
      return HttpResponse.json({ batchId: 20, count: 1 });
    }),
  );
  const user = await open([]);
  await user.click(button('Массовые действия'));
  await user.click(
    await screen.findByRole('button', {
      name: 'Все записи @writer за период…',
    }),
  );
  expect(select('Период публикаций автора')).toHaveFocus();
  await user.selectOptions(select('Период публикаций автора'), '6');
  await user.click(button('Просмотреть записи автора'));
  await screen.findByText('Причина для журнала');
  expect(preview).toHaveBeenCalledWith({
    action: 'hide',
    authorId: 7,
    hours: 6,
  });
  expect(
    dialog().queryByRole('option', { name: 'Мут' }),
  ).not.toBeInTheDocument();
  await user.type(
    dialog().getByLabelText('Причина для журнала'),
    'Служебное решение',
  );
  await user.type(dialog().getByLabelText('Объяснение для автора'), 'Реклама');
  await user.click(dialog().getByRole('checkbox'));
  await user.selectOptions(
    dialog().getByRole('combobox', { name: /Действие с аккаунтом/ }),
    'ban',
  );
  expect(dialog().getByRole('checkbox')).not.toBeChecked();
  await user.type(
    await dialog().findByLabelText('Причина для участника'),
    'Повторяющийся спам',
  );
  expect(apply).not.toHaveBeenCalled();
  await user.click(dialog().getByRole('checkbox'));
  await user.click(
    dialog().getByRole('button', { name: 'Скрыть и заблокировать' }),
  );
  await confirmAction(user);
  await waitFor(() =>
    expect(apply).toHaveBeenCalledWith({
      token: 'once',
      note: 'Служебное решение',
      publicReason: 'Реклама',
      sanction: {
        action: 'ban',
        expectedRole: 'member',
        authorId: 7,
        revision: 4,
        reason: 'Повторяющийся спам',
        durationMinutes: 1440,
      },
    }),
  );
});
