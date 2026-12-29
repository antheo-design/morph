import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkNative } from '../../src/native-check/index.js';
import { render, type NativeElement, type Screen } from '../../src/native-check/render/index.js';
import { loadNativeHelper, toNative } from '../native-helpers.js';
import { needsKit } from '../native.js';

/** Tables: a phone does not make the cells of a column as wide as each other, so the output measures them. */

interface Said {
  cols: { min: number; max: number; fixed?: number; share?: number }[];
  wide: { from: number; span: number; min: number; max: number }[];
  room: number;
  hugs: boolean;
  fixed: boolean;
  /** the widths Chrome 143 gave a table with cells of these least and natural widths */
  real: number[];
}
const CHROME: Said[] = [
  {"cols":[{"min":33,"max":153},{"min":9,"max":129},{"min":75,"max":225,"fixed":112}],"wide":[],"room":839,"hugs":false,"fixed":false,"real":[394.4,332.6,112]},
  {"cols":[{"min":48,"max":228},{"min":33,"max":93},{"min":30,"max":60,"share":0.2},{"min":27,"max":207},{"min":60,"max":240,"fixed":69}],"wide":[],"room":549,"hugs":false,"fixed":false,"real":[160.4,70.5,109.8,139.4,69]},
  {"cols":[{"min":70,"max":190},{"min":44,"max":134},{"min":76,"max":136},{"min":24,"max":144}],"wide":[],"room":364,"hugs":false,"fixed":false,"real":[116.1,78.6,99.1,70.2]},
  {"cols":[{"min":71,"max":71},{"min":10,"max":70,"fixed":34},{"min":80,"max":110},{"min":15,"max":105},{"min":15,"max":195}],"wide":[],"room":813,"hugs":false,"fixed":false,"real":[115,34,178.1,170,315.8]},
  {"cols":[{"min":47,"max":167,"share":0.13},{"min":20,"max":110,"fixed":159},{"min":58,"max":178},{"min":7,"max":7},{"min":14,"max":134},{"min":7,"max":187}],"wide":[],"room":895,"hugs":false,"fixed":false,"real":[116.3,159,218,8.6,164.1,229]},
  {"cols":[{"min":36,"max":66},{"min":72,"max":132,"share":0.19},{"min":72,"max":162},{"min":52,"max":202},{"min":60,"max":120,"fixed":76}],"wide":[],"room":889,"hugs":false,"fixed":false,"real":[98.9,168.9,242.7,302.6,76]},
  {"cols":[{"min":20,"max":170,"share":0.13},{"min":55,"max":145,"fixed":159},{"min":67,"max":247},{"min":56,"max":236,"fixed":157}],"wide":[],"room":581,"hugs":false,"fixed":false,"real":[75.5,159,189.5,157]},
  {"cols":[{"min":7,"max":7,"fixed":39},{"min":11,"max":11},{"min":76,"max":106,"fixed":56},{"min":56,"max":86},{"min":80,"max":140},{"min":63,"max":123}],"wide":[],"room":149,"hugs":true,"fixed":false,"real":[7,11,76,56,80,63]},
  {"cols":[{"min":65,"max":185},{"min":31,"max":91},{"min":42,"max":132},{"min":55,"max":175},{"min":72,"max":222},{"min":38,"max":128}],"wide":[],"room":881,"hugs":false,"fixed":false,"real":[175.1,86,124.6,165.1,209.6,120.6]},
  {"cols":[{"min":31,"max":211},{"min":61,"max":241}],"wide":[],"room":265,"hugs":true,"fixed":false,"real":[117.5,147.5]},
  {"cols":[{"min":13,"max":73},{"min":5,"max":5},{"min":6,"max":126},{"min":18,"max":48},{"min":58,"max":88,"fixed":133},{"min":6,"max":156}],"wide":[],"room":701,"hugs":true,"fixed":false,"real":[73,5,126,48,133,156]},
  {"cols":[{"min":59,"max":239},{"min":49,"max":199},{"min":60,"max":180,"fixed":28}],"wide":[],"room":591,"hugs":true,"fixed":false,"real":[239,199,60]},
  {"cols":[{"min":41,"max":71,"fixed":28},{"min":12,"max":132},{"min":66,"max":216}],"wide":[],"room":661,"hugs":false,"fixed":false,"real":[41,235.2,384.8]},
  {"cols":[{"min":8,"max":8},{"min":71,"max":71}],"wide":[],"room":354,"hugs":false,"fixed":false,"real":[35.8,318.2]},
  {"cols":[{"min":65,"max":65},{"min":20,"max":140},{"min":7,"max":37},{"min":62,"max":92},{"min":66,"max":126},{"min":27,"max":57}],"wide":[],"room":796,"hugs":false,"fixed":false,"real":[100.1,215.5,57,141.6,194,87.8]},
  {"cols":[{"min":22,"max":52,"fixed":124},{"min":66,"max":186}],"wide":[],"room":793,"hugs":false,"fixed":false,"real":[124,669]},
  {"cols":[{"min":74,"max":134,"share":0.31},{"min":45,"max":105}],"wide":[{"from":0,"span":2,"min":226,"max":363}],"room":609,"hugs":false,"fixed":false,"real":[188.8,420.2]},
  {"cols":[{"min":19,"max":199,"fixed":86},{"min":31,"max":151},{"min":44,"max":74},{"min":26,"max":86}],"wide":[{"from":0,"span":2,"min":222,"max":345}],"room":286,"hugs":false,"fixed":false,"real":[86,136,44,26]},
  {"cols":[{"min":62,"max":92,"fixed":64},{"min":10,"max":10},{"min":22,"max":172},{"min":57,"max":87},{"min":22,"max":82},{"min":13,"max":103,"fixed":185}],"wide":[{"from":0,"span":5,"min":371,"max":375}],"room":820,"hugs":true,"fixed":false,"real":[64,10,172,87,82,185]},
  {"cols":[{"min":79,"max":109},{"min":43,"max":43,"share":0.26},{"min":17,"max":17,"share":0.28},{"min":47,"max":137},{"min":10,"max":70,"share":0.05},{"min":5,"max":65,"fixed":62}],"wide":[{"from":0,"span":6,"min":316,"max":469}],"room":449,"hugs":false,"fixed":false,"real":[79,116.7,125.7,47,22.4,58.1]},
  {"cols":[{"min":12,"max":192},{"min":53,"max":173},{"min":38,"max":218},{"min":71,"max":101},{"min":37,"max":97,"fixed":126}],"wide":[{"from":0,"span":2,"min":362,"max":527}],"room":370,"hugs":false,"fixed":false,"real":[190.2,171.8,38,71,37]},
  {"cols":[{"min":24,"max":54},{"min":52,"max":202,"share":0.37},{"min":9,"max":129},{"min":65,"max":185}],"wide":[{"from":0,"span":2,"min":370,"max":470}],"room":759,"hugs":false,"fixed":false,"real":[268.7,280.8,76.7,132.8]},
  {"cols":[{"min":78,"max":228},{"min":59,"max":179},{"min":18,"max":18},{"min":54,"max":144},{"min":34,"max":124,"fixed":32}],"wide":[{"from":0,"span":2,"min":154,"max":223}],"room":260,"hugs":false,"fixed":false,"real":[87.4,66.6,18,54,34]},
  {"cols":[{"min":70,"max":220},{"min":62,"max":242},{"min":26,"max":146},{"min":70,"max":100}],"wide":[{"from":0,"span":3,"min":330,"max":423}],"room":737,"hugs":false,"fixed":false,"real":[229,251.9,152,104.1]},
  {"cols":[{"min":51,"max":141},{"min":48,"max":108},{"min":48,"max":168}],"wide":[{"from":0,"span":2,"min":99,"max":122}],"room":367,"hugs":false,"fixed":false,"real":[124.3,96.9,145.8]},
  {"cols":[{"min":45,"max":195,"fixed":166},{"min":56,"max":176},{"min":28,"max":28}],"wide":[{"from":0,"span":3,"min":253,"max":392}],"room":646,"hugs":true,"fixed":false,"real":[166,195,31]},
  {"cols":[{"min":71,"max":251,"fixed":136},{"min":15,"max":105},{"min":63,"max":243},{"min":19,"max":109,"fixed":139},{"min":44,"max":134}],"wide":[{"from":0,"span":5,"min":158,"max":308}],"room":120,"hugs":true,"fixed":true,"real":[136,0,0,139,0]},
  {"cols":[{"min":65,"max":215},{"min":70,"max":100},{"min":16,"max":16},{"min":77,"max":77,"fixed":67},{"min":76,"max":256},{"min":26,"max":56,"fixed":105}],"wide":[],"room":548,"hugs":true,"fixed":true,"real":[94,94,94,67,94,105]},
  {"cols":[{"min":42,"max":222},{"min":14,"max":134},{"min":72,"max":192},{"min":27,"max":207,"fixed":38},{"min":28,"max":178}],"wide":[],"room":679,"hugs":false,"fixed":true,"real":[160.3,160.3,160.3,38,160.3]},
  {"cols":[{"min":70,"max":100,"share":0.24},{"min":35,"max":155},{"min":46,"max":226},{"min":36,"max":96},{"min":61,"max":241,"share":0.39}],"wide":[{"from":0,"span":5,"min":291,"max":405}],"room":618,"hugs":false,"fixed":true,"real":[148.3,76.2,76.2,76.2,241]},
  {"cols":[{"min":32,"max":122},{"min":44,"max":164}],"wide":[],"room":503,"hugs":false,"fixed":true,"real":[251.5,251.5]},
  {"cols":[{"min":77,"max":257},{"min":43,"max":163}],"wide":[],"room":648,"hugs":false,"fixed":true,"real":[324,324]},
];

