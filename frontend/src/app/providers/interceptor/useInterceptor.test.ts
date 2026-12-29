import { renderHook } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';

import useInterceptor from './useInterceptor';

import { useAuthStore } from '@/entities/session';

import { myPostDraft } from '@/shared/api/generated';

const server = setupServer();
const options = { baseUrl: 'http://localhost' };
const draftUrl = options.baseUrl + '/api/user/me/post-draft';
const unauthorized = () => HttpResponse.json({}, { status: 401 });
const { actions } = useAuthStore.getState();

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  actions.logout();
});
afterAll(() => server.close());

it('поздний 401 предыдущей сессии не завершает новую', async () => {
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  server.use(
    http.get(draftUrl, async () => {
      started.resolve();
      await finish.promise;
      return unauthorized();
    }),
  );
  renderHook(useInterceptor);
  actions.setStatus('authenticated');
  const previous = myPostDraft(options);
  await started.promise;
  actions.logout();
  actions.setStatus('authenticated');
  finish.resolve();

  expect((await previous).response?.status).toBe(401);
  expect(useAuthStore.getState().status).toBe('authenticated');
  expect(useAuthStore.getState().sessionExpired).toBe(false);
});

it('отличает истёкшую сессию от начальной проверки и явного выхода', async () => {
  server.use(http.get(draftUrl, unauthorized));
  renderHook(useInterceptor);
  actions.setStatus('loading');
  await myPostDraft(options);
  expect(useAuthStore.getState()).toMatchObject({
    status: 'anonymous',
    sessionExpired: false,
  });
  actions.setStatus('authenticated');
  await myPostDraft(options);
  expect(useAuthStore.getState()).toMatchObject({
    status: 'anonymous',
    sessionExpired: true,
  });
  await myPostDraft(options);
  expect(useAuthStore.getState().sessionExpired).toBe(true);
  actions.setStatus('authenticated');
  expect(useAuthStore.getState().sessionExpired).toBe(false);
  actions.logout();
  expect(useAuthStore.getState().sessionExpired).toBe(false);
});
