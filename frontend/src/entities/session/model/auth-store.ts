export type AuthStatus = 'anonymous' | 'authenticated' | 'loading';

export interface AuthState {
  status: AuthStatus;
  sessionExpired: boolean;
}

export interface AuthActions {
  logout: (reason?: 'expired') => void;
  setStatus: (status: AuthStatus) => void;
}

export interface AuthStore extends AuthState {
  actions: AuthActions;
}
