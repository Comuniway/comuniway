import type { UserRole } from '../api/generated';

// Navigation only. The API rechecks both session and role on every call.
export function canOpenAdmin(
  role?: UserRole,
  apiUrl = process.env.NEXT_PUBLIC_API_URL,
) {
  if (role !== 'superAdmin' || !apiUrl || !URL.canParse(apiUrl)) return false;
  const { hostname, protocol } = new URL(apiUrl);
  return (
    (protocol === 'https:' && hostname === 'dev.comuniway.com') ||
    (['http:', 'https:'].includes(protocol) &&
      ['localhost', '127.0.0.1', '[::1]'].includes(hostname))
  );
}
