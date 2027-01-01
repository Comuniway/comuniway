const plural = new Intl.PluralRules('ru');

export const countNoun = (
  count: number,
  one: string,
  few: string,
  many: string,
) => {
  const form = plural.select(count);
  return form === 'one' ? one : form === 'few' ? few : many;
};

export const formatCount = (
  count: number,
  one: string,
  few: string,
  many: string,
) => `${count.toLocaleString('ru-RU')} ${countNoun(count, one, few, many)}`;
