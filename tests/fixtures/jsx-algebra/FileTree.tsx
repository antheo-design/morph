import { useState, type ReactNode } from 'react';

interface TreeNode {
  id: string;
  name: string;
  children?: TreeNode[];
}

const TREE: TreeNode[] = [
  {
    id: 'src',
    name: 'src',
    children: [
      { id: 'app', name: 'app.tsx' },
      {
        id: 'lib',
        name: 'lib',
        children: [
          { id: 'math', name: 'math.ts' },
          { id: 'text', name: 'text.ts' },
        ],
      },
    ],
  },
  { id: 'docs', name: 'docs', children: [{ id: 'readme', name: 'README.md' }] },
  { id: 'pkg', name: 'package.json' },
];

/** A recursive tree renderer: renderNode calls itself for each child, each row's handler closes over its node. */
export default function FileTree() {
  const [open, setOpen] = useState<Record<string, boolean>>({ src: true });
  const [selected, setSelected] = useState('app');

  const renderNode = (node: TreeNode, depth: number): ReactNode => {
    const isOpen = !!open[node.id];
    return (
      <li key={node.id} className="node">
        <button
          type="button"
          className={selected === node.id ? 'row row-on' : 'row'}
          style={{ paddingLeft: 8 + depth * 14 }}
          aria-expanded={node.children ? isOpen : undefined}
          onClick={() => {
            if (node.children) setOpen({ ...open, [node.id]: !isOpen });
            setSelected(node.id);
          }}
        >
          {node.children ? (isOpen ? '▾ ' : '▸ ') : '· '}
          {node.name}
        </button>
        {node.children && isOpen ? <ul className="branch">{node.children.map((child) => renderNode(child, depth + 1))}</ul> : null}
      </li>
    );
  };

  return (
    <div className="tree-root" style={{ width: 240, fontFamily: 'sans-serif', fontSize: 14 }}>
      <ul className="tree">{TREE.map((node) => renderNode(node, 0))}</ul>
      <p className="picked">Selected: {selected}</p>
    </div>
  );
}
