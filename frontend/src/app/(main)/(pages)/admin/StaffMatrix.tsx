import { useState } from 'react';
import { type IconType } from 'react-icons';
import {
  LuArrowLeft,
  LuBan,
  LuBookOpen,
  LuCheck,
  LuChevronRight,
  LuCircleDot,
  LuClock3,
  LuCrown,
  LuEyeOff,
  LuFlag,
  LuHeadphones,
  LuHistory,
  LuLayers,
  LuLockKeyhole,
  LuMessageSquareOff,
  LuMinus,
  LuPencil,
  LuPlus,
  LuRadar,
  LuScale,
  LuShieldAlert,
  LuShieldCheck,
  LuTrash2,
  LuUserCog,
  LuUserRoundPlus,
} from 'react-icons/lu';

import { isGlobal, permissions } from './StaffAccess';

import type { StaffMember, StaffRole } from '@/shared/api/generated';
import { cn } from '@/shared/lib/classNames';

const frame =
  'flex min-w-0 flex-col overflow-hidden rounded-2xl border border-[#292d3f] bg-[#151925] wrap-anywhere';
const heading = 'text-[21px] leading-8 font-semibold';
const button =
  'inline-flex min-h-[54px] w-full items-center justify-center gap-3 rounded-[10px] border border-[#353a4c] bg-[#1c2130] px-3 font-semibold hover:border-[#7651b9]';
const footer = 'mt-auto border-t border-[#292d3f] p-5 sm:p-[27px]';
const owner: StaffRole = {
  id: 0,
  rank: 4,
  name: 'Суперадмин',
  preset: true,
  permissions: [],
  revision: 0,
};

function Cover({
  title,
  subtitle,
  Icon,
}: {
  title: string;
  subtitle: string;
  Icon: IconType;
}) {
  return (
    <div className="flex min-h-[121px] items-center gap-[18px] bg-[linear-gradient(#08081766,#08081766),url('/admin-role-cover.png')] bg-cover bg-center px-6 py-5">
      <span className='grid size-[67px] shrink-0 place-items-center rounded-[18px] border border-[#c1a1ff]/40 bg-[#17142b]/95 text-[#c1a1ff]'>
        <Icon aria-hidden size={29} />
      </span>
      <div>
        <h2 className='text-[24px] leading-9 font-semibold'>{title}</h2>
        <p className='mt-1 text-[15px] text-[#e6dffc]'>{subtitle}</p>
      </div>
    </div>
  );
}

type Code = (typeof permissions)[number][0] | 'support' | 'grants' | 'settings';
type Access = 'Доступно' | 'С условиями' | 'Нет доступа';
const rights: readonly [Code, string, IconType, string][] = [
  [
    'reports',
    'Разбирать жалобы',
    LuFlag,
    'Работать с очередью жалоб в доступных разделах. Жалобы на сотрудников видит только суперадмин.',
  ],
  [
    'hide',
    'Скрывать посты и комментарии',
    LuEyeOff,
    'Скрывать материалы при рассмотрении жалоб в назначенных разделах.',
  ],
  [
    'warn',
    'Фиксировать нарушения',
    LuShieldAlert,
    'Выносить предупреждения при разборе жалобы.',
  ],
  [
    'mute',
    'Ограничивать публикации',
    LuMessageSquareOff,
    'Мут действует на всём форуме, включая разделы за пределами назначения.',
  ],
  [
    'banTemporary',
    'Выдавать временный бан',
    LuClock3,
    'Временно ограничивать доступ ко всему форуму при рассмотрении жалобы.',
  ],
  [
    'banPermanent',
    'Блокировать бессрочно',
    LuBan,
    'Бессрочная блокировка требует подтверждения и действует на весь форум.',
  ],
  [
    'appeals',
    'Рассматривать апелляции',
    LuScale,
    'Проверять решения других сотрудников в доступных разделах.',
  ],
  [
    'categories',
    'Управлять разделами',
    LuLayers,
    'Создавать и редактировать разделы, менять их порядок и удалять пустые разделы.',
  ],
  [
    'filters',
    'Настраивать фильтры',
    LuRadar,
    'Фильтры работают только в режиме наблюдения. Автоматические блокировки отключены.',
  ],
  [
    'support',
    'Отвечать на обращения',
    LuHeadphones,
    'Доступ к обращениям предоставляется по категориям независимо от разделов форума.',
  ],
  [
    'grants',
    'Назначать администраторов',
    LuUserRoundPlus,
    'Только суперадмин назначает администратора, приостанавливает его доступ и снимает роль.',
  ],
  [
    'settings',
    'Менять функции платформы',
    LuLockKeyhole,
    'Только суперадмин управляет функциями платформы и настройками сайта.',
  ],
];
const support = permissions.filter(([code]) => code.startsWith('support'));
function status(role: StaffRole, code: Code): Access {
  if (role.rank === 4) return 'Доступно';
  if (code === 'grants' || code === 'settings') return 'Нет доступа';
  if (code === 'support') {
    const n = support.filter(([key]) => role.permissions.includes(key)).length;
    return n === support.length
      ? 'Доступно'
      : n
        ? 'С условиями'
        : 'Нет доступа';
  }
  if (!role.permissions.includes(code)) return 'Нет доступа';
  return isGlobal(code) ? 'С условиями' : 'Доступно';
}

