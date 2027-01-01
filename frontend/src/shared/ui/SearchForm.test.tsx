import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';

import { SearchForm, searchTerm } from './SearchForm';

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  usePathname: () => '/posts',
  useSearchParams: () => new URLSearchParams('page=3&tag=go'),
}));
const full = 'я'.repeat(99) + '🚀';

it('keeps the last code point on paste, submit and opening the search URL', async () => {
  const user = userEvent.setup();
  render(<SearchForm id='posts' label='Поиск' placeholder='Поиск' />);
  const input = screen.getByRole('searchbox');
  await user.click(input);
  await user.paste('  ' + full + '! ');
  expect(input).toHaveValue(full);
  await user.click(screen.getByRole('button', { name: 'Найти' }));
  const result = new URL(push.mock.calls[0][0], 'https://example.test')
    .searchParams;
  expect(result.get('q')).toBe(full);
  expect(result.get('tag')).toBe('go');
  expect(result.has('page')).toBe(false);
  expect(searchTerm(result)).toBe(full);
  expect(searchTerm(new URLSearchParams({ q: full + '!' }))).toBe(full);
  expect(searchTerm(new URLSearchParams({ q: '  ' }))).toBeUndefined();
});

it('does not truncate input in the middle of a composition', () => {
  render(<SearchForm id='posts' label='Поиск' placeholder='Поиск' />);
  const input = screen.getByRole('searchbox');
  fireEvent.input(input, { target: { value: full + 'あ' }, isComposing: true });
  expect(input).toHaveValue(full + 'あ');
  fireEvent.compositionEnd(input);
  expect(input).toHaveValue(full);
});
