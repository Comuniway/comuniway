import {
  h,
  type Indicator,
  num,
  panel,
  type Section,
  topActivitySections,
} from './AdminStatistics';

import { categoryLabel } from '@/entities/category';

import type {
  AdminDashboard,
  AdminDashboardRank,
} from '@/shared/api/generated';
import { cn } from '@/shared/lib/classNames';
import { countNoun } from '@/shared/lib/helpers/formatCount';

type Props = { data: AdminDashboard; section: Section };
type Entry = [string, number];
const colors = ['#a26aff', '#78aeff', '#62dbaf', '#ffbc75'];
const note = 'text-sm leading-6 text-[#a2a9c0]';
const percent = (v: number, total: number) =>
  total ? num((v * 100) / total) + ' %' : '—';
const grid = 'grid min-w-0 gap-5 lg:grid-cols-2';

function Bars({
  title,
  entries,
  total,
  compact = false,
}: {
  title: string;
  entries: Entry[];
  total?: number;
  compact?: boolean;
}) {
  const max = total ?? Math.max(0, ...entries.map(([, n]) => n));
  return (
    <section
      className={cn(
        panel,
        total === undefined && !compact ? 'min-h-[349px]' : 'min-h-[279px]',
      )}
    >
      <h2 className={h}>{title}</h2>
      {entries.length ? (
        <dl
          className={cn(
            'mt-3 grid gap-2',
            total === undefined && !compact && 'max-h-[248px] overflow-auto',
          )}
        >
          {entries.map(([name, n], i) => (
            <div
              key={name}
              className={cn(
                'grid content-center gap-1.5',
                total === undefined && !compact ? 'min-h-[56px]' : 'min-h-10',
              )}
            >
              <div className='flex items-center justify-between gap-2 text-[15px]'>
                <dt className='min-w-0 truncate text-[#b7bbd0]' title={name}>
                  {name}
                </dt>
                <dd
                  className='shrink-0 font-semibold tabular-nums'
                  title={num(n)}
                >
                  {total === undefined ? num(n) : percent(n, total)}
                </dd>
              </div>
              <div className='h-[6px] overflow-hidden rounded-full bg-[#292d3f]'>
                <div
                  className='h-full rounded-full'
                  style={{
                    width: max ? Math.min((n * 100) / max, 100) + '%' : '0%',
                    backgroundColor: colors[i % colors.length],
                  }}
                />
              </div>
            </div>
          ))}
        </dl>
      ) : (
        <p className={cn(note, 'mt-5')}>За выбранный период данных нет.</p>
      )}
    </section>
  );
}

function Ring({
  title,
  unit,
  entries,
}: {
  title: string;
  unit: [string, string, string];
  entries: Entry[];
}) {
  const total = entries.reduce((s, [, v]) => s + v, 0);
  const stops = entries.map(([, v], i) => {
    const start = entries.slice(0, i).reduce((s, [, n]) => s + n, 0);
    return (
      colors[i] +
      ' ' +
      (start * 100) / (total || 1) +
      '% ' +
      ((start + v) * 100) / (total || 1) +
      '%'
    );
  });
  return (
    <section className={cn(panel, '@container min-h-[349px]')}>
      <h2 className={h}>{title}</h2>
      <div className='flex min-h-[265px] flex-wrap items-center justify-evenly gap-4 py-4'>
        <div
          style={{
            background: total
              ? 'conic-gradient(' + stops.join(',') + ')'
              : '#292d3f',
          }}
          className='grid aspect-square w-[min(100%,178px)] shrink-0 place-items-center rounded-full @[458px]:w-[208px]'
        >
          <div className='grid aspect-square w-[76%] place-content-center rounded-full bg-[#151925] text-center'>
            <b
              className={cn(
                'leading-10 font-semibold',
                total > 999999 ? 'text-base' : 'text-[26px]',
              )}
            >
              {entries.length ? num(total) : '—'}
            </b>
            <span className='text-sm text-[#b7bbd0]'>
              {countNoun(total, ...unit)}
            </span>
          </div>
        </div>
        <dl className='grid min-w-0 basis-[220px] gap-5'>
          {entries.map(([label, value], i) => (
            <div
              key={label}
              className='flex items-center gap-2 text-[15px] text-[#b7bbd0]'
            >
              <dt className='flex items-center gap-2'>
                <span
                  style={{ backgroundColor: colors[i] }}
                  className='size-2.5 rounded-full'
                />
                {label}
              </dt>
              <dd
                title={num(value)}
                className='ml-auto shrink-0 font-semibold text-[#f8f9fe]'
              >
                {percent(value, total)}
              </dd>
            </div>
          ))}
          {!entries.length && (
            <div className={note}>
              <dt>Нет данных</dt>
            </div>
          )}
        </dl>
      </div>
    </section>
  );
}