test('the room is shared out as Chrome does it', async () => {
  const { columnWidths, fixedWidths } = await loadNativeHelper<typeof import('../../native-runtime/look-table-columns.js')>('look-table-columns');
  for (const { cols, wide, room, hugs, fixed, real } of CHROME) {
    const mine = fixed ? fixedWidths(cols, room) : columnWidths(cols, wide, room, hugs);
    assert.ok(mine.length === real.length && mine.every((width, at) => Math.abs(width - (real[at] ?? 0)) <= 1.5), `${JSON.stringify({ cols, wide, room, hugs, fixed })}\n${mine.join(' ')}\n${real.join(' ')}`);
  }
});

/**
 * A letter is 8 points wide and a cell 24 wider than its words, until it is told how wide it is. Cells are named
 * `row-column`; the table is as wide as `room`.
 */
const laidOut = (room: { width: number }) => ({ props, style, text }: NativeElement) => {
  const id = String(props['testID'] ?? '');
  const [row, column] = id.split('-').map(Number);
  if (id === 'table') return { x: 0, y: 0, width: typeof style['width'] === 'number' ? style['width'] : room.width, height: 400 };
  if (row === undefined || column === undefined || Number.isNaN(row)) return { x: 0, y: 0, width: room.width, height: 400 };
  return { x: column * 1000, y: row * 40, width: typeof style['width'] === 'number' ? style['width'] : text.length * 8 + 24, height: 40 };
};

