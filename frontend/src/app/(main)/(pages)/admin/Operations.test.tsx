import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { publicChecks, releaseWarnings, schemaNote } from './operationChecks';
import { Services } from './Operations';
import { Backups, Releases, Storage } from './OperationsHistory';

import type { AdminOperations } from '@/shared/api/generated';

const at = '2027-01-01T10:00:00Z';
const revision = 'b'.repeat(40);
const data: AdminOperations = {
  at,
  dbLatencyMs: 2,
  environment: 'dev',
  core: { expected: 20, applied: 20, dirty: false },
  admin: { expected: 22, applied: 22, dirty: false },
  historyAvailable: true,
  incidents: [],
  tables: [],
  releases: [],
  backups: [],
  revision,
};

it('distinguishes an unknown, dirty or incompatible schema from an exact match', () => {
  expect(schemaNote({ expected: 22 })).toBe('Нет данных о версии');
  expect(schemaNote({ expected: 22, applied: 22, dirty: true })).toMatch(
    /не завершена/,
  );
  expect(schemaNote({ expected: 22, applied: 20, dirty: false })).toBe(
    'Нужны миграции',
  );
  expect(schemaNote({ expected: 22, applied: 23, dirty: false })).toMatch(
    /новее/,
  );
  expect(releaseWarnings(data, revision)).toEqual([]);
  expect(releaseWarnings(data, 'c'.repeat(40))[0]).toMatch(/разных коммитов/);
  render(
    <Releases
      data={{
        ...data,
        releases: [{ startedAt: at, revision, core: 20, admin: 20 }],
      }}
      frontend={revision}
    />,
  );
  expect(screen.getByText('Совместимость не подтверждена')).toBeInTheDocument();
  expect(
    screen.getByText(/миграции форума №20 и админки №22/),
  ).toBeInTheDocument();
});

it('keeps the previous complete backup visible if the most recent attempt or restore failed', () => {
  render(
    <Backups
      data={{
        ...data,
        backups: [
          {
            state: 'failed',
            dbBytes: 0,
            mediaBytes: 0,
            files: 0,
            startedAt: at,
          },
        ],
        lastBackup: {
          state: 'complete',
          startedAt: at,
          completedAt: at,
          dbBytes: 2048,
          mediaBytes: 1024,
          files: 1,
          restored: false,
          checkedAt: at,
        },
      }}
    />,
  );
  expect(screen.getByText(/База 2 КБ/)).toBeInTheDocument();
  expect(screen.getAllByText(/Ошибка копирования/)).toHaveLength(2);
  expect(screen.getByText(/Ошибка восстановления/)).toBeInTheDocument();
  expect(screen.queryByText(/Восстановление проверено/)).toBeNull();
});

it('leaves unavailable comparisons blank and preserves zero and negative growth', () => {
  render(
    <Storage
      data={{
        ...data,
        tablesAt: at,
        tables: [
          { name: 'posts', bytes: 1024, weekBytes: 1024, monthBytes: 2048 },
          { name: 'users', bytes: 123 },
        ],
      }}
    />,
  );
  expect(screen.getByText('0 Б')).toBeInTheDocument();
  expect(screen.getByText('−1 КБ')).toBeInTheDocument();
  expect(screen.getAllByText('—')).toHaveLength(2);
});

it('does not trust a successful HTTP status without a site or API response', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(new Response('<html>proxy</html>'));
  vi.stubGlobal('fetch', fetch);
  const checks = await publicChecks(new AbortController().signal);
  expect(checks.site.ok).toBe(false);
  expect(checks.api.ok).toBe(false);
  expect(fetch).toHaveBeenCalledTimes(2);
  for (const [url, opts] of fetch.mock.calls) {
    expect(url.origin).toBe(window.location.origin);
    expect(opts).toMatchObject({
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    });
  }
});

it('keeps browser failures separate from the server incident history and the live DB query', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(Response.json({ commit: revision })),
  );
  const checks = await publicChecks(new AbortController().signal);
  render(
    <Services
      checks={[checks]}
      data={{
        ...data,
        incidents: [{ kind: 'heartbeat', startedAt: at, resolvedAt: at }],
      }}
    />,
  );
  expect(screen.getByText('Нет ответа')).toBeInTheDocument();
  expect(screen.getByText('Доступен')).toBeInTheDocument();
  expect(screen.getByText('Ответила')).toBeInTheDocument();
  expect(screen.getByText(/Проблемы подключения/)).toBeInTheDocument();
  expect(screen.getByText(/Перерыв в замерах/)).toBeInTheDocument();
});
