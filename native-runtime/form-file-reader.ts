import { File } from 'expo-file-system';
import type { PickedFile } from './form-scope';

export interface FileReaderEvent {
  readonly type: string;
  readonly target: PickedFileReader;
  readonly currentTarget: PickedFileReader;
}

type Handler = ((event: FileReaderEvent) => unknown) | null;

/** The browser's FileReader for files chosen on the phone. React Native's own reads only what came from the network. */
export class PickedFileReader {
  result: string | ArrayBuffer | null = null;
  error: Error | null = null;
  /** 0 before it starts, 1 while it reads, 2 when it is done */
  readyState: 0 | 1 | 2 = 0;
  onload: Handler = null;
  onerror: Handler = null;
  onloadend: Handler = null;
  onabort: Handler = null;
  private readonly listeners = new Set<[string, NonNullable<Handler>]>();
  private reading = 0;

  readAsText(file: PickedFile): void {
    void this.read(new File(file.uri).text());
  }

  readAsDataURL(file: PickedFile): void {
    void this.read(new File(file.uri).base64().then((data) => `data:${file.type || 'application/octet-stream'};base64,${data}`));
  }

  readAsArrayBuffer(file: PickedFile): void {
    void this.read(new File(file.uri).arrayBuffer());
  }

  abort(): void {
    if (this.readyState !== 1) return;
    this.reading += 1;
    this.readyState = 2;
    this.send('abort', this.onabort);
    this.send('loadend', this.onloadend);
  }

  addEventListener(type: string, handler: NonNullable<Handler>): void {
    this.listeners.add([type, handler]);
  }

  removeEventListener(type: string, handler: NonNullable<Handler>): void {
    for (const entry of this.listeners) if (entry[0] === type && entry[1] === handler) this.listeners.delete(entry);
  }

  private async read(content: Promise<string | ArrayBuffer>): Promise<void> {
    const turn = ++this.reading;
    this.readyState = 1;
    this.result = null;
    this.error = null;
    try {
      const result = await content;
      if (turn !== this.reading) return;
      this.result = result;
    } catch (cause) {
      if (turn !== this.reading) return;
      this.error = cause instanceof Error ? cause : new Error(String(cause));
    }
    this.readyState = 2;
    if (this.error) this.send('error', this.onerror);
    else this.send('load', this.onload);
    this.send('loadend', this.onloadend);
  }

  private send(type: string, handler: Handler): void {
    const event: FileReaderEvent = { type, target: this, currentTarget: this };
    handler?.(event);
    for (const [name, listener] of [...this.listeners]) if (name === type) listener(event);
  }
}
