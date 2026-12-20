const plural = new Intl.PluralRules('ru');

export const formatCount = (
  count: number,
  one: string,
  few: string,
  many: string,
) => {
  const form = plural.select(count);
  const word = form === 'one' ? one : form === 'few' ? few : many;
  return `${count.toLocaleString('ru-RU')} ${word}`;
};
