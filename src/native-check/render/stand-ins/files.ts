import { createHash } from 'node:crypto';
import { RenderError } from '../errors.js';
import type { NativeAnswers } from './native.js';

type Content = string | Uint8Array | ArrayBuffer;
interface Writing { encoding?: 'utf8' | 'base64'; append?: boolean }

const HOME = 'file:///data/app/';
const parentOf = (uri: string): string => uri.slice(0, uri.replace(/\/$/, '').lastIndexOf('/') + 1);
const folder = (uri: string): string => (uri.endsWith('/') ? uri : `${uri}/`);

/**
 * The files of the app, kept in memory for as long as the component is on the simulated phone. As on a phone, a file that
 * is not there cannot be read, nor one written in a folder that is not there, nor anything that is not a `file://`.
 */
export function fileSystem(): NativeAnswers {
  const files = new Map<string, Buffer>();
  const folders = new Set([HOME, `${HOME}cache/`, `${HOME}documents/`, `${HOME}bundle/`]);
  const no = (what: string): never => {
    throw new RenderError('thrown', `expo-file-system: ${what}`);
  };

  abstract class Place {
    uri: string;
    constructor(uri: string) {
      this.uri = uri;
    }
    validatePath(): void {
      if (!/^(?:file|content|asset):\/\//.test(this.uri)) no(`${this.uri} is not the address of a file on the phone.`);
    }
    protected target(to: Place): string {
      return to instanceof FileSystemDirectory ? folder(to.uri) + (this.uri.replace(/\/$/, '').split('/').pop() ?? '') : to.uri;
    }
    async copy(to: Place): Promise<void> { this.copySync(to); }
    async move(to: Place): Promise<void> { this.moveSync(to); }
    moveSync(to: Place): void {
      const uri = this.target(to);
      this.copySync(to);
      this.delete();
      this.uri = uri;
    }
    rename(name: string): void {
      this.moveSync(new FileSystemFile(parentOf(this.uri) + name));
    }
    abstract copySync(to: Place): void;
    abstract delete(): void;
  }

  class FileSystemFile extends Place {
    private read(): Buffer { return files.get(this.uri) ?? no(`${this.uri} is not there, so it cannot be read.`); }
    get exists(): boolean { return files.has(this.uri); }
    get size(): number { return files.get(this.uri)?.length ?? 0; }
    get md5(): string | null { return this.exists ? createHash('md5').update(this.read()).digest('hex') : null; }
    get type(): string { return ''; }
    create({ overwrite = false, intermediates = false }: { overwrite?: boolean; intermediates?: boolean } = {}): void {
      if (this.exists && !overwrite) no(`${this.uri} is there already.`);
      if (intermediates) new FileSystemDirectory(parentOf(this.uri)).create({ intermediates: true, idempotent: true });
      this.writeSync('');
    }
    writeSync(content: Content, { encoding = 'utf8', append = false }: Writing = {}): void {
      if (!folders.has(parentOf(this.uri))) no(`the folder of ${this.uri} is not there.`);
      const bytes = typeof content === 'string' ? Buffer.from(content, encoding) : ArrayBuffer.isView(content) ? Buffer.from(content.buffer, content.byteOffset, content.byteLength) : Buffer.from(new Uint8Array(content));
      files.set(this.uri, Buffer.concat([append ? (files.get(this.uri) ?? Buffer.alloc(0)) : Buffer.alloc(0), bytes]));
    }
    async write(content: Content, options?: Writing): Promise<void> { this.writeSync(content, options); }
    textSync(): string { return this.read().toString('utf8'); }
    base64Sync(): string { return this.read().toString('base64'); }
    bytesSync(): Uint8Array { return new Uint8Array(this.read()); }
    async text(): Promise<string> { return this.textSync(); }
    async base64(): Promise<string> { return this.base64Sync(); }
    async bytes(): Promise<Uint8Array> { return this.bytesSync(); }
    copySync(to: Place): void { new FileSystemFile(this.target(to)).writeSync(this.read()); }
    delete(): void { files.delete(this.uri) || no(`${this.uri} is not there, so it cannot be deleted.`); }
    info(): object { return this.exists ? { exists: true, uri: this.uri, size: this.size, md5: this.md5 } : { exists: false }; }
    async canPreview(): Promise<boolean> { return this.exists; }
    async preview(): Promise<void> {}
    // the simulated phone is on no network
    static async downloadFileAsync(address: string): Promise<never> { return no(`${address} cannot be reached.`); }
    static async pickFileAsync(): Promise<object> { return { canceled: true, result: null }; }
  }

  class FileSystemDirectory extends Place {
    constructor(uri: string) {
      super(folder(uri));
    }
    private inside = <T>(all: Iterable<T>, uriOf: (one: T) => string): T[] => [...all].filter((one) => uriOf(one).startsWith(this.uri) && uriOf(one) !== this.uri);
    get exists(): boolean { return folders.has(this.uri); }
    get size(): number { return this.inside(files, ([uri]) => uri).reduce((sum, [, { length }]) => sum + length, 0); }
    create({ intermediates = false, idempotent = false }: { intermediates?: boolean; idempotent?: boolean } = {}): void {
      if (this.exists) return idempotent ? undefined : no(`${this.uri} is there already.`);
      const around = parentOf(this.uri);
      if (!folders.has(around)) {
        if (!intermediates || !around.startsWith(HOME)) no(`the folder of ${this.uri} is not there.`);
        new FileSystemDirectory(around).create({ intermediates });
      }
      folders.add(this.uri);
    }
    createFile(name: string): FileSystemFile {
      const file = new FileSystemFile(this.uri + name);
      file.create();
      return file;
    }
    createDirectory(name: string): FileSystemDirectory {
      const made = new FileSystemDirectory(this.uri + name);
      made.create();
      return made;
    }
    listAsRecords(): { isDirectory: boolean; uri: string }[] {
      if (!this.exists) no(`${this.uri} is not there, so it cannot be listed.`);
      const all = [...this.inside(files.keys(), String).map((uri) => ({ isDirectory: false, uri })), ...this.inside(folders, String).map((uri) => ({ isDirectory: true, uri }))];
      return all.filter(({ uri }) => parentOf(uri) === this.uri);
    }
    copySync(to: Place): void {
      const into = folder(this.target(to));
      new FileSystemDirectory(into).create({ intermediates: true, idempotent: true });
      for (const uri of this.inside(folders, String).sort()) folders.add(into + uri.slice(this.uri.length));
      for (const [uri, bytes] of this.inside(files, ([one]) => one)) files.set(into + uri.slice(this.uri.length), bytes);
    }
    delete(): void {
      if (!this.exists) no(`${this.uri} is not there, so it cannot be deleted.`);
      for (const [uri] of this.inside(files, ([one]) => one)) files.delete(uri);
      for (const uri of this.inside(folders, String)) folders.delete(uri);
      folders.delete(this.uri);
    }
    info(): object { return this.exists ? { exists: true, uri: this.uri, size: this.size } : { exists: false }; }
  }

  return {
    FileSystemFile,
    FileSystemDirectory,
    cacheDirectory: `${HOME}cache/`,
    documentDirectory: `${HOME}documents/`,
    bundleDirectory: `${HOME}bundle/`,
    appleSharedContainers: {},
    totalDiskSpace: 64e9,
    availableDiskSpace: 32e9,
    info: (uri: string) => ({ exists: files.has(uri) || folders.has(folder(uri)), isDirectory: folders.has(folder(uri)) || (files.has(uri) ? false : null) }),
  };
}
