import { Suspense } from 'react';
import type { Metadata } from 'next';

import AdminPanel from './AdminPanel';

import { AdminAccess } from '@/features/admin-access';

export const metadata: Metadata = {
  title: 'Управление форумом · Comuniway',
  robots: { index: false, follow: false },
};

export default function AdminPage() {
  return (
    <AdminAccess allowStaff>
      <Suspense>
        <AdminPanel />
      </Suspense>
    </AdminAccess>
  );
}