async function draw(source: string, width: number, props: Record<string, unknown> = {}, component?: string): Promise<{ screen: Screen; room: { width: number }; code: string }> {
  const { files, diagnostics, text } = await toNative({ 'src.tsx': source }, 'src.tsx', { webViews: false });
  assert.deepEqual(diagnostics.filter((d) => d.severity !== 'info').map((d) => d.message), []);
  assert.deepEqual(checkNative(files, { types: true }).findings.filter((f) => f.severity !== 'info').map((f) => f.message), []);
  const room = { width };
  return { screen: await render(files, { entry: 'src.tsx', props, layout: laidOut(room), ...(component && { component }) }), room, code: text('src.tsx') };
}

/** The widths of the cells, row by row. */
const widths = (screen: Screen): unknown[][] => {
  const rows: unknown[][] = [];
  for (const cell of screen.findAll({ type: 'View' })) {
    const [row, column] = String(cell.props['testID'] ?? '').split('-').map(Number);
    if (row === undefined || column === undefined || Number.isNaN(row) || Number.isNaN(column)) continue;
    (rows[row] ??= [])[column] = typeof cell.style['width'] === 'number' ? Math.round(cell.style['width']) : cell.style['width'];
  }
  return rows;
};

const BILLS = `
export function Bills({ rows }: { rows: { id: string; name: string; total: string }[] }) {
  return (
    <table data-testid="table" className="w-full">
      <thead>
        <tr><th data-testid="0-0" className="px-3">Name</th><th data-testid="0-1" className="w-24 px-3">Paid</th><th data-testid="0-2" className="px-3">Total</th></tr>
      </thead>
      <tbody>
        {rows.map((row, at) => (
          <tr key={row.id}>
            <td data-testid={at + 1 + '-0'} className="px-3">{row.name}</td>
            <td data-testid={at + 1 + '-1'} className="px-3">Yes</td>
            <td data-testid={at + 1 + '-2'} className="px-3">{row.total}</td>
          </tr>
        ))}
        {!rows.length && <tr><td data-testid="1-0" colSpan={3} className="px-3">Nothing yet</td></tr>}
      </tbody>
    </table>
  );
}`;

