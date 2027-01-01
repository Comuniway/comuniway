import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import { serverCoverage, ServerMetrics } from './ServerMetrics';

import type {
  AdminDashboard,
  AdminServerPoint,
  AdminServerStats,
} from '@/shared/api/generated';

const counts = {
  registrations: 0,
  active: 0,
  posts: 0,
  comments: 0,
  signals: 0,
};
const point: AdminServerPoint = {
  requests: 40,
  errors: 2,
  samples: 54,
  expected: 60,
  p95Ms: 120,
  cpuPercent: 0,
  peakCpuPercent: 9,
  peakMemoryBytes: 240,
  peakConnections: 10,
};
const until = '2026-01-03T01:00:00Z';
const since = '2026-01-03T00:00:00Z';

function dashboard(options: Partial<AdminServerStats> = {}): AdminDashboard {
  return {
    since,
    until,
    previousSince: '2026-01-02T00:00:00Z',
    previousUntil: '2026-01-02T01:00:00Z',
    current: counts,
    previous: counts,
    series: [counts],
    comparison: [counts],
    pendingReports: 0,
    pendingAppeals: 0,
    latest: [],
    diskTotal: 100,
    diskAvailable: 90,
    server: {
      since,
      lastSeen: until,
      databaseBytes: 1024,
      memoryBytes: 128,
      memoryTotalBytes: 512,
      processOnly: false,
      connections: 8,
      maxConnections: 100,
      dbLatencyMs: 4,
      cpuPercent: 0,
      current: point,
      previous: { ...point, samples: 60 },
      series: [point],
      comparison: [point],
      ...options,
    },
  };
}

it('distinguishes gaps in monitoring from periods before the first sample', () => {
  expect(serverCoverage({ samples: 0, expected: 0 })).toBeUndefined();
  expect(serverCoverage({ samples: 0, expected: 60 })).toBe(0);
  expect(serverCoverage(point)).toBe(90);
});

it('switches the CPU chart to API metrics and distinguishes internal coverage from a website check', async () => {
  const user = userEvent.setup();
  render(<ServerMetrics data={dashboard()} period='today' compare />);
  expect(screen.getByRole('button', { name: /Доступность/ })).toHaveTextContent(
    /90 %\s*-10 п\. п\./,
  );
  expect(screen.getByRole('button', { name: /Ошибки 5xx/ })).toHaveTextContent(
    '· 2',
  );
  expect(screen.getByRole('button', { name: /Ошибки 5xx/ })).toHaveTextContent(
    '5 %',
  );
  expect(screen.getByRole('row', { name: /Next.js/ })).toHaveTextContent(
    'Нет проверки',
  );
  expect(screen.getByRole('meter', { name: 'Хранилище' })).toHaveAttribute(
    'aria-valuenow',
    '10',
  );
  const latency = screen.getByRole('button', { name: /Ответ API/ });
  await user.click(latency);
  expect(latency).toHaveAttribute('aria-pressed', 'true');
  expect(
    screen.getByRole('heading', { name: /Ответ API/ }),
  ).toBeInTheDocument();
  await user.click(latency);
  expect(
    screen.getByRole('heading', { name: /Средняя загрузка процессора/ }),
  ).toBeInTheDocument();
});

it('shows a real zero request count without fabricating p95, error rates or total memory for process-only data', () => {
  const idle = { ...point, requests: 0, errors: 0, p95Ms: 0 };
  const data = dashboard({
    processOnly: true,
    memoryTotalBytes: 0,
    cpuPercent: 121,
    current: idle,
    series: [idle],
  });
  render(<ServerMetrics data={data} period='today' compare={false} />);
  expect(
    screen.getByRole('button', { name: /Запросы к API/ }),
  ).toHaveTextContent('0');
  expect(screen.getByRole('button', { name: /Ответ API/ })).toHaveTextContent(
    '—',
  );
  expect(screen.getByRole('button', { name: /Ошибки 5xx/ })).toHaveTextContent(
    '—',
  );
  expect(screen.getByText('121 %')).toBeInTheDocument();
  expect(
    screen.queryByRole('meter', { name: /память/ }),
  ).not.toBeInTheDocument();
});