const symbols = {
  Доступно: [LuCheck, 'bg-[#62dbaf]/10 text-[#62dbaf]'],
  'С условиями': [LuCircleDot, 'bg-[#f2b769]/10 text-[#f2b769]'],
  'Нет доступа': [LuMinus, 'text-[#a2a9c0]'],
} as const;

function SymbolBadge({ state }: { state: Access }) {
  const [Icon, classes] = symbols[state];
  return (
    <span
      className={cn(
        'inline-grid size-[26px] place-items-center rounded-full',
        classes,
      )}
    >
      <Icon aria-hidden size={16} />
    </span>
  );
}
function Compare({
  role,
  code,
  members,
  rules,
  edit,
}: {
  role: StaffRole;
  code: Code;
  members: StaffMember[];
  rules: () => void;
  edit: MatrixProps['edit'];
}) {
  const access = status(role, code);
  const [, name, , description] = rights.find((item) => item[0] === code)!;
  const admin = role.rank === 4;
  const count = members.filter((m) =>
    admin ? m.rank === 4 : m.roleId === role.id,
  ).length;
  return (
    <article className={frame}>
      <Cover
        title={role.name}
        subtitle={
          admin
            ? 'Владелец проекта'
            : (role.preset ? 'Встроенная роль' : 'Своя роль') +
              ' · назначений ' +
              count
        }
        Icon={admin ? LuCrown : LuShieldCheck}
      />
      <div className='mx-5 min-h-[284px] border-b border-[#292d3f] py-6 sm:mx-[27px]'>
        <h3 className='text-[22px] leading-8 font-semibold'>{name}</h3>
        <p
          className={cn(
            'my-4 flex min-h-[30px] w-fit items-center gap-2 rounded-[9px] px-3 text-sm font-semibold',
            symbols[access][1],
          )}
        >
          <span className='size-1.5 rounded-full bg-current' />
          {access}
        </p>
        <p className='leading-[25px] text-[#b7bbd0]'>
          {access === 'Нет доступа' ? 'У этой роли нет такого права. ' : ''}
          {description}
          {access === 'С условиями' &&
            isGlobal(code) &&
            ' Требуется доступ ко всем разделам.'}
        </p>
        {code === 'support' && access !== 'Нет доступа' && (
          <div className='mt-2 text-sm text-[#c1a1ff]'>
            {support
              .filter(([key]) => admin || role.permissions.includes(key))
              .map(([, label]) => label)
              .join(', ')}
          </div>
        )}
      </div>
      <div className='grid gap-6 p-5 sm:p-[27px]'>
        <Info
          Icon={LuUserCog}
          label='Кто назначает роль'
          text={
            admin
              ? 'Разработчики через базу данных.'
              : 'Суперадмин после подтверждения паролем.'
          }
        />
        <Info
          Icon={LuHistory}
          label='Какие записи видны'
          text={
            admin
              ? 'Действия всей команды.'
              : role.permissions.includes('reports')
                ? 'Назначенные разделы и доступные категории поддержки.'
                : 'Только назначенные категории поддержки.'
          }
        />
        {!admin && (
          <div className='flex flex-wrap gap-4 text-[15px] font-semibold'>
            <button
              className='text-[#c1a1ff]'
              type='button'
              onClick={() => edit(role)}
              aria-label={'Изменить роль ' + role.name}
            >
              Изменить роль
            </button>
            {!role.preset && !count && (
              <button
                type='button'
                className='inline-flex items-center gap-2 text-[#fa829c]'
                onClick={() => edit(role, true)}
                aria-label={'Удалить роль ' + role.name}
              >
                <LuTrash2 aria-hidden />
                Удалить роль
              </button>
            )}
          </div>
        )}
      </div>
      <div className={footer}>
        <button type='button' onClick={rules} className={button}>
          <LuBookOpen aria-hidden size={18} />
          Подробнее о правилах
        </button>
      </div>
    </article>
  );
}

