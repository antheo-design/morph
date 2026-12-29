import { createAudioPlayer, type AudioPlayer, type AudioStatus } from 'expo-audio';

/** What a sound tells: `sound.addEventListener('ended', …)`, `sound.onended = …`. */
export interface SoundEvent {
  readonly type: string;
  readonly target: Audio;
  readonly currentTarget: Audio;
}
type Heard = (event: SoundEvent) => unknown;
type Listener = Heard | { handleEvent: Heard };

/** What is told once a sound is known to be there, in this order. */
const LOADED = ['durationchange', 'loadedmetadata', 'loadeddata', 'canplay', 'canplaythrough'];

/** One stretch from the start to where the sound is loaded, as `buffered` and `seekable` give it. */
const stretch = (end: number): { readonly length: number; start(index: number): number; end(index: number): number } => ({ length: end > 0 ? 1 : 0, start: () => 0, end: () => end });

/**
 * `new Audio(address)`. A browser forgets a sound nobody holds; a phone's player has to be let go of, so there is one only
 * while the sound plays, or while somebody who listens waits to hear how long it is: pausing or finishing removes it and
 * remembers where it was.
 */
export class Audio {
  onended: Heard | null = null;
  onplay: Heard | null = null;
  onplaying: Heard | null = null;
  onpause: Heard | null = null;
  ontimeupdate: Heard | null = null;
  ondurationchange: Heard | null = null;
  onloadedmetadata: Heard | null = null;
  onloadeddata: Heard | null = null;
  oncanplay: Heard | null = null;
  oncanplaythrough: Heard | null = null;
  onemptied: Heard | null = null;
  onseeking: Heard | null = null;
  onseeked: Heard | null = null;
  onvolumechange: Heard | null = null;
  onratechange: Heard | null = null;
  onerror: Heard | null = null;
  /** `none`: nothing is loaded before it plays */
  preload: string = 'auto';
  autoplay = false;
  crossOrigin: string | null = null;
  /** the speed the next sound begins with */
  defaultPlaybackRate = 1;
  /** it has played to its end */
  ended = false;
  error: { readonly code: number; readonly message: string } | null = null;
  private player: AudioPlayer | null = null;
  private isOn = false;
  private isLoaded = false;
  private length = NaN;
  private at = 0;
  private level = 1;
  private rate = 1;
  private repeats = false;
  private silent = false;
  private readonly listeners = new Map<string, Set<Listener>>();
  /** who waits to hear that it plays, or that it cannot */
  private waiting: { done: () => void; fail: (why: Error) => void }[] = [];

  /** an address, or a file of the app: `new Audio(require('./pop.mp3'))` */
  constructor(private address: string | number = '') {}

  get src(): string {
    return String(this.address);
  }

  set src(address: string | number) {
    this.address = address;
    this.load();
    if (this.autoplay) void this.play().catch(() => {});
  }

  get currentSrc(): string {
    return this.src;
  }

  play(): Promise<void> {
    if (this.address === '') return Promise.reject(Object.assign(new Error('The sound has no address.'), { name: 'NotSupportedError' }));
    const player = this.player ?? this.open();
    const wasOn = this.isOn;
    this.isOn = true;
    this.ended = false;
    player.play();
    if (!wasOn) {
      this.tell('play');
      this.tell('playing');
    }
    // nothing more is heard of one that is loaded before it is late
    return player.isLoaded === false && !this.isLoaded ? new Promise((done, fail) => this.waiting.push({ done, fail })) : Promise.resolve();
  }

  pause(): void {
    if (!this.player || !this.isOn) return;
    this.at = this.player.currentTime;
    this.player.pause();
    this.letGo();
    this.tell('pause');
  }

  /** Begins again with the address it has now. */
  load(): void {
    const wasThere = this.player !== null || this.isLoaded;
    const wasOn = this.isOn;
    this.letGo();
    this.at = 0;
    this.isLoaded = false;
    this.length = NaN;
    this.ended = false;
    this.error = null;
    this.playbackRate = this.defaultPlaybackRate;
    if (wasThere) this.later('emptied', ...(wasOn ? ['timeupdate'] : []));
    this.prepare();
  }

  private open(): AudioPlayer {
    const player = createAudioPlayer(this.address, { updateInterval: 250 });
    player.volume = this.level;
    player.loop = this.repeats;
    player.muted = this.silent;
    if (this.rate !== 1) player.setPlaybackRate(this.rate);
    player.addListener('playbackStatusUpdate', (status) => {
      if (this.player === player) this.hear(status);
    });
    if (this.at) void player.seekTo(this.at);
    this.player = player;
    return player;
  }

