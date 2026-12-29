import type ts from 'typescript';
import type { NativeProgram } from './program.js';

/**
 * Answers a question about each node of a program once. A node asked about again while its answer is being worked out
 * (a component that draws itself, two names that hold each other) adds nothing the second time, so every walk ends.
 */
export function once<N extends ts.Node, T>(answer: (program: NativeProgram, node: N) => T[]): (program: NativeProgram, node: N) => readonly T[] {
  const programs = new WeakMap<NativeProgram, Map<N, readonly T[]>>();
  return (program, node) => {
    let known = programs.get(program);
    if (!known) programs.set(program, (known = new Map()));
    const before = known.get(node);
    if (before) return before;
    known.set(node, []);
    const found = [...new Set(answer(program, node))];
    known.set(node, found);
    return found;
  };
}

/** Works something out about a whole program once. */
export function oncePerProgram<T>(answer: (program: NativeProgram) => T): (program: NativeProgram) => T {
  const programs = new WeakMap<NativeProgram, { held: T }>();
  return (program) => {
    let known = programs.get(program);
    if (!known) programs.set(program, (known = { held: answer(program) }));
    return known.held;
  };
}
