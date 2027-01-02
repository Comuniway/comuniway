import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import { ImageReportButton } from './index';

import { ViewerIdContext } from '@/entities/session';

import { mediaReport } from '@/shared/api/generated';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/shared/api/setup', () => ({
  apiBaseUrl: 'https://dev.comuniway.com',
}));
vi.mock('@/shared/api/generated', () => ({ mediaReport: vi.fn() }));

const root = 'https://dev.comuniway.com/storage/media/';
const name = 'a'.repeat(43) + '.png';
const other = 'b'.repeat(43) + '.webp';
beforeAll(() => {
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function () {
      this.open = false;
    };
  }
});
beforeEach(() =>
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'https://dev.comuniway.com'),
);
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it('отправляет только выбранную локальную картинку и отбрасывает дубли', async () => {
  const user = userEvent.setup();
  render(
    <ViewerIdContext.Provider value='2'>
      <ImageReportButton
        placement='post'
        id={4}
        authorId={3}
        urls={[root + name, root + name, root + 'document.pdf']}
        content={
          '![a](' +
          root +
          name +
          ') ![b](/storage/media/' +
          other +
          ') ![c](https://other.invalid/storage/media/' +
          name +
          ')'
        }
      />
    </ViewerIdContext.Provider>,
  );
  await user.click(
    screen.getByRole('button', { name: 'Пожаловаться на изображение' }),
  );
  expect(screen.getAllByRole('radio')).toHaveLength(2);
  await user.type(screen.getByRole('textbox'), 'Нарушение');
  const submit = screen.getByRole('button', { name: 'Отправить жалобу' });
  expect(submit).toBeDisabled();
  await user.click(screen.getByRole('radio', { name: 'Изображение 2' }));
  await user.click(submit);
  await screen.findByText('Жалоба отправлена.');
  expect(mediaReport).toHaveBeenCalledWith({
    body: { kind: 'post', subjectId: 4, fileName: other, reason: 'Нарушение' },
    throwOnError: true,
  });
});
it('связывает жалобу с текущей обложкой и закрывает форму при её замене', async () => {
  const user = userEvent.setup();
  const content = (file: string) => (
    <ViewerIdContext.Provider value='2'>
      <ImageReportButton
        placement='banner'
        id={3}
        authorId={3}
        urls={[root + file]}
      />
    </ViewerIdContext.Provider>
  );
  const view = render(content(name));
  await user.click(
    screen.getByRole('button', { name: 'Пожаловаться на обложку' }),
  );
  expect(screen.getByRole('dialog')).toBeVisible();
  view.rerender(content(other));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(mediaReport).not.toHaveBeenCalled();
});
it('скрывает действие у владельца, гостя, на проде и для чужого хранилища', () => {
  const content = (viewer: string | null, url: string) => (
    <ViewerIdContext.Provider value={viewer}>
      <ImageReportButton placement='avatar' id={3} authorId={3} urls={[url]} />
    </ViewerIdContext.Provider>
  );
  const view = render(content('3', root + name));
  expect(screen.queryByRole('button')).toBeNull();
  view.rerender(content(null, root + name));
  expect(screen.queryByRole('button')).toBeNull();
  view.rerender(content('1', 'https://example.com/storage/media/' + name));
  expect(screen.queryByRole('button')).toBeNull();
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'https://comuniway.com');
  view.rerender(content('1', root + name));
  expect(screen.queryByRole('button')).toBeNull();
});
