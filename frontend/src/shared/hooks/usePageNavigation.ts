'use client';

import { useEffect } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';

export function usePageNumber() {
  const raw = Number(useSearchParams().get('page'));
  return Number.isInteger(raw) && raw > 0 && raw <= 21474836 ? raw : 1;
}

export function usePageNavigation(
  page: number,
  total: number | undefined,
  limit: number,
) {
  const router = useRouter();
  const path = usePathname();
  const search = useSearchParams();
  const totalPages = Math.max(1, Math.ceil((total ?? 0) / limit));
  function href(next: number) {
    const params = new URLSearchParams(search);
    if (next === 1) params.delete('page');
    else params.set('page', String(next));
    return params.size ? `${path}?${params}` : path;
  }
  const lastPage = href(totalPages);
  useEffect(() => {
    if (total !== undefined && page > totalPages)
      router.replace(lastPage, { scroll: false });
  }, [lastPage, page, router, total, totalPages]);
  return {
    currentPage: page,
    totalPages,
    onPageChange: (next: number) => router.push(href(next)),
  };
}