  private hear(status: AudioStatus): void {
    if (status.error) {
      this.error = { code: 4, message: status.error };
      this.letGo(Object.assign(new Error(status.error), { name: 'NotSupportedError' }));
      return this.tell('error');
    }
    if (status.isLoaded && !this.isLoaded) {
      this.isLoaded = true;
      this.length = status.duration;
      for (const type of LOADED) this.tell(type);
    }
    if (status.isLoaded || status.playing) for (const { done } of this.waiting.splice(0)) done();
    if (status.didJustFinish && !status.loop) {
      this.letGo();
      this.at = 0;
      this.ended = true;
      for (const type of ['timeupdate', 'pause', 'ended']) this.tell(type);
    } else if (status.playing) this.tell('timeupdate');
    // somebody only asked how long it is
    else if (this.isLoaded && !this.isOn) this.letGo();
  }

  /** Loads the sound for those who wait to hear that it is there. */
  private prepare(): void {
    if (this.player || this.isLoaded || this.address === '' || this.preload === 'none' || !LOADED.some((type) => this.hears(type))) return;
    this.open();
  }

  private hears(type: string): boolean {
    return !!this.listeners.get(type)?.size || !!(this as unknown as Record<string, unknown>)[`on${type}`];
  }

  private letGo(why: Error = Object.assign(new Error('The sound was stopped before it played.'), { name: 'AbortError' })): void {
    this.player?.remove();
    this.player = null;
    this.isOn = false;
    for (const { fail } of this.waiting.splice(0)) fail(why);
  }

  private tell(type: string): void {
    const event: SoundEvent = { type, target: this, currentTarget: this };
    (this as unknown as Record<string, Heard | null | undefined>)[`on${type}`]?.(event);
    for (const listener of [...(this.listeners.get(type) ?? [])]) typeof listener === 'function' ? listener.call(this, event) : listener.handleEvent(event);
  }

  /** What follows from code that is still running is told after it, as in a browser. */
  private later(...types: string[]): void {
    void Promise.resolve().then(() => types.forEach((type) => this.tell(type)));
  }

  get paused(): boolean {
    return !this.isOn;
  }

  get currentTime(): number {
    return this.player ? this.player.currentTime : this.at;
  }

  set currentTime(seconds: number) {
    this.at = seconds;
    this.ended = false;
    if (this.player) void this.player.seekTo(seconds);
    this.later('seeking', 'timeupdate', 'seeked');
  }

  /** NaN until the sound has been loaded, as in a browser */
  get duration(): number {
    return this.player?.duration || this.length || NaN;
  }

  /** 4 when it can play to its end, 0 before anything is known */
  get readyState(): number {
    return this.isLoaded ? 4 : 0;
  }

  get buffered(): ReturnType<typeof stretch> {
    return stretch(this.isLoaded ? this.length : 0);
  }

  get seekable(): ReturnType<typeof stretch> {
    return this.buffered;
  }

  get volume(): number {
    return this.level;
  }

  set volume(level: number) {
    this.level = level;
    if (this.player) this.player.volume = level;
    this.later('volumechange');
  }

  get playbackRate(): number {
    return this.rate;
  }

  set playbackRate(rate: number) {
    if (rate === this.rate) return;
    this.rate = rate;
    this.player?.setPlaybackRate(rate);
    this.later('ratechange');
  }

  get loop(): boolean {
    return this.repeats;
  }

  set loop(repeats: boolean) {
    this.repeats = repeats;
    if (this.player) this.player.loop = repeats;
  }

  get muted(): boolean {
    return this.silent;
  }

  set muted(silent: boolean) {
    this.silent = silent;
    if (this.player) this.player.muted = silent;
    this.later('volumechange');
  }

  /** `maybe` for the kinds of sound both phones play */
  canPlayType(type: string): 'maybe' | '' {
    return /^audio\/(?:mpeg|mp3|mp4|aac|x-m4a|m4a|wave?|x-wav|flac)\b/i.test(type) ? 'maybe' : '';
  }

  getAttribute(name: string): string | null {
    return name === 'src' && this.address !== '' ? this.src : null;
  }

  setAttribute(name: string, value: string): void {
    if (name === 'src') this.src = value;
    else if (name === 'loop') this.loop = true;
    else if (name === 'preload') this.preload = value;
  }

  /** Without its address nothing is loaded or played again; what plays goes on until `load()` or `pause()`. */
  removeAttribute(name: string): void {
    if (name === 'src') this.address = '';
    else if (name === 'loop') this.loop = false;
  }

  addEventListener(type: string, listener: Listener | null, options?: boolean | { once?: boolean; signal?: AbortSignal }): void {
    if (!listener) return;
    const once = typeof options === 'object' && options.once;
    const heard: Listener = once ? (event) => (this.removeEventListener(type, heard), typeof listener === 'function' ? listener.call(this, event) : listener.handleEvent(event)) : listener;
    this.listeners.set(type, (this.listeners.get(type) ?? new Set()).add(heard));
    if (typeof options === 'object') options.signal?.addEventListener('abort', () => this.removeEventListener(type, heard));
    if (LOADED.includes(type)) this.prepare();
  }

  removeEventListener(type: string, listener: Listener | null): void {
    if (listener) this.listeners.get(type)?.delete(listener);
  }
}