export function Distribution({ data, section }: Props) {
  const { traffic: t, audience: a, moderation: m } = data;
  if (section === 'Модерация')
    return (
      <Ring
        title='Решения по жалобам'
        unit={['решение', 'решения', 'решений']}
        entries={
          m
            ? [
                ['Подтверждены', m.confirmed],
                ['Отклонены', m.dismissed],
                ['Повторные', m.repeated],
              ]
            : []
        }
      />
    );
  if (section === 'Контент')
    return (
      <Bars
        title='Популярные теги'
        entries={(data.topTags ?? []).map((r) => ['#' + r.name, r.count])}
      />
    );
  if (section === 'Участники')
    return (
      <Ring
        title='Стаж активных участников'
        unit={['участник', 'участника', 'участников']}
        entries={
          a
            ? [
                ['До месяца', a.underMonth],
                ['1–12 месяцев', a.underYear],
                ['Больше года', a.overYear],
              ]
            : []
        }
      />
    );
  return (
    <Ring
      title='Устройства'
      unit={['сеанс', 'сеанса', 'сеансов']}
      entries={
        t
          ? [
              ['Компьютер', t.desktop],
              ['Смартфон', t.smartphone],
              ['Планшет', t.tablet],
            ]
          : []
      }
    />
  );
}

export function Activity({ data, section }: Props) {
  const { traffic: t, audience: a, current: c } = data;
  if (section === 'Контент') {
    const entries: Entry[] = (data.sections ?? [])
      .filter((r) => r.posts)
      .sort((a, b) => b.posts - a.posts || a.id - b.id)
      .slice(0, 3)
      .map((r) => [categoryLabel(r.name), r.posts]);
    const rest = c.posts - entries.reduce((s, [, v]) => s + v, 0);
    if (rest > 0) entries.push(['Другие разделы', rest]);
    return (
      <Bars
        title='Доля публикаций по разделам'
        entries={entries}
        total={c.posts}
      />
    );
  }
  if (section === 'Участники')
    return (
      <Bars
        title='Активность за период'
        entries={
          a
            ? [
                ['Только читали', a.readers],
                ['Оставляли реакции', a.reactors],
                ['Писали комментарии', a.commentAuthors],
                ['Создавали публикации', a.postAuthors],
              ]
            : []
        }
        total={c.active}
      />
    );
  if (section === 'Модерация') {
    const m = data.moderation;
    const entries: Entry[] = m
      ? [
          ['Решение оставлено в силе', m.upheld],
          ['Ограничение снято', m.reversed],
        ]
      : [];
    if (m?.shortened) entries.push(['Ограничение сокращено', m.shortened]);
    if (m) entries.push(['В работе', m.pending]);
    return <Bars title='Рассмотрение апелляций' compact entries={entries} />;
  }
  return (
    <Bars
      title='Источники переходов'
      total={c.visits ?? 0}
      entries={
        t
          ? [
              ['Поисковые системы', t.search],
              ['Прямые переходы', t.direct],
              ['Социальные сети', t.social],
              ['Другие сайты', t.referral],
            ]
          : []
      }
    />
  );
}

