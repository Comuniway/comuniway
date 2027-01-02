import type { AdminOperations, AdminSchemaState } from '@/shared/api/generated';
import { moderationAvailable } from '@/shared/config/admin';

export const revisionTag = (revision?: string) =>
  revision && /^[a-f0-9]{40}$/.test(revision) && !/^0+$/.test(revision)
    ? revision.substring(0, 9)
    : 'Нет данных';

export function schemaNote(schema: AdminSchemaState) {
  if (schema.dirty) return 'Миграция не завершена';
  if (
    schema.applied === undefined ||
    schema.dirty === undefined ||
    !schema.expected
  )
    return 'Нет данных о версии';
  if (schema.applied > schema.expected) return 'Схема новее приложения';
  if (schema.applied < schema.expected) return 'Нужны миграции';
  return undefined;
}

export function releaseWarnings(data: AdminOperations, frontend?: string) {
  const messages: string[] = [];
  if (!frontend || !data.revision)
    messages.push('Не удалось сопоставить версии интерфейса и API.');
  else if (frontend !== data.revision)
    messages.push(
      'Интерфейс и API собраны из разных коммитов. Обновите страницу и проверьте выкладку.',
    );
  for (const [name, value] of [
    ['Форум', data.core],
    ['Админка', data.admin],
  ] as const) {
    const reason = schemaNote(value);
    if (reason) messages.push(name + ' · ' + reason.toLowerCase() + '.');
  }
  return messages;
}

export type Probe = { ok: boolean; ms: number; status?: number };
export type CheckPair = { at: number; site: Probe; api: Probe };

// Only access the public paths on this page's origin. Never send a session,
// accept a redirect, or interpret a proxy's HTML error page as a healthy API.
async function probe(
  path: '/' | '/api/version',
  signal: AbortSignal,
): Promise<Probe> {
  const start = performance.now();
  const elapsed = () => Math.max(1, Math.round(performance.now() - start));
  try {
    const response = await fetch(new URL(path, window.location.origin), {
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    });
    let ok = false;
    if (response.status === 200) {
      if (path === '/') {
        ok =
          Boolean(
            response.headers.get('content-type')?.includes('text/html'),
          ) && (await response.text()).includes('/_next/');
      } else {
        const data: unknown = await response.json();
        ok = Boolean(
          data &&
          typeof data === 'object' &&
          'commit' in data &&
          typeof data.commit === 'string' &&
          /^[a-f0-9]{40}$/.test(data.commit),
        );
      }
    }
    return { ok, ms: elapsed(), status: response.status };
  } catch {
    return { ok: false, ms: elapsed() };
  }
}

export async function publicChecks(signal: AbortSignal): Promise<CheckPair> {
  if (!moderationAvailable(window.location.origin))
    throw new Error('Unsupported environment');
  const [site, api] = await Promise.all([
    probe('/', signal),
    probe('/api/version', signal),
  ]);
  return { at: Date.now(), site, api };
}
