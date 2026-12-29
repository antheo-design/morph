import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileFile } from '../../src/pipeline.js';
import type { WebTarget } from '../../src/types.js';
import { tempProject } from '../helpers.js';

/**
 * Icons of React packages on a web target are drawn as the installed package draws them. The packages here are written
 * the way each real one is published, with an icon of our own in it.
 */
const PACKAGES = {
  'node_modules/@heroicons/react/24/outline/esm/PlusIcon.js': `import * as React from "react";
function PlusIcon({
  title,
  titleId,
  ...props
}, svgRef) {
  return /*#__PURE__*/React.createElement("svg", Object.assign({
    fill: "none",
    strokeWidth: 1.5,
    stroke: "currentColor",
    ref: svgRef,
    "aria-labelledby": titleId
  }, props), title ? /*#__PURE__*/React.createElement("title", {
    id: titleId
  }, title) : null, /*#__PURE__*/React.createElement("path", {
    d: "M1 1h1"
  }));
}
const ForwardRef = /*#__PURE__*/ React.forwardRef(PlusIcon);
export default ForwardRef;
`,
  'node_modules/@radix-ui/react-icons/dist/react-icons.esm.js': `import { forwardRef, createElement } from 'react';
var _excluded = ["color"];
var DotIcon = /*#__PURE__*/forwardRef(function (_ref, forwardedRef) {
  var _ref$color = _ref.color,
      color = _ref$color === void 0 ? 'currentColor' : _ref$color,
      props = _objectWithoutPropertiesLoose(_ref, _excluded);

  return createElement("svg", Object.assign({
    width: "15",
    height: "15"
  }, props, {
    ref: forwardedRef
  }), createElement("path", {
    d: "M2 2h2",
    fill: color
  }));
});
export { DotIcon };
`,
  'node_modules/@remixicon/react/index.mjs': `import t from"react";const s=({color:C="currentColor",size:e=24,className:l,...i})=>t.createElement("svg",{width:e,height:e,fill:C,...i,className:"remixicon "+(l||"")},t.createElement("path",{d:"M9 9h9"})),$1=({color:C="currentColor",size:e=24,className:l,...i})=>t.createElement("svg",{width:e,height:e,fill:C,...i,className:"remixicon "+(l||"")},t.createElement("path",{d:"M3 3h3"}));export{s as RiOtherLine,$1 as RiAddLine};
`,
  'node_modules/react-icons/fa/index.mjs': `import { GenIcon } from '../lib/index.mjs';
export function FaUser (props) {
  return GenIcon({"tag":"svg","attr":{"viewBox":"0 0 448 512"},"child":[{"tag":"path","attr":{"d":"M4 4h4"},"child":[]}]})(props);
};
`,
  'node_modules/@tabler/icons-react/dist/esm/icons/IconX.mjs': `import createReactComponent from '../createReactComponent.mjs';
const __iconNode = [["path", { "d": "M5 5h5", "key": "svg-0" }]];
const IconX = createReactComponent("outline", "x", "X", __iconNode);
export { __iconNode, IconX as default };
`,
};
const TARGETS: WebTarget[] = ['vue', 'svelte', 'angular'];

async function converted(source: string, target: WebTarget) {
  const project = tempProject({ ...PACKAGES, 'App.tsx': source });
  try {
    const { targets } = await compileFile(project.file('App.tsx'), { targets: [target] });
    const { status, diagnostics, files } = targets[0]!;
    return { status, said: diagnostics.filter((d) => d.severity !== 'info'), code: files.map((f) => f.contents).join('\n') };
  } finally {
    project.remove();
  }
}

for (const target of TARGETS) {
  test(`icons of five packages are drawn from what is installed on ${target}`, async () => {
    const { status, said, code } = await converted(
      `import { PlusIcon } from '@heroicons/react/24/outline';
import { DotIcon } from '@radix-ui/react-icons';
import { RiAddLine } from '@remixicon/react';
import { FaUser } from 'react-icons/fa';
import { IconX as Close } from '@tabler/icons-react';
export function App() {
  return <p><PlusIcon className="size-4" /><DotIcon /><RiAddLine size={20} /><FaUser title="You" /><Close stroke={1} /></p>;
}
`,
      target
    );
    assert.deepEqual(said, []);
    assert.equal(status, 'clean');
    for (const d of ['M1 1h1', 'M2 2h2', 'M3 3h3', 'M4 4h4', 'M5 5h5']) assert.ok(code.includes(d), d);
    assert.ok(!code.includes('M9 9h9'), 'an icon that is not asked for is not written');
    assert.doesNotMatch(code, /from ['"](?:@heroicons|@radix-ui|@remixicon|react-icons|@tabler)/);
  });

  test(`an icon its package does not have is said on ${target}`, async () => {
    const { status, said } = await converted(`import { NoIcon } from '@heroicons/react/24/outline';\nexport function App() {\n  return <p><NoIcon /></p>;\n}\n`, target);
    assert.notEqual(status, 'clean');
    assert.match(said.map((d) => d.message).join('\n'), /@heroicons\/react/);
  });
}
