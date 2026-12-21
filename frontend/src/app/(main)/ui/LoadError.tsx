export default function LoadError({
  message,
  retry,
}: {
  message: string;
  retry: () => void;
}) {
  return (
    <div role='alert' className='bg-dark-1b/50 rounded-xl p-6'>
      {message}{' '}
      <button
        type='button'
        className='text-purple-86 underline'
        onClick={() => retry()}
      >
        Попробовать снова
      </button>
    </div>
  );
}
