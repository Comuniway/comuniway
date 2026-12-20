const BASE_API_URL = process.env.NEXT_PUBLIC_API_URL || 'https://comuniway.com';

export const isApiUrl = (value: unknown): value is string => {
  if (typeof value !== 'string' || !value || value.includes('\\')) return false;
  if (value.startsWith('/')) return !value.startsWith('//');
  try {
    const url = new URL(value);
    const origin =
      BASE_API_URL === '/'
        ? window.location.origin
        : new URL(BASE_API_URL).origin;
    return (
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      url.origin === origin &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
};
