export function cn(...names: unknown[]): string {
  return names.filter(Boolean).join(' ');
}
