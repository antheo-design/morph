import { launchImageLibraryAsync, type MediaType } from 'expo-image-picker';
import type { PickedFile } from './form-scope';

/** Asks for pictures or films from the phone's library, for an input that accepts only those; null when nothing was chosen. */
export async function pickPhotos(accept: string | undefined, multiple: boolean): Promise<PickedFile[] | null> {
  const wanted = accept ?? 'image/*';
  const mediaTypes: MediaType[] = [...(/image/.test(wanted) ? (['images'] as const) : []), ...(/video/.test(wanted) ? (['videos'] as const) : [])];
  const result = await launchImageLibraryAsync({ mediaTypes, allowsMultipleSelection: multiple, quality: 1 });
  if (result.canceled) return null;
  return result.assets.map((asset) => {
    const name = asset.fileName ?? asset.uri.split('/').pop() ?? 'photo';
    return { name, size: asset.fileSize ?? 0, type: asset.mimeType ?? '', lastModified: Date.now(), uri: asset.uri };
  });
}
