import { Suspense } from 'react';
import type { Metadata } from 'next';

import AdminPanel from './AdminPanel';

import { AdminGate } from '@/widgets/admin-gate';

export const metadata: Metadata = {
  title: 'Управление форумом · Comuniway',
  robots: { index: false, follow: false },
};

export default function AdminPage() {
  return (
    <AdminGate allowStaff>
      <Suspense>
        <AdminPanel />
      </Suspense>
    </AdminGate>
  );
}
