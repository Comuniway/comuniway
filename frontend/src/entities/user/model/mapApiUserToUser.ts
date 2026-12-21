import type { ApiUser } from './apiUser.types';
import type { User } from './user.types';

export const mapApiUserToUser = (account: ApiUser): User => ({
  id: String(account.id),
  name: account.displayName || account.name,
  email: account.email,
  birthDate: account.birthDate,
  avatarUrl: account.avatarUrl || null,
  userTag: account.name,
  role: account.role,
  rank: account.rank,
  createdAt: account.createdAt ?? null,
});
