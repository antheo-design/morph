import { getDocumentAsync } from 'expo-document-picker';
import { accepts, acceptedTypes } from './form-files';
import type { PickedFile } from './form-scope';

/** Asks for files from the phone's Files app; null when nothing was chosen. */
export async function pickDocuments(accept: string | undefined, multiple: boolean): Promise<PickedFile[] | null> {
  const result = await getDocumentAsync({ type: acceptedTypes(accept), multiple });
  if (result.canceled) return null;
  return result.assets
    .map((asset) => ({ name: asset.name, size: asset.size ?? 0, type: asset.mimeType ?? '', lastModified: asset.lastModified, uri: asset.uri }))
    .filter((file) => accepts(accept, file));
}
