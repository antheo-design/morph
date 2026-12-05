import { useRef, useState, type DragEvent } from 'react';
import { CloudUpload, FileText, X } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface DropzoneProps {
  accept?: string;
  maxSizeMb?: number;
  multiple?: boolean;
  hint?: string;
  onFiles?: (files: File[]) => void;
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function Dropzone({ accept = 'image/*,.pdf', maxSizeMb = 10, multiple = true, hint, onFiles }: DropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);

  function handleFiles(list: FileList | null) {
    if (!list) return;
    const incoming = Array.from(list);
    const tooBig = incoming.find((f) => f.size > maxSizeMb * 1024 * 1024);
    if (tooBig) {
      setError(`${tooBig.name} is larger than ${maxSizeMb} MB`);
      return;
    }
    setError(null);
    const next = multiple ? [...files, ...incoming] : incoming.slice(0, 1);
    setFiles(next);
    onFiles?.(next);
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(false);
    handleFiles(event.dataTransfer.files);
  }

  return (
    <div className="w-96 space-y-3">
      <div
        role="button"
        tabIndex={0}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={onDrop}
        className={cn(
          'flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-8 text-center transition-colors',
          isDragging ? 'border-indigo-400 bg-indigo-50' : 'border-zinc-300 bg-zinc-50/50 hover:border-zinc-400 hover:bg-zinc-50',
          error && 'border-red-300',
        )}
      >
        <CloudUpload className={cn('h-8 w-8', isDragging ? 'text-indigo-500' : 'text-zinc-400')} />
        <p className="mt-3 text-sm text-zinc-700">
          <span className="font-semibold text-zinc-900">Click to upload</span> or drag and drop
        </p>
        <p className="mt-1 text-xs text-zinc-500">{hint ?? `Up to ${maxSizeMb} MB each`}</p>
        <input ref={inputRef} type="file" accept={accept} multiple={multiple} className="sr-only" onChange={(e) => handleFiles(e.target.files)} />
      </div>
      {error && <p className="text-xs text-red-600">{error}</p>}
      {files.length > 0 && (
        <ul className="space-y-1.5">
          {files.map((file, i) => (
            <li key={`${file.name}-${i}`} className="flex items-center gap-2 rounded-md border border-zinc-200 px-3 py-2 text-sm">
              <FileText className="h-4 w-4 text-zinc-400" />
              <span className="flex-1 truncate text-zinc-800">{file.name}</span>
              <span className="text-xs text-zinc-500">{formatBytes(file.size)}</span>
              <button type="button" aria-label={`Remove ${file.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))} className="text-zinc-400 hover:text-zinc-700">
                <X className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
