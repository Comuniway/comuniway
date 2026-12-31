import { useQuery } from '@tanstack/react-query';

import { moderationAvailable } from '../config/admin';

import { type StaffAccess, staffAccessGet } from './generated';

export function useStaffAccess(viewerId?: string | null) {
  return useQuery<StaffAccess>({
    queryKey: ['staff-access', viewerId],
    meta: { viewerId },
    enabled: !!viewerId && moderationAvailable(),
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: 'always',
    refetchInterval: (query) => (query.state.data?.rank ? 30000 : 120000),
    queryFn: async ({ signal }) =>
      (await staffAccessGet({ signal, cache: 'no-store', throwOnError: true }))
        .data,
  });
}