type Row = {
  key: string | number;
  name: string;
  values: (number | undefined)[];
};
function Ranking({
  title,
  columns,
  rows,
}: {
  title: string;
  columns: string[];
  rows: Row[];
}) {
  return (
    <section className={cn(panel, 'min-h-[279px]')}>
      <h2 className={h}>{title}</h2>
      {!rows.length ? (
        <p className={cn(note, 'mt-5')}>За выбранный период данных нет.</p>
      ) : (
        <div
          className='mt-2 max-h-[201px] overflow-auto'
          tabIndex={0}
          role='region'
          aria-label={title}
        >
          <table className='w-full text-right text-sm tabular-nums'>
            <thead className='sticky top-0 bg-[#151925] text-[#a2a9c0]'>
              <tr>
                {columns.map((col) => (
                  <th
                    key={col}
                    scope='col'
                    className='h-9 pl-3 font-medium first:pl-0 first:text-left'
                  >
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className='h-[55px] border-t border-[#292d3f]'>
                  <th
                    scope='row'
                    className='min-w-28 text-left font-medium wrap-anywhere'
                  >
                    <span className='line-clamp-2' title={r.name}>
                      {r.name}
                    </span>
                  </th>
                  {r.values.map((n, i) => (
                    <td key={columns[i + 1]} className='pl-3'>
                      {n === undefined ? '—' : num(n)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function Highlights({ section, data }: Props) {
  if (section === 'Модерация')
    return (
      <Ranking
        title='Работа модераторов'
        columns={['Модератор', 'Проверки', 'Предупреждения', 'Передано дел']}
        rows={(data.moderation?.moderators ?? []).map((r) => ({
          key: r.name,
          name: r.name,
          values: [r.checks, r.warnings, r.transfers],
        }))}
      />
    );
  if (section === 'Участники')
    return (
      <Ranking
        title='Активные авторы'
        columns={['Участник', 'Публикации', 'Комментарии', 'Реакции']}
        rows={(data.topAuthors ?? []).map((r) => ({
          key: r.name,
          name: r.name,
          values: [r.count, r.comments, r.reactions],
        }))}
      />
    );
  return (
    <Ranking
      title='Популярные публикации'
      columns={['Публикация', 'Комментарии', 'Просмотры']}
      rows={(data.audience?.topPosts ?? []).map((r) => ({
        key: r.id,
        name: r.title,
        values: [r.comments, r.views],
      }))}
    />
  );
}

function Summary({ title, rows }: { title: string; rows: [string, string][] }) {
  return (
    <section className={panel}>
      <h2 className={h}>{title}</h2>
      <dl className='mt-3 divide-y divide-[#292d3f]'>
        {rows.map(([name, value]) => (
          <div
            key={name}
            className='flex flex-wrap items-center justify-between gap-1 py-3'
          >
            <dt className='text-[15px] text-[#b7bbd0]'>{name}</dt>
            <dd className='font-semibold tabular-nums'>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
function sources(ranks: AdminDashboardRank[]): Row[] {
  return ranks.map((r) => ({ key: r.name, name: r.name, values: [r.count] }));
}
function fraction(n: number, total: number) {
  return total ? num(n) + ' из ' + num(total) + ' · ' + percent(n, total) : '—';
}
export function Details({
  data,
  section,
  metric,
  select,
}: Props & { metric: Indicator; select: (m: Indicator) => void }) {
  const { traffic: t, audience: a, current: c } = data;
  function extra(m: Indicator, label: string, value?: number) {
    return (
      <button
        type='button'
        aria-pressed={metric === m}
        onClick={() => select(m)}
        className={cn(
          panel,
          'flex flex-wrap items-center justify-between gap-2 text-left hover:border-[#a26aff] aria-pressed:border-[#a26aff]',
        )}
      >
        <span className={h}>
          {label} · {value === undefined ? '—' : num(value)}
        </span>
        <span className='text-sm text-[#c1a1ff]'>Показать на графике ↑</span>
      </button>
    );
  }
  if (section === 'Контент')
    return (
      <>
        {extra('favorites', 'Добавления в избранное', c.favorites)}
        <div className={grid}>
          <Ranking
            title='Реакции на популярные публикации'
            columns={['Публикация', 'Лайки', 'В избранное']}
            rows={(data.audience?.topPosts ?? []).map((r) => ({
              key: r.id,
              name: r.title,
              values: [r.reactions, r.favorites],
            }))}
          />
          <Ranking
            title='Действия по разделам'
            columns={['Раздел', 'Просмотры', 'Лайки', 'В избранное']}
            rows={topActivitySections(data).map((r) => ({
              key: r.id,
              name: categoryLabel(r.name),
              values: [r.views, r.reactions, r.favorites],
            }))}
          />
        </div>
        <p className={note}>
          Публикации отсортированы по сумме просмотров, комментариев, лайков и
          добавлений в избранное за период, независимо от даты публикации.
          Снятие лайка или удаление из избранного не отменяет совершённое
          действие.
        </p>
      </>
    );
  if (section === 'Обзор' && t)
    return (
      <>
        {extra('visits', 'Сеансы', c.visits)}
        <div className={grid}>
          <Summary
            title='Уникальные посетители'
            rows={[
              ['Всего', num(t.visitors)],
              ['Участники', num(t.members)],
              ['Гости', num(t.guests)],
              [
                'Среднее время активности за сеанс',
                c.visits
                  ? Math.floor(t.averageSeconds / 60) +
                    ' мин ' +
                    (t.averageSeconds % 60) +
                    ' с'
                  : '—',
              ],
            ]}
          />
          <Summary
            title='Онлайн за 5 минут'
            rows={[
              ['Всего', num(t.online)],
              ['Участники', num(t.onlineMembers)],
              ['Гости', num(t.onlineGuests)],
            ]}
          />
          <Ranking
            title='Сайты переходов'
            columns={['Домен', 'Сеансы']}
            rows={sources(t.domains)}
          />
          <Ranking
            title='Кампании UTM'
            columns={['Источник / канал / кампания', 'Сеансы']}
            rows={sources(t.campaigns)}
          />
        </div>
        <p className={note}>
          Сеансы учитываются с{' '}
          {new Date(t.since).toLocaleString('ru-RU', { timeZone: 'UTC' })} UTC.
          Отсчёт активности останавливается через минуту без действий. В
          «Онлайн» входят посетители с активностью за последние 5 минут. После
          30 минут бездействия начинается новый сеанс. Гостей считаем по
          браузерам, участников по аккаунтам. Источник и устройство определяются
          в начале сеанса. В таблице UTM прочерк означает, что метка не указана.
        </p>
      </>
    );
  if (section === 'Участники' && a)
    return (
      <>
        <div className={grid}>
          <Summary
            title='Активные участники на сегодня'
            rows={[
              ['Сегодня · DAU', num(a.dau)],
              ['За 7 дней · WAU', num(a.wau)],
              ['За 30 дней · MAU', num(a.mau)],
            ]}
          />
          <Summary
            title='Читатели и авторы за период'
            rows={[
              ['Без постов и комментариев', fraction(a.readers, c.active)],
              ['Авторы постов или комментариев', fraction(a.writers, c.active)],
              ['Новые активные участники', num(c.active - (c.returning ?? 0))],
              ['Вернувшиеся участники', num(c.returning ?? 0)],
            ]}
          />
          <Summary
            title='Возврат после регистрации'
            rows={[
              ['На следующий день · D1', fraction(a.returned1, a.eligible1)],
              ['На 7-й день · D7', fraction(a.returned7, a.eligible7)],
              ['На 30-й день · D30', fraction(a.returned30, a.eligible30)],
            ]}
          />
          <Summary
            title='От регистрации до первого поста'
            rows={[
              ['Регистрации', num(c.registrations)],
              ['Опубликовали первый пост', num(a.converted)],
              ['Конверсия', percent(a.converted, c.registrations)],
            ]}
          />
        </div>
        <p className={note}>
          Возврат и конверсия рассчитаны для зарегистрированных за выбранный
          период. Возврат учитывает только полностью прошедшие дни по UTC.
          Прочерк означает, что расчёт пока невозможен. Виды активности могут
          пересекаться. В таблице авторов показаны написанные комментарии и
          полученные лайки.
        </p>
      </>
    );
  return null;
}
