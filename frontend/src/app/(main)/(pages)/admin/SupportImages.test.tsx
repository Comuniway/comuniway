import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { expect, it, vi } from 'vitest';

import { admin, server } from './adminTestUtils';

import { SupportImages } from '@/features/support-images';

function Draft() {
  const [ids, setIds] = useState<number[]>([]);
  return <SupportImages ids={ids} onChange={setIds} />;
}

it('limits private attachments before sending and removes a draft reference without deleting a file', async () => {
  const posted = vi.fn();
  server.use(
    http.post(admin.replace('/admin', '/support/images'), ({ request }) => {
      posted(request.headers.get('content-type'));
      return HttpResponse.json({ id: 21 });
    }),
  );
  const user = userEvent.setup();
  render(<Draft />);
  const input = screen.getByLabelText('Прикрепить изображение');
  const file = new File(['body'], 'screen.png', { type: 'image/png' });
  await user.upload(input, [file, file, file, file]);
  expect(screen.getByRole('alert')).toHaveTextContent('до трёх');
  await user.upload(input, new File([], 'empty.png', { type: 'image/png' }));
  expect(screen.getByRole('alert')).toHaveTextContent('до 5 МБ');
  expect(posted).not.toHaveBeenCalled();
  await user.upload(input, file);
  const preview = await screen.findByRole('img', {
    name: 'Открыть вложение 1',
  });
  expect(preview.getAttribute('src')).toMatch(/\/api\/support\/images\/21$/);
  expect(posted).toHaveBeenCalledWith(
    expect.stringContaining('multipart/form-data'),
  );
  await user.click(screen.getByRole('button', { name: 'Убрать вложение 1' }));
  expect(preview).not.toBeInTheDocument();
  expect(posted).toHaveBeenCalledTimes(1);
});