type MatrixProps = {
  roles: StaffRole[];
  members: StaffMember[];
  edit: (role?: StaffRole, remove?: boolean) => void;
  rules: () => void;
};
export function StaffMatrix({ roles, members, edit, rules }: MatrixProps) {
  const [differences, toggle] = useState(false);
  const [selection, select] = useState<{ code: Code; id: number }>({
    code: 'grants',
    id: owner.id,
  });
  const [preferred, setPreferred] = useState<number[]>([]);
  const pool = [...roles];
  const columns = [1, 3].flatMap((rank, i) => {
    const role =
      pool.find((r) => r.id === preferred[i]) ??
      pool.find(
        (r) => r.preset && r.rank === rank && r.permissions.includes('reports'),
      ) ??
      pool[0];
    if (!role) return [];
    pool.splice(pool.indexOf(role), 1);
    return [role];
  });
  columns.push(owner);
  const visible = rights.filter(
    ([code]) =>
      !differences ||
      columns.some((role) => status(role, code) !== status(owner, code)),
  );
  const current = columns.find((r) => r.id === selection.id) ?? owner;
  const code = visible.some(([k]) => k === selection.code)
    ? selection.code
    : visible[0]?.[0];
  const active = (role: StaffRole, key: Code) =>
    role.id === current.id && key === code;
  const layout = {
    gridTemplateColumns:
      'minmax(245px, 2.11fr) repeat(' + columns.length + ',minmax(163px,1fr))',
  };
  return (
    <div className='grid min-w-0 gap-5 min-[88.125rem]:grid-cols-[minmax(0,997fr)_minmax(0,510fr)]'>
      <section className={frame}>
        <div className='flex min-h-[79px] flex-wrap items-center justify-between gap-3 border-b border-[#292d3f] px-6 py-3'>
          <h2 className={heading}>Сравнение ролей</h2>
          <button
            type='button'
            role='switch'
            aria-checked={differences}
            onClick={() => toggle(!differences)}
            className='inline-flex min-h-[42px] items-center gap-5 rounded-[10px] border border-[#373c50] bg-[#1c2130] px-[14px] text-[15px] font-semibold text-[#b7bbd0]'
          >
            Только различия
            <span
              aria-hidden
              className={cn(
                'rounded-full bg-[#474d64] p-[3px]',
                differences && 'bg-[#8632f4]',
              )}
            >
              <span
                className={cn(
                  'mr-[17px] block size-4 rounded-full bg-white transition-transform',
                  differences && 'translate-x-[17px]',
                )}
              />
            </span>
          </button>
        </div>
        <div className='overflow-x-auto'>
          <div className='min-w-[775px] px-[13px]'>
            <div
              className='mb-[7px] grid min-h-[58px] items-center border-b border-[#292d3f]'
              style={layout}
            >
              <div className='pl-4 text-[15px] font-semibold text-[#a2a9c0]'>
                Действие
              </div>
              {columns.map((role, i) => (
                <div
                  key={role.id}
                  className={cn(
                    'flex min-h-[42px] items-center justify-center rounded-[9px] px-1 text-[15px] font-semibold text-[#b7bbd0]',
                    role.id === current.id && 'bg-[#2b2246] text-[#c1a1ff]',
                  )}
                >
                  {role === owner ? (
                    role.name
                  ) : (
                    <>
                      <select
                        aria-label={'Роль для сравнения ' + (i + 1)}
                        value={role.id}
                        title={role.name}
                        className='min-w-0 truncate bg-transparent py-2 text-center scheme-dark'
                        onChange={(event) => {
                          const id = Number(event.target.value);
                          setPreferred(
                            columns
                              .slice(0, -1)
                              .map((r, index) => (index === i ? id : r.id)),
                          );
                          select({ id, code: code ?? 'grants' });
                        }}
                      >
                        {roles
                          .filter(
                            (r) => r.id === role.id || !columns.includes(r),
                          )
                          .map((r) => (
                            <option
                              className='bg-[#1c2130]'
                              key={r.id}
                              value={r.id}
                            >
                              {r.name}
                            </option>
                          ))}
                      </select>
                      <button
                        type='button'
                        title={'Изменить роль ' + role.name}
                        aria-label={'Изменить роль ' + role.name}
                        className='grid size-8 shrink-0 place-items-center rounded-lg hover:bg-white/10'
                        onClick={() => edit(role)}
                      >
                        <LuPencil aria-hidden size={14} />
                      </button>
                    </>
                  )}
                </div>
              ))}
            </div>
            {visible.map(([key, name, Icon]) => (
              <div
                key={key}
                className={cn(
                  'grid min-h-[46px] border-b border-[#292d3f] last:border-0',
                  key === code && 'rounded-[9px] bg-[#282042]',
                )}
                style={layout}
              >
                <div className='flex items-center gap-3 px-4 py-1 font-medium text-[#b7bbd0]'>
                  <Icon
                    aria-hidden
                    className='shrink-0 text-[#a2a9c0]'
                    size={17}
                  />
                  {name}
                </div>
                {columns.map((role) => (
                  <button
                    type='button'
                    key={role.id}
                    title={role.name + ' · ' + name}
                    aria-label={[role.name, name, status(role, key)].join(
                      ' · ',
                    )}
                    onClick={() => select({ id: role.id, code: key })}
                    aria-pressed={active(role, key)}
                    className={cn(
                      'grid place-items-center hover:bg-[#c1a1ff]/10 focus-visible:-outline-offset-2',
                      current.id === role.id && 'bg-[#c1a1ff]/5',
                      active(role, key) &&
                        'rounded-lg bg-[#c1a1ff]/10 ring-1 ring-[#7651b9] ring-inset',
                    )}
                  >
                    <SymbolBadge state={status(role, key)} />
                  </button>
                ))}
              </div>
            ))}
            {!visible.length && (
              <p role='status' className='p-5'>
                Выбранные роли совпадают по правам.
              </p>
            )}
          </div>
        </div>
        <div className='mt-auto flex flex-wrap items-center justify-between gap-4 border-t border-[#292d3f] px-6 py-[25px] text-[15px] font-medium text-[#b7bbd0]'>
          {(Object.keys(symbols) as Access[]).map((label) => (
            <span className='inline-flex items-center gap-2' key={label}>
              <SymbolBadge state={label} />
              {label}
            </span>
          ))}
          <button
            type='button'
            className='inline-flex items-center gap-2 text-[#c1a1ff]'
            onClick={() => edit()}
          >
            <LuPlus aria-hidden />
            Создать роль
          </button>
        </div>
      </section>
      {code && (
        <Compare
          role={current}
          code={code}
          members={members}
          rules={rules}
          edit={edit}
        />
      )}
    </div>
  );
}

