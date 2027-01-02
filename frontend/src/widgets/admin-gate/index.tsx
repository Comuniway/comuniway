import type { ReactNode } from 'react';

import { PanelGate } from '@/features/account-security/PanelGate';
import { AdminAccess } from '@/features/admin-access';

export function AdminGate({
  children,
  allowStaff = false,
}: {
  children: ReactNode;
  allowStaff?: boolean;
}) {
  return (
    <AdminAccess allowStaff={allowStaff}>
      <PanelGate>{children}</PanelGate>
    </AdminAccess>
  );
}
