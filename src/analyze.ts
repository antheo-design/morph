import { resolve } from 'node:path';
import { makeProject } from './analyzer/deps.js';
import { buildAnalysis } from './analyzer/manifest.js';
import { buildGraph } from './pipeline.js';
import type { AnalyzeResult, ProjectOptions } from './types.js';

/** What a component file is made of: components, props, hooks, imports, web features and every finding. */
export function analyzeFile(file: string, options: ProjectOptions = {}): AnalyzeResult {
  const entry = resolve(file);
  const project = makeProject(entry, options);
  const { nodes, diagnostics } = buildGraph(entry, project);
  return buildAnalysis(entry, nodes, project, diagnostics);
}
