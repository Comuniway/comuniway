import { useState } from 'react';
import { useFormContext } from 'react-hook-form';
import { useMutation } from '@tanstack/react-query';
import pLimit from 'p-limit';

import type { CreatePostTypes } from './create-post.schema';

import { mediaUploadMutation } from '@/shared/api/generated/@tanstack/react-query.gen';
import { isMediaUrl } from '@/shared/guards/isMediaUrl';

const MAX_FILE_SIZE = 5 * 1024 * 1024;
const MAX_PARALLEL = 3;
// In the Future, we can change it to allow other types of files from 'extensions-file-map.ts', when server will be able to handle them.
const ALLOWED_TYPE = /^(image|video)\//;

type FailedUpload = { id: string; file: File };

export const useUploadMedia = () => {
  const {
    getValues,
    setValue,
    formState: { isSubmitting },
  } = useFormContext<CreatePostTypes>();
  const { mutateAsync } = useMutation(mediaUploadMutation());
  const [limit] = useState(() => pLimit(MAX_PARALLEL));
  const [pending, setPending] = useState(0);
  const [failed, setFailed] = useState<FailedUpload[]>([]);
  const [inputError, setInputError] = useState<string | null>(null);

  const shortName = (name: string) =>
    name.length > 30 ? `${name.slice(0, 20)}…${name.slice(-8)}` : name;

  const listNames = (files: File[]) => {
    const shown = files
      .slice(0, 2)
      .map((f) => shortName(f.name))
      .join(', ');
    return files.length > 2 ? `${shown} и ещё ${files.length - 2}` : shown;
  };

  const uploadOne = async (file: File) => {
    setPending((n) => n + 1);
    try {
      const result = await limit(() =>
        mutateAsync({ body: { content: file } }),
      );
      const url = result?.url;
      if (!url || !isMediaUrl(url)) throw new Error('Invalid media URL');

      // reading and writing without an `await` in between: the operations will not overwrite each other
      const current = getValues('fileUrl') ?? [];
      if (!current.includes(url)) {
        setValue('fileUrl', [...current, url], {
          shouldValidate: true,
          shouldDirty: true,
        });
      }
    } catch {
      setFailed((list) => [...list, { id: crypto.randomUUID(), file }]);
    } finally {
      setPending((n) => n - 1);
    }
  };

  const uploadFiles = (files: File[]) => {
    if (!files.length) return;
    if (isSubmitting) {
      setInputError('Форма отправляется, добавьте файлы позже.');
      return;
    }

    const tooBig: File[] = [];
    const wrongType: File[] = [];
    files.forEach((file) => {
      if (file.size > MAX_FILE_SIZE) tooBig.push(file);
      else if (!ALLOWED_TYPE.test(file.type)) wrongType.push(file);
      else void uploadOne(file);
    });

    const messages: string[] = [];
    if (tooBig.length) messages.push(`Больше 5 МБ: ${listNames(tooBig)}`);
    if (wrongType.length)
      messages.push(`Неподдерживаемый тип: ${listNames(wrongType)}`);

    setInputError(messages.length ? messages.join('. ') : null);
  };

  const retry = (id: string) => {
    const item = failed.find((f) => f.id === id);
    if (!item) return;
    setFailed((list) => list.filter((f) => f.id !== id));
    void uploadOne(item.file);
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    uploadFiles(Array.from(event.target.files ?? []));
    event.target.value = '';
  };

  const handleDragOver = (event: React.DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
  };

  const handleDrop = (event: React.DragEvent<HTMLElement>) => {
    handleDragOver(event);
    uploadFiles(Array.from(event.dataTransfer.files));
  };

  const handlePaste = (event: React.ClipboardEvent<HTMLElement>) => {
    const files = Array.from(event.clipboardData.files);
    if (!files.length) return; // plain text is inserted just as before
    event.preventDefault();
    uploadFiles(files);
  };

  const failedMessage = failed.length
    ? `Не удалось загрузить файлов: ${failed.length}`
    : null;

  return {
    isUploading: pending > 0,
    failedMessage,
    error: [inputError].filter(Boolean).join('\n') || null,
    failed,
    retry,
    clearError: () => {
      setInputError(null);
      setFailed([]);
    },
    handleFileChange,
    handleDrop,
    handleDragOver,
    handlePaste,
  };
};
