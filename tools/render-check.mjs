/**
 * Render-harness: loads client.js under a minimal React stub so a crash in the
 * panel's render path surfaces here instead of only in the browser console.
 *
 *   node tools/render-check.mjs
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const clientPath = path.resolve(here, '..', 'client.js');

let seed = [];
let seedIndex = 0;

const React = {
  createElement(type, props, ...children) {
    const flat = children.length > 1 ? children : children.length === 1 ? children[0] : undefined;
    const propsWithChildren = { ...(props ?? {}) };
    if (flat !== undefined) propsWithChildren.children = flat;
    if (typeof type === 'function') {
      const previous = seedIndex;
      if (type.__topLevel === undefined) type.__topLevel = false;
      const result = type(propsWithChildren);
      void previous;
      return result;
    }
    return { type, props: propsWithChildren };
  },
  useState(initial) {
    const value = seedIndex < seed.length ? seed[seedIndex] : typeof initial === 'function' ? initial() : initial;
    seedIndex += 1;
    return [value, () => {}];
  },
  useEffect() {},
  useLayoutEffect() {},
  useInsertionEffect() {},
  useCallback(fn) {
    return fn;
  },
  useMemo(fn) {
    return fn();
  },
  useRef(value) {
    return { current: value };
  },
  memo(fn) {
    return fn;
  },
};

const captured = [];
globalThis.window = {
  __ModuleLoader__: {
    load(spec) {
      captured.push(spec);
    },
  },
};

const requireStub = (name) => {
  if (name === 'react') return React;
  throw new Error(`unexpected require(${name})`);
};

const source = readFileSync(clientPath, 'utf8');
const factoryModule = { exports: {} };
const runner = new Function('window', 'require', 'module', 'exports', source);
runner(globalThis.window, requireStub, factoryModule, factoryModule.exports);

if (captured.length !== 1) throw new Error(`expected one module load, got ${captured.length}`);
const spec = captured[0];
console.log('module id:', spec.id);

const registrations = [];
const appCtx = {
  slots: {
    inject(key, callback) {
      registrations.push({ key, value: callback() });
      return () => {};
    },
    register(options, component) {
      return { options, component };
    },
  },
  locale: {
    getLocale: () => ({ active: 'zh', locales: [], revision: 1 }),
    subscribe: () => () => {},
    register: () => () => {},
    bind: () => (key) => key,
  },
  effect: () => () => {},
  remote: {},
  uiWorkspace: {},
};

const mod = spec.factory(requireStub);
if (!mod || typeof mod.apply !== 'function') throw new Error('factory returned no apply');
mod.apply(appCtx);

console.log('registrations:', registrations.map((entry) => entry.key).join(', '));

const main = registrations.find((entry) => entry.key === 'main');
if (!main) throw new Error('no main registration');
const panelEntry = main.value;
const component = panelEntry.component;
const options = panelEntry.options;
console.log('main registration options:', JSON.stringify(options));

const status = JSON.parse(
  readFileSync(path.resolve(here, '..', 'tools', 'status-fixture.json'), 'utf8').replace(/^\uFEFF/, ''),
);

function render(seedValues, label) {
  seed = seedValues;
  seedIndex = 0;
  let tree;
  try {
    tree = component({});
  } catch (err) {
    console.error(`FAIL ${label}: ${err && err.stack ? err.stack : err}`);
    process.exitCode = 1;
    return;
  }
  const text = collectText(tree);
  console.log(`ok   ${label} — ${text.length} chars of text`);
  if (process.env.DUMP_TEXT === label) {
    const flat = text.replace(/\s+/g, ' ');
    console.log('---- dumped text (last 3000 chars) ----');
    console.log(flat.slice(-3000));
    console.log('---- end ----');
  }
}

function collectText(node) {
  if (node === null || node === undefined || node === false) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(collectText).join(' ');
  if (typeof node.type === 'function') return collectText(node.type(node.props));
  if (node.props) return collectText(node.props.children);
  return '';
}

// hook order: [tick, status, error, notice, busy, report, typesDiff, form]
render([0, null, null, null, null, null, null, { title: '', source: '', text: '' }], 'loading state');
render([0, status, null, null, null, null, null, { title: '', source: '', text: '' }], 'loaded state');
render([0, { ...status, delta: { ...status.delta, same: false, baselineBuild: 1111111, tables: { build: 3646012, baselineBuild: 1111111, added: { types: 3, blueprints: 1 }, removed: {}, addedIds: {}, removedIds: {} }, types: { from: 1111111, to: 3646012, added: 3, removed: 0, changed: 2 } } }, null, null, null, null, null, { title: '', source: '', text: '' }], 'new-build delta');
render([0, status, null, null, null, null, { diff: { counts: { before: 10, after: 11, added: 1, removed: 0, changed: 1 }, added: [{ type_id: 1, name: 'X', published: true }], removed: [], changed: { name: { count: 1, samples: [{ type_id: 1, name: 'X', from: 'A', to: 'B' }] } } } }, { title: '', source: '', text: '' }], 'types diff panel');
render([0, status, null, null, null, { id: 'r1', kind: 'audit', createdAt: new Date().toISOString(), summary: { errors: 1, warnings: 2, infos: 3, records: 4 }, rules: [], members: [], baseline: { added: { types: 2 }, removed: {} } }, null, { title: '', source: '', text: '' }], 'report detail');

console.log(process.exitCode ? '\nrender check failed' : '\nrender check passed');