test('the cells of a column are as wide as each other, by the widest of them', needsKit, async () => {
  const { screen, room } = await draw(BILLS, 496, { rows: [{ id: 'a', name: 'Tea', total: '4' }, { id: 'b', name: 'Coffee, milk', total: '12.50' }] });
  // natural 120, 96 as it says, 64: the 216 that are left go to the two others by how wide they are
  assert.deepEqual(widths(screen), [[261, 96, 139], [261, 96, 139], [261, 96, 139]]);

  await screen.update({ rows: [{ id: 'a', name: 'Tea', total: '4' }] });
  // natural 56 and 64
  assert.deepEqual(widths(screen), [[187, 96, 213], [187, 96, 213]]);

  room.width = 296;
  await screen.update({ rows: [] });
  const [head, only] = widths(screen);
  assert.equal(only?.[0], 296);
  assert.equal((head as number[]).reduce((all, one) => all + one, 0), 296);
  await screen.unmount();
});

test('a table in parts, each a component of its own, measures its columns too', needsKit, async () => {
  const { screen } = await draw(
    `import type { ComponentProps } from 'react';
    function Table({ className, ...props }: ComponentProps<'table'>) { return <div className="overflow-x-auto"><table data-testid="table" className="w-full" {...props} /></div>; }
    function Row(props: ComponentProps<'tr'>) { return <tr className="border-b" {...props} />; }
    function Cell(props: ComponentProps<'td'>) { return <td className="px-3" {...props} />; }
    export function Stock() {
      return (
        <Table>
          <tbody>
            <Row><Cell data-testid="0-0">Tea</Cell><Cell data-testid="0-1">Forty two</Cell></Row>
            <Row><Cell data-testid="1-0">Coffee</Cell><Cell data-testid="1-1">7</Cell></Row>
            <Row><Cell data-testid="2-0" colSpan={2}>All</Cell></Row>
          </tbody>
        </Table>
      );
    }`,
    336,
    {},
    'Stock',
  );
  // natural 72 and 96, twice that is there
  assert.deepEqual(widths(screen), [[144, 192], [144, 192], [336]]);
  await screen.unmount();
});

test('what <col> says counts, `table-layout: fixed` too, and a hidden cell takes no column', needsKit, async () => {
  const { screen } = await draw(
    `export function Stock({ wide }: { wide: number }) {
      return (
        <table data-testid="table" className="w-full table-fixed">
          <colgroup><col style={{ width: wide }} /><col /><col style={{ width: '25%' }} /></colgroup>
          <tbody>
            <tr><td className="hidden">id</td><td data-testid="0-0">Tea</td><td data-testid="0-1">A very long name of a thing</td><td data-testid="0-2">4</td></tr>
          </tbody>
        </table>
      );
    }`,
    400,
    { wide: 80 },
  );
  assert.deepEqual(widths(screen), [[80, 220, 100]]);
  await screen.update({ wide: 120 });
  assert.deepEqual(widths(screen), [[120, 180, 100]]);
  await screen.unmount();
});

test('a table without a width is as wide as what is in it, and a row that moves stays a row of it', needsKit, async () => {
  const { screen, code } = await draw(
    `import { motion } from 'motion/react';
    export function Stock() {
      return (
        <table data-testid="table"><tbody>
          <motion.tr initial={{ opacity: 0 }} animate={{ opacity: 1 }}><td data-testid="0-0" className="px-3">Tea</td><td data-testid="0-1" className="px-3" onClick={() => {}}>Four</td></motion.tr>
          <tr><td data-testid="1-0" className="px-3">Coffee</td><td data-testid="1-1" className="px-3">7</td></tr>
        </tbody></table>
      );
    }`,
    500,
  );
  assert.match(code, /MeasuredRow\b[^>]*measured=\{/);
  assert.equal(screen.get({ testID: 'table' }).style['width'], 128);
  assert.deepEqual(widths(screen)[1], [72, 56]);
  await screen.unmount();
});