function Info({
  Icon,
  label,
  text,
}: {
  Icon: IconType;
  label: string;
  text: string;
}) {
  return (
    <div className='flex gap-4'>
      <span className='grid size-[42px] shrink-0 place-items-center rounded-[10px] bg-[#c1a1ff]/10 text-[#c1a1ff]'>
        <Icon aria-hidden size={18} />
      </span>
      <div>
        <h3 className='text-[17px] leading-[26px] font-semibold'>{label}</h3>
        <p className='mt-1 text-[15px] leading-[22px] text-[#b7bbd0]'>{text}</p>
      </div>
    </div>
  );
}

const topics = [
  [
    'Назначение ролей',
    'Кто может выдавать доступ',
    LuUserCog,
    [
      [
        'Сотрудников назначает суперадмин',
        'Суперадмин выбирает участника, роль и разделы, фиксирует основание и подтверждает действие паролем.',
      ],
      [
        'Роль на форуме и доступ к панели',
        'Статус модератора на форуме сам по себе не даёт прав управления. Для этого нужно отдельное назначение.',
      ],
      [
        'Суперадмина назначают разработчики',
        'Роль владельца задаётся в базе данных. В интерфейсе её нельзя выдать или снять.',
      ],
    ],
  ],
  [
    'Важные функции',
    'Границы доступа сотрудников',
    LuLockKeyhole,
    [
      [
        'Настройки платформы',
        'Изменения функций сайта доступны только суперадмину.',
      ],
      [
        'Разделы и фильтры',
        'Для управления разделами и настройками наблюдения нужны соответствующее право и доступ ко всем разделам.',
      ],
      [
        'Доступ к поддержке',
        'Категории поддержки назначаются отдельно. Сотрудник без прав модерации может работать с обращениями.',
      ],
    ],
  ],
  [
    'Блокировки и апелляции',
    'Решения и их пересмотр',
    LuScale,
    [
      [
        'Ограничения',
        'Права зависят от уровня роли. Сотрудник не может применить меры к себе, сотруднику того же или более высокого уровня.',
      ],
      [
        'Границы разделов',
        'Сотрудник рассматривает дела в назначенных разделах. Блокировки и муты действуют на всём форуме.',
      ],
      [
        'Пересмотр',
        'Для рассмотрения апелляции нужен доступ к соответствующему разделу. Своё решение пересматривать нельзя.',
      ],
    ],
  ],
  [
    'Статистика и приватность',
    'Видимость данных',
    LuShieldCheck,
    [
      [
        'Доступ к команде',
        'Состав команды и показатели качества доступны только суперадмину.',
      ],
      [
        'Статус «В сети»',
        'Показываем сотрудников с действующим сеансом и посещением за последние пять минут.',
      ],
      [
        'Качество решений',
        'Статистика отмен и просрочек помогает проверить работу. Она не приводит к автоматической блокировке.',
      ],
    ],
  ],
  [
    'Журнал действий',
    'Изменения и их авторы',
    LuHistory,
    [
      [
        'История ролей',
        'В истории видны назначение, изменение, приостановка и отзыв доступа, а также изменения ролей.',
      ],
      [
        'Основание',
        'При изменении прав обязательно указывают причину. Её сохраняют вместе с датой и именем сотрудника.',
      ],
      [
        'Приостановка доступа',
        'Приостановка не блокирует аккаунт и сохраняет историю действий сотрудника.',
      ],
    ],
  ],
] as const;

