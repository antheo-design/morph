/** What both threads of the server know: the one that speaks the protocol (server.ts) and the one the tools run in (tools.ts). */

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

export const isObject = (v: Json | undefined): v is JsonObject => typeof v === 'object' && v !== null && !Array.isArray(v);

export type ToolName = 'morph_convert' | 'morph_prove' | 'morph_verify' | 'morph_gate' | 'morph_learn';

/** The states and the web targets a tool's arguments may name. */
export const STATES = ['idle', 'hover', 'active'] as const;
export const WEB = ['vue', 'svelte', 'angular'] as const;

/** What a tool answers: the text shown, and the same as data. */
export interface ToolOutput {
  text: string;
  structured: Json;
}
