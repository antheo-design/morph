import type { PickedFile, PickedFiles } from './form-scope';

/** Files as a browser's FileList: a list that also has `item()`. */
export function fileList(files: readonly PickedFile[]): PickedFiles {
  return Object.assign([...files], { item: (index: number) => files[index] ?? null });
}

/** `accept` as the types a phone's picker takes: `.pdf` has none of its own there, so it lets every file through. */
export function acceptedTypes(accept: string | undefined): string[] {
  const types = (accept ?? '').split(',').map((part) => part.trim().toLowerCase()).filter(Boolean);
  const known: Record<string, string> = { '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.csv': 'text/csv', '.txt': 'text/plain', '.json': 'application/json', '.zip': 'application/zip', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.xls': 'application/vnd.ms-excel', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
  const mapped = types.map((type) => (type.startsWith('.') ? known[type] : type));
  return !mapped.length || mapped.some((type) => !type) ? ['*/*'] : [...new Set(mapped as string[])];
}

/** Whether a file is one that `accept` lets through; a picker may show more than it. */
export function accepts(accept: string | undefined, file: { name: string; type: string }): boolean {
  const rules = (accept ?? '').split(',').map((part) => part.trim().toLowerCase()).filter(Boolean);
  if (!rules.length) return true;
  return rules.some((rule) => (rule.startsWith('.') ? file.name.toLowerCase().endsWith(rule) : rule.endsWith('/*') ? file.type.startsWith(rule.slice(0, -1)) : rule === '*' || file.type === rule));
}
