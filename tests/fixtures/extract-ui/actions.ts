'use server';

export async function archiveOrder(id: string): Promise<{ ok: boolean }> {
  return { ok: id.length > 0 };
}
