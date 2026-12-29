import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';

import { PostsFiltration } from './PostsFiltration';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/posts',
  useRouter: () => ({ push: vi.fn() }),
}));

it.each([
  { key: 'Escape', code: 'Escape' },
  { key: 'Escape', code: '' },
  { key: '', code: 'Escape' },
])(
  'первый Escape закрывает только список, второй — фильтры (key=$key, code=$code)',
  async (event) => {
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    const user = userEvent.setup();
    render(<PostsFiltration />);
    const filters = screen.getByRole('button', { name: 'Фильтры' });
    await user.click(filters);
    const sort = screen.getByRole('button', { name: /^Сортировка,/ });
    await user.click(sort);
    const option = screen.getByRole('option', { selected: true });
    expect(option).toHaveFocus();

    fireEvent.keyDown(option, { ...event, isComposing: true });
    expect(option).toHaveFocus();
    expect(filters).toHaveAttribute('aria-expanded', 'true');

    fireEvent.keyDown(option, event);
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(filters).toHaveAttribute('aria-expanded', 'true');
    expect(sort).toHaveFocus();

    fireEvent.keyDown(sort, event);
    expect(filters).toHaveAttribute('aria-expanded', 'false');
    expect(filters).toHaveFocus();
  },
);
