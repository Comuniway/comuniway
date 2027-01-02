import Link from 'next/link';

import { PostDetailsData } from '../model/post-details.types';

import { ImageReportButton } from '@/features/report';

import { categoryLabel, categoryRoute } from '@/entities/category';
import { PostContent, tagRoute } from '@/entities/post';

import { PreviewImageList, Tag, Tile } from '@/shared/ui';

type PostArticleProps = Pick<
  PostDetailsData,
  'id' | 'author' | 'type' | 'title' | 'content' | 'category' | 'files' | 'tags'
>;

export default function PostArticle({
  id,
  author,
  type,
  title,
  content,
  category,
  files,
  tags,
}: PostArticleProps) {
  return (
    <article className='flex flex-col gap-y-3'>
      <p className='font-(family-name:--font-inter) text-lg font-bold wrap-anywhere sm:text-xl'>
        {type} ·{' '}
        <Link
          href={categoryRoute(category)}
          className='text-pink-86 hover:underline'
        >
          {categoryLabel(category)}
        </Link>
      </p>

      <div className='flex flex-col gap-y-5'>
        <h1 className='text-2xl leading-normal font-bold wrap-anywhere sm:text-4xl'>
          {title}
        </h1>
        {tags.length > 0 && (
          <ul className='flex flex-wrap gap-2'>
            {tags.map((tag) => (
              <li key={tag} className='min-w-0'>
                <Link
                  href={tagRoute(tag)}
                  className='block max-w-full rounded-lg hover:brightness-125'
                >
                  <Tag color='purple' className='max-w-full truncate'>
                    #{tag}
                  </Tag>
                </Link>
              </li>
            ))}
          </ul>
        )}

        <Tile color='solid' radius='md' size='xs'>
          <PostContent content={content} />
          <PreviewImageList urls={files} className='mt-5 flex-wrap gap-y-5' />
          <div className='flex justify-end'>
            <ImageReportButton
              placement='post'
              id={id}
              authorId={Number(author.id)}
              urls={files}
              content={content}
            />
          </div>
        </Tile>
      </div>
    </article>
  );
}
