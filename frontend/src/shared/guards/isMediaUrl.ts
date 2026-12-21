import { apiBaseUrl } from '../api/setup';

export const isMediaUrl = (value: string) => {
  try {
    const url = new URL(value);
    const origin =
      !apiBaseUrl || apiBaseUrl === '/'
        ? window.location.origin
        : new URL(apiBaseUrl).origin;
    return (
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      !url.username &&
      !url.password &&
      url.origin === origin &&
      /^\/storage\/media\/[\w-]+(?:\.[\w-]+)?$/.test(url.pathname)
    );
  } catch {
    return false;
  }
};
