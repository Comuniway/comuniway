import { render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { AnalyticsVisitBatchRequest } from '../../api/generated';
import { attribution, deviceType, IDLE_MS, touchVisit } from '../lib/visit';

import { AnalyticsBatchTracker } from './AnalyticsBatchTracker';

vi.mock('../../api/setup', () => ({ apiBaseUrl: 'https://dev.comuniway.com' }));

beforeEach(() => {
  vi.useFakeTimers();
  window.localStorage.clear();
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  vi.useRealTimers();
});

function trace() {
  const batches: AnalyticsVisitBatchRequest[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((_url: string, options: RequestInit) => {
      expect(options.referrerPolicy).toBe('no-referrer');
      batches.push(JSON.parse(String(options.body)));
      return new Promise<Response>(() => {});
    }),
  );
  return batches;
}

it('shares a browser visit across tabs and rotates only the session after inactivity', () => {
  const now = Date.now();
  const first = touchVisit(now);
  const tab = touchVisit(now + IDLE_MS - 100);
  expect(tab.identity).toEqual(first.identity);
  const returned = touchVisit(tab.lastActive + IDLE_MS - 1, first);
  expect(returned.identity.sessionId).toBe(first.identity.sessionId);
  const next = touchVisit(returned.lastActive + IDLE_MS, returned);
  expect(next.identity.visitorId).toBe(first.identity.visitorId);
  expect(next.identity.sessionId).not.toBe(first.identity.sessionId);
});

it('does not count the same interval on blur, pagehide and cleanup while fetch is pending', () => {
  const batches = trace();
  const { unmount } = render(<AnalyticsBatchTracker />);
  vi.advanceTimersByTime(60000);
  window.dispatchEvent(new Event('scroll'));
  vi.advanceTimersByTime(1000);
  window.dispatchEvent(new Event('blur'));
  vi.advanceTimersByTime(500);
  window.dispatchEvent(new Event('pagehide'));
  vi.advanceTimersByTime(500);
  unmount();
  expect(batches).toHaveLength(2);
  expect(batches[0]).toMatchObject({
    activeDurationMs: 60000,
    visibleDurationMs: 60000,
  });
  expect(batches[1]).toMatchObject({
    activeDurationMs: 1000,
    visibleDurationMs: 1500,
  });
  expect(batches[1].clientBatchId).not.toBe(batches[0].clientBatchId);
  expect(batches[1].sessionId).toBeTruthy();
  expect(batches[1].sessionId).toBe(batches[0].sessionId);
});

it('keeps the in-memory session when storage cannot be written', () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('Full', 'QuotaExceededError');
  });
  const now = Date.now();
  const first = touchVisit(now);
  expect(touchVisit(now + 1234, first).identity).toEqual(first.identity);
});

it('does not mistake hovering over an input for writing', () => {
  const batches = trace();
  const { getByRole, unmount } = render(
    <>
      <AnalyticsBatchTracker />
      <input data-forum-compose='' />
    </>,
  );
  getByRole('textbox').dispatchEvent(new Event('mousemove'));
  vi.advanceTimersByTime(60000);
  getByRole('textbox').dispatchEvent(new Event('input'));
  vi.advanceTimersByTime(2000);
  unmount();
  expect(batches.map((row) => row.hadComposeActivity)).toEqual([false, true]);
});

it('ignores searches, logins, filters and submission of unrelated forms', () => {
  const batches = trace();
  const view = render(
    <>
      <AnalyticsBatchTracker />
      <form aria-label='Поиск'>
        <input type='search' />
        <input type='password' aria-label='Пароль' />
        <select>
          <option>Сегодня</option>
          <option>Год</option>
        </select>
      </form>
      <textarea data-forum-compose='' defaultValue='Личный текст' />
    </>,
  );
  view.getByRole('searchbox').dispatchEvent(new Event('input'));
  view.getByLabelText('Пароль').dispatchEvent(new Event('input'));
  view.getByRole('combobox').dispatchEvent(new Event('change'));
  view.getByRole('form').dispatchEvent(new Event('submit'));
  vi.advanceTimersByTime(60000);
  view.getByRole('textbox').dispatchEvent(new Event('input'));
  vi.advanceTimersByTime(1000);
  view.unmount();
  expect(batches.map((row) => row.hadComposeActivity)).toEqual([false, true]);
  expect(JSON.stringify(batches)).not.toContain('Личный текст');
});

it('stops at a minute of inactivity and resumes without counting the idle gap', () => {
  const batches = trace();
  const { unmount } = render(<AnalyticsBatchTracker />);
  vi.advanceTimersByTime(6 * 60000 + 100);
  expect(batches.map((row) => row.activeDurationMs)).toEqual([60000]);
  window.dispatchEvent(new Event('scroll'));
  vi.advanceTimersByTime(2400);
  unmount();
  expect(batches.map((row) => row.activeDurationMs)).toEqual([60000, 2400]);
  expect(batches[1].sessionId).toBe(batches[0].sessionId);
  expect(
    Date.parse(batches[1].batchEndAt) - Date.parse(batches[1].batchStartAt),
  ).toBe(2400);
});

it('does not start a new visit just because a tab stayed open', () => {
  const batches = trace();
  const { unmount } = render(<AnalyticsBatchTracker />);
  vi.advanceTimersByTime(IDLE_MS + 60000);
  expect(batches).toHaveLength(1);
  window.dispatchEvent(new Event('pointerdown'));
  vi.advanceTimersByTime(2000);
  unmount();
  expect(batches).toHaveLength(2);
  expect(batches[1].sessionId).not.toBe(batches[0].sessionId);
  expect(batches[1].visitorId).toBe(batches[0].visitorId);
  expect(batches[1].activeDurationMs).toBe(2000);
});

it('keeps only safe campaign slugs and the external domain', () => {
  const page =
    'https://dev.comuniway.com/?utm_source=vk&utm_medium=social&utm_campaign=launch-2027&other=private';
  expect(attribution(page, 'https://m.vk.com/feed?token=hidden')).toEqual({
    source: 'social',
    referrerDomain: 'vk.com',
    utmSource: 'vk',
    utmMedium: 'social',
    utmCampaign: 'launch-2027',
  });
  expect(
    attribution(
      'https://dev.comuniway.com',
      'https://www.google.co.uk/search?q=private',
    ),
  ).toMatchObject({ source: 'search', referrerDomain: 'google.co.uk' });
  expect(
    attribution('https://dev.comuniway.com', 'https://blog.example.org/path'),
  ).toMatchObject({ source: 'referral', referrerDomain: 'example.org' });
  const invalid = attribution(
    'https://dev.comuniway.com/?utm_source=John%20Doe&utm_medium=foo@example.com&utm_campaign=session_abc',
    'https://127.0.0.1/p',
  );
  expect(JSON.stringify(invalid)).toEqual('{"source":"direct"}');
});

it('separates tablets, mobile and desktop devices', () => {
  const device = (userAgent: string) => deviceType({ userAgent } as Navigator);
  expect(device('Android Tablet')).toBe('tablet');
  expect(device('iPhone Mobile')).toBe('mobile');
  expect(device('Linux Firefox')).toBe('desktop');
  expect(
    deviceType({
      userAgent: 'Safari',
      platform: 'MacIntel',
      maxTouchPoints: 5,
    } as Navigator),
  ).toBe('tablet');
});
