import { FormProvider, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod/dist/zod.js';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';

import {
  createPostSchema,
  type CreatePostTypes,
} from '../../model/create-post.schema';

import { TitleInput } from './TitleInput';

const full = 'я'.repeat(99) + '🚀';
function Form({ title }: { title: string }) {
  const methods = useForm<CreatePostTypes>({
    defaultValues: { title },
    mode: 'onChange',
    resolver: zodResolver(createPostSchema),
  });
  return (
    <FormProvider {...methods}>
      <TitleInput />
    </FormProvider>
  );
}

it('counts code points consistently for restored, pasted and typed post titles', async () => {
  const user = userEvent.setup();
  render(<Form title={' ' + full + ' '} />);
  const field = screen.getByRole('textbox', { name: 'Заголовок' });
  expect(field).toHaveAttribute('data-forum-compose');
  expect(screen.getByText('100 / 100')).toBeVisible();
  await user.clear(field);
  await user.paste(full);
  expect(field).toHaveValue(full);
  expect(screen.getByText('100 / 100')).toBeVisible();
  expect(field).toHaveAttribute('aria-invalid', 'false');
  await user.keyboard('а');
  expect(await screen.findByText(/не должен превышать 100/)).toBeVisible();
  expect(screen.getByText('101 / 100')).toBeVisible();
  await user.clear(field);
  await user.paste('🚀'.repeat(4));
  expect(await screen.findByText(/минимум 5 символов/)).toBeVisible();
  expect(screen.getByText('4 / 100')).toBeVisible();
  await user.keyboard('а');
  expect(field).toHaveAttribute('aria-invalid', 'false');
  expect(screen.getByText('5 / 100')).toBeVisible();
});
