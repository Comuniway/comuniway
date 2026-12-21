import type { UserRole } from '@/shared/api/generated';

export interface User {
  id: string;
  avatarUrl: string | null;
  email: string;
  birthDate?: string;
  name: string;
  userTag: string;
  role: UserRole;
  rank: number;
  createdAt: string | null;
}
