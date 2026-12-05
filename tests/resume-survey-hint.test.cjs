const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

test('landing-page Start over preserves resumable progress on storage failure and retries safely', () => {
  let saved = JSON.stringify({ current: 2, answers: { 0: 'A', 1: 'B' }, readerName: 'Alex' });
  const original = saved;
  let blocked = true;
  let cursor = 0;
  const slots = [];
  const effects = [];
  const routes = [];
  const jsx = (type, props) => ({ type, props });
  const module = { exports: {} };
  const source = ts.transpileModule(fs.readFileSync('src/components/ResumeSurveyHint.tsx', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(source, {
    module, exports: module.exports,
    sessionStorage: {
      getItem: () => saved,
      removeItem() {
        if (blocked) throw new Error('Storage access denied');
        saved = null;
      },
    },
    require(name) {
      if (name === 'react') return {
        useState(initial) {
          const index = cursor++;
          if (!(index in slots)) slots[index] = initial;
          return [slots[index], value => { slots[index] = value; }];
        },
        useEffect: fn => effects.push(fn),
      };
      if (name === '@/lib/chapters') return { questionToSection: Array(8) };
      if (name === 'next/link') return { default: 'link' };
      if (name === 'next/navigation') return { useRouter: () => ({ push: route => routes.push(route) }) };
      if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx };
      throw new Error(name);
    },
  });
  function render() { cursor = 0; return module.exports.default(); }
  function find(node, predicate) {
    if (!node || typeof node !== 'object') return;
    if (predicate(node)) return node;
    return [node.props?.children].flat(Infinity).map(child => find(child, predicate)).find(Boolean);
  }
  const restart = tree => find(tree, node => node.type === 'button' && node.props.children === 'Start over');
  render();
  effects.splice(0).forEach(fn => fn());
  restart(render()).props.onClick();
  assert.equal(routes.length, 0, 'do not navigate into the old survey while claiming a fresh start');
  assert.equal(saved, original, 'keep answers and personalization available to resume');
  let tree = render();
  assert.ok(find(tree, node => node.type === 'link'), 'retain the Resume action');
  assert.match(find(tree, node => node.props?.role === 'alert').props.children, /Could not reset/);
  blocked = false;
  restart(tree).props.onClick();
  assert.equal(saved, null);
  assert.deepEqual(routes, ['/survey']);
  assert.equal(render(), null);
  assert.equal(slots[1], false, 'clear stale reset error after successful retry');
});
