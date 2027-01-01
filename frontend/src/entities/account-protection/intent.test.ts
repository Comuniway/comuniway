import { createHash, webcrypto } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { actionIntent } from './intent';

beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it.each([
  ['/users/7/actions', { action: 'role', newRole: 'member' }],
  ['/users/1/actions', { action: 'ban', permanent: true }],
  ['/reports/12/decision', { sanction: { authorId: 17, permanent: true } }],
  ['/staff/grants', { roleId: 3, userId: 2 }],
  ['/staff/roles', { id: 4, permissions: ['reports'] }],
  ['/automod', { mode: 'observe' }],
  ['/automod/batch', { token: 'private-token' }],
  ['/media/apply', { token: 'private-token' }],
  ['/site/documents', { title: 'Справка' }],
  ['/site/help/categories', { name: 'Раздел' }],
  ['/site/announcements', { title: 'Новости' }],
  ['/site/settings', { restoreRevision: 3 }],
] as const)(
  'запрашивает подтверждение для %s и учитывает точные байты запроса',
  async (path, params) => {
    const body = JSON.stringify(
      { ...params, password: 'hidden-value', reason: 'hidden-note' },
      null,
      2,
    );
    const uri = '/api/admin' + path + '?version=11';
    const request = new Request('https://dev.comuniway.com' + uri, {
      method: 'PUT',
      body,
    });
    const result = await actionIntent(request);
    if (!result || result === 'window') throw Error('Missing scoped approval');
    expect(result.fingerprint).toBe(
      createHash('sha256')
        .update('PUT\n' + uri + '\n' + body)
        .digest('hex'),
    );
    expect(result.summary).not.toMatch(
      /hidden-value|hidden-note|private-token|undefined/,
    );
    expect(await request.text()).toBe(body);
  },
);

it('сохраняет обычное окно для временной меры и не подтверждает чтение', async () => {
  const url = 'https://dev.comuniway.com/api/admin/users/7/actions';
  expect(await actionIntent(new Request(url))).toBeUndefined();
  expect(
    await actionIntent(
      new Request(url, {
        method: 'POST',
        body: '{"action":"mute","durationMinutes":60}',
      }),
    ),
  ).toBe('window');
});
