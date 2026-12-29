import type { ProofReport } from '../../src/form/proof-types.js';

/** A report as text, the parts that are not proved first, for a test that fails. */
export function told(r: ProofReport): string {
  const line = (o: ProofReport['obligations'][number]): string => `${o.verdict} ${o.id}: ${o.reason ?? o.what}${o.by.length ? ` [${o.by.join(', ')}]` : ''}`;
  return [`${r.component}: ${r.verdict}`, ...r.obligations.filter((o) => o.verdict !== 'proved').map(line), ...r.obligations.filter((o) => o.verdict === 'proved').map(line), ...r.outside.map((o) => `outside: ${o}`)].join('\n');
}
