import type { UserCreateResponse } from '@/shared/api/generated';

export type ApiUser = UserCreateResponse;

export interface ApiUserEnvelope {
  accessToken?: string;
  user: ApiUser;
}