export function StaffRules({ back }: { back: () => void }) {
  const [index, select] = useState(0);
  const [name, subtitle, Icon, items] = topics[index];
  return (
    <div className='grid gap-5 lg:grid-cols-[minmax(0,612fr)_minmax(0,895fr)]'>
      <section className={frame}>
        <h2 className={cn(heading, 'border-b border-[#292d3f] px-6 py-5')}>
          Правила доступа
        </h2>
        <div className='grid gap-2 p-3.5'>
          {topics.map(([title, hint, Symbol], i) => (
            <button
              key={title}
              type='button'
              aria-pressed={i === index}
              onClick={() => select(i)}
              className={cn(
                'flex min-h-[102px] items-center gap-4 rounded-xl border border-[#292d3f] bg-[#121521] px-4 py-3 text-left hover:border-[#7350af]',
                i === index && 'border-[#7350af] bg-[#292143]',
              )}
            >
              <Symbol
                aria-hidden
                className='shrink-0 text-[#c1a1ff]'
                size={20}
              />
              <span className='grow'>
                <span className='block text-lg font-semibold'>{title}</span>
                <span className='mt-1 block text-[15px] text-[#b7bbd0]'>
                  {hint}
                </span>
              </span>
              <LuChevronRight aria-hidden />
            </button>
          ))}
        </div>
        <div className={footer}>
          <button type='button' className={button} onClick={back}>
            <LuArrowLeft aria-hidden />К матрице прав
          </button>
        </div>
      </section>
      <article className={frame}>
        <Cover title={name} subtitle={subtitle} Icon={Icon} />
        <div className='grid gap-6 p-6 sm:gap-10'>
          {items.map(([label, text]) => (
            <div key={label} className='border-b border-[#292d3f] pb-6'>
              <Info Icon={LuShieldCheck} label={label} text={text} />
            </div>
          ))}
          <p className='rounded-xl border border-[#c1a1ff]/25 bg-[#c1a1ff]/5 p-5 text-[#e6dffc]'>
            Фактические права зависят от роли, срока назначения и доступных
            разделов. Проверяйте их в карточке сотрудника.
          </p>
        </div>
      </article>
    </div>
  );
}
