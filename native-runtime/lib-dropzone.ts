import { useCallback, useRef, useState } from 'react';
import type { PressHandler } from './element-events';
import { pickDocuments } from './form-file-documents';
import type { PickedFile } from './form-scope';

/** `react-dropzone`. Nothing is dragged into an app: a press on the box, or `open()`, asks for files as the phone does. */

export interface FileError {
  message: string;
  code: string;
}
export interface FileRejection {
  file: PickedFile;
  errors: readonly FileError[];
}
export enum ErrorCode {
  FileInvalidType = 'file-invalid-type',
  FileTooLarge = 'file-too-large',
  FileTooSmall = 'file-too-small',
  TooManyFiles = 'too-many-files',
}
export type Accept = Record<string, readonly string[]>;
export type FileWithPath = PickedFile;

export interface DropzoneOptions {
  accept?: Accept;
  multiple?: boolean;
  /** 0 for as many as one likes */
  maxFiles?: number;
  minSize?: number;
  maxSize?: number;
  disabled?: boolean;
  noClick?: boolean;
  noKeyboard?: boolean;
  noDrag?: boolean;
  validator?: ((file: PickedFile) => FileError | readonly FileError[] | null) | null;
  onDrop?: (accepted: PickedFile[], rejections: FileRejection[], event: unknown) => void;
  onDropAccepted?: (accepted: PickedFile[], event: unknown) => void;
  onDropRejected?: (rejections: FileRejection[], event: unknown) => void;
  onFileDialogOpen?: () => void;
  onFileDialogCancel?: () => void;
}


export interface DropzoneState {
  /** the handler of the box; what else the box is given is written on it */
  getRootProps: (own?: { onClick?: PressHandler }) => { onClick?: PressHandler };
  open: () => void;
  acceptedFiles: readonly PickedFile[];
  fileRejections: readonly FileRejection[];
  isFocused: boolean;
  isFileDialogActive: boolean;
  isDragActive: boolean;
  isDragAccept: boolean;
  isDragReject: boolean;
}

/** `{ 'image/*': ['.png'], 'application/pdf': [] }` as an `accept` has it. */
const written = (accept: Accept | undefined): string | undefined => {
  const all = Object.entries(accept ?? {}).flatMap(([type, endings]) => (endings.length ? endings : [type]));
  return all.length ? all.join(',') : undefined;
};

function wrongWith(file: PickedFile, { minSize = 0, maxSize = Infinity, validator }: DropzoneOptions): FileError[] {
  const errors: FileError[] = [];
  if (file.size > maxSize) errors.push({ code: ErrorCode.FileTooLarge, message: `File is larger than ${maxSize} ${maxSize === 1 ? 'byte' : 'bytes'}` });
  if (file.size < minSize) errors.push({ code: ErrorCode.FileTooSmall, message: `File is smaller than ${minSize} ${minSize === 1 ? 'byte' : 'bytes'}` });
  return [...errors, ...[validator?.(file) ?? []].flat()];
}

export function useDropzone(options: DropzoneOptions = {}): DropzoneState {
  const { disabled = false, noClick = false } = options;
  const [{ accepted, rejected }, setFiles] = useState<{ accepted: PickedFile[]; rejected: FileRejection[] }>({ accepted: [], rejected: [] });
  const [isFileDialogActive, setActive] = useState(false);
  const latest = useRef(options);
  latest.current = options;
  const open = useCallback(async () => {
    const { accept, multiple = true, maxFiles = 0, onFileDialogOpen, onFileDialogCancel } = latest.current;
    onFileDialogOpen?.();
    setActive(true);
    const files = await pickDocuments(written(accept), multiple).finally(() => setActive(false));
    const now = latest.current;
    if (!files) return void onFileDialogCancel?.();
    const [good, bad]: [PickedFile[], FileRejection[]] = [[], []];
    for (const file of files) {
      const errors = wrongWith(file, now);
      if (errors.length) bad.push({ file, errors });
      else good.push(file);
    }
    if (multiple && maxFiles > 0 && good.length > maxFiles) for (const file of good.splice(0)) bad.push({ file, errors: [{ code: ErrorCode.TooManyFiles, message: 'Too many files' }] });
    setFiles({ accepted: good, rejected: bad });
    now.onDrop?.(good, bad, null);
    if (bad.length) now.onDropRejected?.(bad, null);
    if (good.length) now.onDropAccepted?.(good, null);
  }, []);
  const ask = useCallback(() => void (latest.current.disabled || open()), [open]);
  const getRootProps = useCallback(
    ({ onClick }: { onClick?: PressHandler } = {}): { onClick?: PressHandler } => {
      if (disabled || noClick) return disabled ? {} : { onClick };
      return {
        onClick: (event) => {
          onClick?.(event);
          if (!event.defaultPrevented) ask();
        },
      };
    },
    [disabled, noClick, ask],
  );
  return { getRootProps, open: ask, acceptedFiles: accepted, fileRejections: rejected, isFocused: false, isFileDialogActive, isDragActive: false, isDragAccept: false, isDragReject: false };
}
