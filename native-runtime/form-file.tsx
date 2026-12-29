import { useRef, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { press, syntheticEvent } from './element-events';
import { viewProps } from './element-props';
import { useField } from './form-field';
import { fileList } from './form-files';
import type { FieldElement, FieldRef, PickedFile, PickedFiles } from './form-scope';
import { ScopedText } from './text-scope';
import type { TextFieldAttributes } from './form-text';

export interface FileFieldProps extends TextFieldAttributes {
  ref?: FieldRef;
  /** what asks the phone for files: `pickDocuments`, or `pickPhotos` for pictures and films */
  pick: (accept: string | undefined, multiple: boolean) => Promise<PickedFile[] | null>;
  textStyle?: StyleProp<TextStyle>;
  /** the look of the button in it (`::file-selector-button`) */
  buttonStyle?: StyleProp<TextStyle>;
  /** the page leaves nothing of the look a browser gives that button */
  plain?: boolean;
}

/** An `<input type="file">`. Hidden, it opens the picker from `ref.current.click()` or its label, as pages often do. */
export function FileField(props: FileFieldProps): ReactNode {
  const { ref, id, name, accept, multiple = false, required, pick, onChange, onInput, onClick, style, textStyle, buttonStyle, plain } = props;
  // on a phone the padding of an axis wins over the shorthand, whichever comes last
  const ownRoom = StyleSheet.flatten(buttonStyle)?.padding !== undefined;
  const [files, setFiles] = useState<PickedFiles>(() => fileList([]));
  const now = useRef(files);
  const put = (next: readonly PickedFile[]): void => {
    now.current = fileList(next);
    setFiles(now.current);
  };
  const choose = async (): Promise<void> => {
    if (field.disabled) return;
    const picked = await pick(accept, multiple);
    if (!picked) return;
    put(picked);
    onInput?.(syntheticEvent('input', field.element(), null));
    onChange?.(syntheticEvent('change', field.element(), null));
  };
  const field = useField(
    {
      id, name, type: 'file', disabled: props.disabled,
      read: () => now.current[0]?.name ?? '',
      // a file field can only be emptied, not filled, by code
      write: (value) => value === '' && put([]),
      entries: () => now.current.map(({ name: file, type, uri }) => ({ name: file, type, uri })),
      reset: () => put([]),
      problem: () => (required && !now.current.length ? 'Please select a file.' : null),
      press: () => void choose(),
      element: { files: { configurable: true, get: () => now.current } },
    },
    ref,
  );
  const chosen = files.length === 1 ? files[0]?.name : files.length ? `${files.length} files` : 'No file chosen';
  return (
    <Pressable
      role="button"
      {...viewProps(props)}
      ref={(node) => (node ? field.ref(node as FieldElement) : undefined)}
      id={id}
      aria-label={props['aria-label'] ?? field.label}
      disabled={field.disabled}
      onPress={press(onClick, () => void choose())}
      style={[styles.box, plain && styles.close, style as StyleProp<ViewStyle>]}
    >
      <ScopedText style={[!plain && styles.button, !plain && !ownRoom && styles.room, textStyle, buttonStyle]}>{multiple ? 'Choose files' : 'Choose file'}</ScopedText>
      <ScopedText numberOfLines={1} style={[styles.name, textStyle]}>{chosen}</ScopedText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  box: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  close: { gap: 4 },
  button: { borderWidth: 1, borderColor: '#767676', borderRadius: 4, backgroundColor: '#efefef' },
  room: { paddingHorizontal: 8, paddingVertical: 4 },
  name: { flexShrink: 1 },
});
