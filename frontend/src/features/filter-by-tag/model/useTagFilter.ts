'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';

import { selectedTags } from '@/entities/post';

export function useTagFilter() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const tags = selectedTags(params);

  function change(next: string[]) {
    const search = new URLSearchParams(params);
    search.delete('page');
    search.delete('tags');
    if (next.length) search.set('tags', next.join(','));
    router.push(search.size ? `${pathname}?${search}` : pathname, {
      scroll: false,
    });
  }

  return {
    tags,
    clear: () => change([]),
    toggle: (tag: string) =>
      change(
        tags.includes(tag)
          ? tags.filter((value) => value !== tag)
          : [...tags, tag],
      ),
  };
}
