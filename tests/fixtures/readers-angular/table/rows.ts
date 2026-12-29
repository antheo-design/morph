export interface Row {
  id: string;
  kind: 'note' | 'sum' | 'other';
  text: string;
  value: number;
  tags: string[];
}

export function total(rows: Row[]): number {
  return rows.reduce((sum, row) => sum + row.value, 0);
}
