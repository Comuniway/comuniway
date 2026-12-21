import { Bone } from '@/shared/ui';

export function DashboardSkeleton() {
  return (
    <div role='status' className='grid gap-y-5'>
      <span className='sr-only'>Загрузка списка…</span>
      {[0, 1, 2].map((key) => (
        <div key={key} className='space-y-2'>
          <Bone className='h-5 w-3/4 rounded' />
          <Bone className='h-4 w-1/3 rounded' />
        </div>
      ))}
    </div>
  );
}
