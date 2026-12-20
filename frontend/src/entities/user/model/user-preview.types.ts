import type { UserRole } from '@/shared/api/generated';

export type { UserRole };

// Короткие данные пользователя для карточек постов и комментариев
export interface UserPreview {
  id: string;
  name: string;
  avatarUrl?: string | null;
  role: UserRole;
}
