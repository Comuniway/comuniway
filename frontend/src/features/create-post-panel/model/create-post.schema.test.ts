import { describe, expect, it, vi } from 'vitest';

import { createPostSchema } from './create-post.schema';

vi.mock('@/shared/api/setup', () => ({
  apiBaseUrl: 'https://test1.comuniway.com',
}));

const fileUrl = createPostSchema.shape.fileUrl;

describe('fileUrl', () => {
  it.each([
    '',
    'abc',
    'http://',
    'javascript:alert(1)',
    'https://[bad',
    'https://example.com/storage/media/file.jpeg',
  ])('возвращает ошибку без исключения: %j', (url) => {
    const result = fileUrl.safeParse([url]);

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe(
      'Прикрепите файл повторно. Адрес вложения недействителен.',
    );
  });

  it('принимает правильный адрес', () => {
    const url = 'https://test1.comuniway.com/storage/media/file.jpeg';

    expect(fileUrl.safeParse([url]).success).toBe(true);
  });
});
