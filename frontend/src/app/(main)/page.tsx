import { BsPeopleFill } from 'react-icons/bs';
import { FaShieldAlt } from 'react-icons/fa';
import { LuGlobe } from 'react-icons/lu';
import { RiGraduationCapFill } from 'react-icons/ri';

import {
  CommunityStats,
  ForumHighlights,
  HomeAction,
  SiteName,
} from './ui/ForumHighlights';
import RecentGuides from './ui/RecentGuides';
import HeroSection from './HeroCards';

import ctaImage from '@/shared/assets/images/cta-bg.png';
import logoLetterImage from '@/shared/assets/images/logo-letter.png';
import { Container } from '@/shared/ui';

const whyCards = [
  {
    id: 1,
    Icon: BsPeopleFill,
    title: 'Живое сообщество',
    description: 'Активные участники и дружелюбная атмосфера каждый день',
  },
  {
    id: 2,
    Icon: RiGraduationCapFill,
    title: 'Обмен знаниями',
    description:
      'Задавайте вопросы и получайте ответы от экспертов и участников',
  },
  {
    id: 3,
    Icon: FaShieldAlt,
    title: 'Поддержка идей',
    description: 'Твои идеи видны — предлагай и развивай проект вместе с нами',
  },
  {
    id: 4,
    Icon: LuGlobe,
    title: 'Без границ',
    description:
      'Общайся на любые темы и находи единомышленников по всему миру',
  },
] as const;

export default function Home() {
  return (
    <Container>
      <section
        aria-labelledby='hero-heading'
        className='relative overflow-hidden'
      >
        <div
          aria-hidden='true'
          className='pointer-events-none absolute inset-0 bg-contain bg-center bg-no-repeat opacity-20 lg:hidden'
          style={{
            backgroundImage: `url(${logoLetterImage.src})`,
            backgroundRepeat: 'no-repeat',
            backgroundPosition: 'center',
          }}
        />

        <div className='relative flex flex-col items-start justify-between gap-10 py-16 lg:flex-row lg:items-center lg:py-20'>
          <div className='flex max-w-137.5 flex-col gap-y-6'>
            <h1
              id='hero-heading'
              className='text-5xl leading-tight font-semibold lg:text-6xl'
            >
              Общайся.
              <br />
              Делись идеями.
              <br />
              Будь частью
              <br />
              <span className='text-purple-67 wrap-anywhere'>
                <SiteName />
              </span>
            </h1>

            <p className='text-gray-light leading-6'>
              <span className='font-medium wrap-anywhere'>
                <SiteName />
              </span>{' '}
              — это форум для тех, кто ценит живое общение, обмен знаниями и
              поддержку сообщества. Присоединяйся и стань частью чего-то
              большего.
            </p>

            <HomeAction />
          </div>

          <HeroSection className='hidden lg:flex' />
        </div>
      </section>

      <ForumHighlights />

      <section aria-labelledby='why-heading' className='mt-16'>
        <h2 id='why-heading' className='mb-10 text-xl font-bold lg:text-2xl'>
          Почему выбирают нас?
        </h2>
        <ul className='grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4'>
          {whyCards.map(({ id, Icon, title, description }) => (
            <li
              key={id}
              className='bg-dark-1b/50 flex flex-col items-center gap-y-5 rounded-xl px-5 py-12.5 text-center'
            >
              <Icon size={40} className='text-purple-67' aria-hidden='true' />
              <div className='flex flex-col gap-y-1'>
                <h3 className='text-[18px] font-bold'>{title}</h3>
                <p className='text-gray-9e text-[16px] leading-5'>
                  {description}
                </p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <CommunityStats />
      <RecentGuides />

      <section aria-labelledby='cta-heading' className='mt-16'>
        <div
          className='bg-gradient-purple-2 relative overflow-hidden rounded-t-2xl px-10 py-15'
          style={{
            backgroundImage: `url(${ctaImage.src})`,
            backgroundRepeat: 'no-repeat',
            backgroundSize: 'cover',
            backgroundPosition: 'right',
          }}
        >
          <div className='max-w-lg'>
            <HomeAction banner />
          </div>
        </div>
      </section>
    </Container>
  );
}
