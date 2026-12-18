const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function mountResults(options = {}) {
  const slots = [];
  const effects = [];
  const effectDeps = [];
  let effectCursor = 0;
  const location = { hash: options.hash ?? "", origin: "https://example.com" };
  let query = options.query ?? "code=1A-2B-3C-4-5-6A-7B-8C-9A-10B-11";
  const routes = [];
  const writes = [];
  const removals = [];
  const focusCalls = [];
  const chapterFocusCalls = [];
  let cursor = 0;
  let blocked = true;
  const jsx = (type, props) => ({ type, props });
  function load(file) {
    const module = { exports: {} };
    const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    }).outputText;
    vm.runInNewContext(source, {
      module, exports: module.exports, URLSearchParams,
      document: options.document ?? { title: 'Hyper Reality' },
      URL: options.URL ?? URL, Blob,
      setTimeout() {}, clearTimeout() {},
      window: { location, setTimeout: options.setTimeout ?? (() => {}), addEventListener() {}, removeEventListener() {},
        matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) },
      navigator: options.navigator ?? {}, DOMException,
      localStorage: {
        removeItem(key) {
          removals.push(key);
          if (options.blockLocalRemoval) throw new Error('local storage blocked');
        },
      },
      sessionStorage: {
        removeItem(key) {
          removals.push(key);
          if (options.blockSessionRemoval) throw new Error('session storage blocked');
        },
        setItem(key, value) {
          if (blocked) throw new Error('storage blocked or full');
          writes.push({ key, value: JSON.parse(value) });
        },
      },
      require(name) {
        if (name === 'react') return {
          useState(initial) {
            const i = cursor++;
            if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
            return [slots[i], value => { slots[i] = value; }];
          },
          useRef(initial) {
            const i = cursor++;
            return slots[i] ??= { current: initial };
          },
          useEffect(fn, deps) {
            const i = effectCursor++;
            const previous = effectDeps[i];
            if (!previous || !deps || deps.some((value, index) => value !== previous[index])) {
              effects.push(() => { effectDeps[i] = deps; return fn(); });
            }
          },
          Suspense: 'suspense',
        };
        if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx };
        if (name === 'next/navigation') return {
          useRouter: () => ({ push: url => routes.push(url), replace: url => routes.push(url) }),
          useSearchParams: () => new URLSearchParams(query),
        };
        if (name === '@/lib/chapters') return load('src/lib/chapters.ts');
        if (name === '@/lib/questions') return load('src/lib/questions.ts');
        if (name === '@/lib/clipboard') return { copyTextToClipboard: options.copy ?? (async () => {}) };
        if (name === '@/lib/last-result') return { rememberLastResult() {} };
        if (name === 'next/link' || name === '@/components/CodeEntry') return { default: 'stub' };
        throw new Error(name);
      },
    });
    return module.exports;
  }
  const Results = load('src/app/results/page.tsx').default;
  function render() {
    cursor = 0;
    effectCursor = 0;
    effects.length = 0;
    const wrapper = Results();
    const tree = wrapper.props.children.type();
    const input = nodes(tree).find(node => node.props?.id === 'reader-name');
    if (input?.props.ref) input.props.ref.current = { focus: options => focusCalls.push(options) };
    const chapterList = nodes(tree).find(node => node.props?.['aria-label'] === 'Book chapters');
    if (chapterList?.props.ref) chapterList.props.ref.current = { focus: options => chapterFocusCalls.push(options) };
    return tree;
  }
  function nodes(node) {
    if (!node || typeof node !== 'object') return [];
    return [node, ...[node.props?.children].flat(Infinity).flatMap(nodes)];
  }
  return {
    click(label, index = 0) {
      return nodes(render()).filter(node => node.type === 'button' && node.props.children === label)[index].props.onClick();
    },
    button: label => nodes(render()).find(node => node.type === 'button' && node.props.children === label),
    alerts: () => nodes(render()).filter(node => node.props?.role === 'alert'),
    unblock: () => { blocked = false; },
    changeName(value) {
      nodes(render()).find(node => node.props?.id === 'reader-name').props.onChange({ target: { value } });
    },
    nameKeyDown(event) {
      nodes(render()).find(node => node.props?.id === 'reader-name').props.onKeyDown(event);
    },
    nameValue: () => nodes(render()).find(node => node.props?.id === 'reader-name').props.value,
    nameHelp: () => nodes(render()).find(node => node.props?.id === 'reader-name-help').props.children,
    saveName() {
      nodes(render()).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} });
    },
    runEffects() {
      render();
      effects.splice(0).forEach(fn => fn());
    },
    navigate(url) {
      const next = new URL(url, location.origin);
      location.hash = next.hash;
      query = next.search.slice(1);
    },
    chapterList: () => nodes(render()).find(node => node.props?.['aria-label'] === 'Book chapters'),
    printedRecap: () => nodes(render()).find(node => node.props?.['aria-label'] === 'Printed answer recap'),
    routes, writes, removals, focusCalls, chapterFocusCalls,
  };
}

test('printed recap includes every decoded answer without disclosure or editing controls', () => {
  const results = mountResults();
  function nodes(node) {
    if (!node || typeof node !== 'object') return [];
    return [node, ...[node.props?.children].flat(Infinity).flatMap(nodes)];
  }
  const recap = results.printedRecap();
  assert.match(recap.props.className, /hidden print:block/);
  const entries = nodes(recap).filter(node => node.type === 'li');
  assert.equal(entries.length, 8);
  assert.deepEqual(entries.map(entry => entry.props.children[1].props.children[0]),
    ['A', 'B', 'C', 'A', 'B', 'C', 'A', 'B']);
  for (const entry of entries) {
    assert.ok(entry.props.children[0].props.children[2], 'include the question text');
    assert.ok(entry.props.children[1].props.children[2], 'include the answer text');
    assert.match(entry.props.className, /break-inside-avoid/);
  }
  assert.equal(nodes(recap).some(node => ['details', 'button'].includes(node.type)), false);

  results.navigate('/results?code=1C-2C-3C-4-5-6C-7C-8C-9C-10C-11');
  const updated = nodes(results.printedRecap()).filter(node => node.type === 'li');
  assert.ok(updated.every(entry => entry.props.children[1].props.children[0] === 'C'),
    'printing after book navigation uses the current answers');
});

test('failed revisions stay on the book and announce an actionable error; retry preserves answers', () => {
  for (const [label, index, current, focused] of [
    ['Revise answers', 0, 0, false],
    ['Edit this answer', 3, 3, true],
  ]) {
    const results = mountResults();
    assert.doesNotThrow(() => results.click(label, index));
    assert.equal(results.routes.length, 0);
    assert.equal(results.writes.length, 0);
    assert.equal(results.alerts().length, 1);
    assert.match(String(results.alerts()[0].props.children), /browser storage/);

    results.unblock();
    results.click(label, index);
    assert.deepEqual(results.routes, ['/survey']);
    assert.equal(results.alerts().length, 0);
    assert.equal(results.writes[0].key, 'hr-survey');
    assert.equal(results.writes[0].value.current, current);
    assert.equal(results.writes[0].value.returnToResultsAfterEdit, focused);
    assert.deepEqual(results.writes[0].value.answers, { 0: 'A', 1: 'B', 2: 'C', 3: 'A', 4: 'B', 5: 'C', 6: 'A', 7: 'B' });
  }
});


test('sharing stays busy until settlement and cancellation allows a clean retry', async () => {
  let rejectShare;
  let shareCalls = 0;
  let copies = 0;
  const results = mountResults({
    navigator: { share: () => {
      shareCalls++;
      return new Promise((resolve, reject) => { rejectShare = reject; });
    } },
    copy: async () => { copies++; },
  });
  const pending = results.click('Share results');
  assert.equal(results.button('Sharing…').props.disabled, true);
  assert.equal(results.button('Sharing…').props['aria-busy'], true);
  await results.click('Sharing…'); // Even a programmatic repeat must not share again.
  assert.equal(shareCalls, 1);
  rejectShare(new DOMException('Cancelled', 'AbortError'));
  await pending;
  assert.equal(copies, 0);
  assert.equal(results.button('Share results').props.disabled, false);

  const retry = results.click('Share results');
  assert.equal(shareCalls, 2);
  rejectShare(new Error('Share unavailable'));
  await retry;
  assert.equal(copies, 1);
  assert.equal(results.button('Copied share link').props.disabled, false);
});

for (const [label, options] of [
  ['available storage', {}],
  ['blocked session storage', { blockSessionRemoval: true }],
  ['blocked local storage', { blockLocalRemoval: true }],
  ['both storage areas blocked', { blockSessionRemoval: true, blockLocalRemoval: true }],
]) {
  test(`Start over attempts both resets and returns home with ${label}`, () => {
    const results = mountResults(options);
    assert.doesNotThrow(() => results.click('← Start over'));
    assert.deepEqual(results.removals, ['hr-survey', 'hr-last-result']);
    assert.deepEqual(results.routes, ['/']);
  });
}


test('clearing a cover-name draft returns focus to the editor after Clear disappears', () => {
  const results = mountResults();
  results.changeName('Alex');
  assert.ok(results.button('Clear'));
  results.click('Clear');
  assert.equal(results.nameValue(), '');
  assert.equal(results.button('Clear'), undefined);
  assert.equal(results.focusCalls.length, 1);
  assert.equal(results.focusCalls[0].preventScroll, true);
  assert.equal(new URL(results.routes[0], 'https://example.com').searchParams.has('name'), false);
});


test('canonicalizing a hash results link does not restore its removed reader name', () => {
  const code = '1A-2B-3C-4-5-6A-7B-8C-9A-10B-11';
  const results = mountResults({ query: '', hash: `#/results?code=${code}&name=Alex` });
  results.runEffects();
  assert.equal(new URL(results.routes[0], 'https://example.com').searchParams.get('name'), 'Alex');

  // Next replaces the URL through history without necessarily firing hashchange.
  results.navigate(results.routes[0]);
  results.runEffects();
  assert.equal(results.nameValue(), 'Alex');
  results.click('Clear');
  const clearedURL = results.routes.at(-1);
  assert.equal(new URL(clearedURL, 'https://example.com').searchParams.has('name'), false);
  results.navigate(clearedURL);
  results.runEffects();
  assert.equal(results.nameValue(), '');
  assert.equal(results.routes.at(-1), clearedURL);
});


test('cover-name drafts announce that sharing and downloads still use the saved name', () => {
  const results = mountResults();
  results.runEffects();
  results.changeName('Alex');
  assert.match(results.nameHelp(), /Unsaved name.*Save.*shared links, downloads, and printouts/);
  results.saveName();
  assert.match(results.nameHelp(), /^Name saved/);
  results.changeName('Sam');
  assert.match(results.nameHelp(), /^Unsaved name/);
  results.changeName(' Alex  ');
  assert.match(results.nameHelp(), /^Name saved/, 'normalization-equivalent edits are not unsaved changes');
  results.changeName('');
  assert.match(results.nameHelp(), /^Unsaved name/, 'deleting the input does not yet remove the saved cover name');
  results.click('Clear');
  assert.match(results.nameHelp(), /^Name removed/);
});

test('older cover-name timers cannot erase newer save or removal feedback', () => {
  for (const clear of [false, true]) {
    const timers = [];
    const results = mountResults({ setTimeout: callback => timers.push(callback) });
    results.runEffects();
    results.changeName('Alex');
    results.saveName();
    results.navigate(results.routes.at(-1));
    results.runEffects();

    if (clear) results.click('Clear');
    else {
      results.changeName('Sam');
      results.saveName();
    }
    const expected = clear ? /^Name removed/ : /^Name saved/;
    assert.match(results.nameHelp(), expected);
    timers[0]();
    assert.match(results.nameHelp(), expected, 'the previous action must not shorten this confirmation');
    timers[1]();
    assert.doesNotMatch(results.nameHelp(), /Name saved|Name removed/, 'the newest confirmation still expires');
  }
});

test('a previous book timer cannot erase the next book cover-name confirmation', () => {
  const timers = [];
  const results = mountResults({ setTimeout: callback => timers.push(callback) });
  results.runEffects();
  results.changeName('Alex');
  results.saveName();
  results.navigate('/results?code=1B-2B-3C-4-5-6A-7B-8C-9A-10B-11');
  results.runEffects();
  results.changeName('Sam');
  results.saveName();
  timers[0]();
  assert.match(results.nameHelp(), /^Name saved/);
  timers[1]();
  assert.doesNotMatch(results.nameHelp(), /Name saved/);
});


test('opening another book discards the previous book cover-name draft and feedback', () => {
  const results = mountResults();
  results.runEffects();
  results.changeName('Alex');
  results.saveName();
  results.navigate(results.routes.at(-1));
  results.runEffects();
  results.changeName('Unsaved old draft');
  results.runEffects();
  assert.equal(results.nameValue(), 'Unsaved old draft', 'ordinary renders preserve ongoing edits');

  results.navigate('/results?code=1B-2B-3C-4-5-6A-7B-8C-9A-10B-11&name=Alex');
  results.runEffects();
  assert.equal(results.nameValue(), 'Alex', 'a new book must start with its own saved URL name');
  assert.doesNotMatch(results.nameHelp(), /Unsaved|Name saved/, 'save feedback belongs to the previous book');
});


test('skipping the chapter reveal moves focus to the revealed chapter list', () => {
  const results = mountResults();
  results.click('Show all chapters now');
  assert.equal(results.button('Show all chapters now'), undefined, 'skip button disappears after revealing');
  assert.equal(results.chapterFocusCalls.length, 1, 'focus must not be lost with the removed button');
  assert.equal(results.chapterFocusCalls[0].preventScroll, true);
  const list = results.chapterList();
  assert.equal(list.props.tabIndex, -1, 'chapter region accepts programmatic focus without a tab stop');
  assert.ok(list.props.children.length > 0);
  for (const chapter of list.props.children) {
    assert.match(chapter.props.className, /opacity-100/);
  }
});


for (const label of ['Copy chapter list', 'Copy results link', 'Copy book code']) {
  test(`${label} does not report an old clipboard operation on a different book`, async () => {
    for (const fails of [false, true]) {
      let settle;
      const results = mountResults({ copy: () => new Promise((resolve, reject) => {
        settle = () => fails ? reject(new Error('denied')) : resolve();
      }) });
      results.runEffects();
      const pending = results.click(label);
      results.navigate('/results?code=1B-2B-3C-4-5-6A-7B-8C-9A-10B-11');
      results.runEffects();
      settle();
      await pending;
      assert.ok(results.button(label), 'new book retains its untouched copy control');
      assert.equal(results.alerts().length, 0, 'old clipboard failures must not appear on the new book');
    }
  });
}

test('changing personalization clears completed copy feedback', async () => {
  const results = mountResults();
  results.runEffects();
  await results.click('Copy results link');
  assert.ok(results.button('Copied results link'));
  results.navigate('/results?code=1A-2B-3C-4-5-6A-7B-8C-9A-10B-11&name=Alex');
  results.runEffects();
  assert.ok(results.button('Copy results link'));
});

test('an old failed native share cannot copy its link after book navigation', async () => {
  let rejectShare;
  let copies = 0;
  const results = mountResults({
    navigator: { share: () => new Promise((resolve, reject) => { rejectShare = reject; }) },
    copy: async () => { copies++; },
  });
  results.runEffects();
  const pending = results.click('Share results');
  results.navigate('/results?code=1B-2B-3C-4-5-6A-7B-8C-9A-10B-11');
  results.runEffects();
  rejectShare(new Error('share failed'));
  await pending;
  assert.equal(copies, 0, 'do not replace the clipboard with a book the reader left');
  assert.ok(results.button('Share results'));
});


test('chapter downloads keep their blob URL alive until the browser can start reading it', () => {
  for (const failClick of [false, true]) {
    const events = [];
    const timers = [];
    const link = { click() {
      events.push('click');
      if (failClick) throw new Error('download blocked');
    } };
    const results = mountResults({
      document: {
        title: 'Hyper Reality',
        createElement: () => link,
        body: {
          appendChild: () => events.push('append'),
          removeChild: () => events.push('remove'),
        },
      },
      URL: {
        createObjectURL(blob) {
          assert.equal(blob.type, 'text/plain;charset=utf-8');
          return 'blob:chapter-list';
        },
        revokeObjectURL: url => events.push(['revoke', url]),
      },
      setTimeout: (callback, delay) => timers.push({ callback, delay }),
    });
    assert.doesNotThrow(() => results.click('Download .txt'));
    assert.equal(results.alerts().length, failClick ? 1 : 0);
    assert.deepEqual(events, ['append', 'click', 'remove']);
    assert.equal(link.href, 'blob:chapter-list');
    assert.match(link.download, /^hyper-reality-.*\.txt$/);
    assert.equal(timers.length, 1);
    assert.ok(timers[0].delay >= 1000);
    timers[0].callback();
    assert.deepEqual(events.at(-1), ['revoke', 'blob:chapter-list']);
  }
});


test('blocked blob downloads announce recovery options and successful retry clears the error', () => {
  let blocked = true;
  const link = { click() {} };
  const results = mountResults({
    document: { title: 'Hyper Reality', createElement: () => link,
      body: { appendChild() {}, removeChild() {} } },
    URL: {
      createObjectURL() {
        if (blocked) throw new Error('blob URLs unavailable');
        return 'blob:retry';
      },
      revokeObjectURL() {},
    },
  });
  results.runEffects();
  assert.doesNotThrow(() => results.click('Download .txt'));
  assert.match(results.alerts()[0].props.children, /Copy chapter list or Print/);
  blocked = false;
  results.click('Download .txt');
  assert.equal(results.alerts().length, 0);
  blocked = true;
  results.click('Download .txt');
  results.navigate('/results?code=1B-2B-3C-4-5-6A-7B-8C-9A-10B-11');
  results.runEffects();
  assert.equal(results.alerts().length, 0, 'do not carry download errors into another book');
});


test('download filenames preserve international reader names and safe Unicode boundaries', () => {
  const code = '1A-2B-3C-4-5-6A-7B-8C-9A-10B-11';
  for (const [name, slug] of [
    ['Élodie', 'élodie'],
    ['E\u0301lodie', 'élodie'],
    ['王小明', '王小明'],
    ['अनन्या', 'अनन्या'],
    ['a'.repeat(39) + '𠮷王', 'a'.repeat(39) + '𠮷'],
    ['Alex / Sam: *?<>|', 'alex-sam'],
    ['🎲', ''],
  ]) {
    const link = { click() {} };
    const results = mountResults({
      query: new URLSearchParams({ code, name }).toString(),
      document: { title: 'Hyper Reality', createElement: () => link,
        body: { appendChild() {}, removeChild() {} } },
      URL: { createObjectURL: () => 'blob:book', revokeObjectURL() {} },
    });
    results.runEffects();
    results.click('Download .txt');
    assert.equal(link.download, `hyper-reality-${slug ? `${slug}-` : ''}${code.toLowerCase()}.txt`, name);
    assert.equal(results.alerts().length, 0);
  }
});


test('cover-name IME confirmation does not submit a partially composed name', () => {
  const page = mountResults();
  page.changeName('山田');
  for (const nativeEvent of [{ isComposing: true, keyCode: 13 }, { isComposing: false, keyCode: 229 }]) {
    let prevented = false;
    page.nameKeyDown({ key: 'Enter', nativeEvent, preventDefault() { prevented = true; } });
    assert.equal(prevented, true, 'composition Enter must not implicitly submit the form');
    assert.equal(page.routes.length, 0);
    assert.equal(page.nameValue(), '山田');
  }
  let prevented = false;
  page.nameKeyDown({ key: 'Enter', nativeEvent: { isComposing: false, keyCode: 13 }, preventDefault() { prevented = true; } });
  assert.equal(prevented, false, 'ordinary Enter retains native form submission');
  page.saveName();
  assert.equal(new URL(page.routes.at(-1), 'https://example.com').searchParams.get('name'), '山田');
});

for (const label of ['Copy chapter list', 'Copy results link', 'Copy book code']) {
  test(`${label} blocks overlapping clipboard requests and permits retry after failure`, async () => {
    const pending = [];
    const results = mountResults({ copy: () => new Promise((resolve, reject) => pending.push({ resolve, reject })) });
    results.runEffects();
    const button = results.button(label);
    const first = button.props.onClick();
    const duplicate = button.props.onClick(); // A second click can arrive before React renders.
    assert.equal(pending.length, 1, 'one pending clipboard write at a time');
    assert.equal(results.button('Copying…').props['aria-busy'], true);
    for (const other of ['Copy chapter list', 'Copy results link', 'Copy book code']) {
      const control = results.button(other);
      if (control) {
        assert.equal(control.props.disabled, true);
        await control.props.onClick();
      }
    }
    assert.equal(pending.length, 1, 'other copy actions must not race the clipboard write');
    pending[0].reject(new Error('permission denied'));
    await first;
    await duplicate;
    assert.equal(results.button(label).props.disabled, false, 'restore controls on rejection');
    assert.equal(results.alerts().length, 1);
    const retry = results.click(label);
    pending[1].resolve();
    await retry;
    assert.equal(results.button('Copying…'), undefined);
    assert.equal(results.alerts().length, 0, 'successful retry clears failure feedback');
  });
}


test('share fallback and direct copy actions share one synchronous clipboard lock', async () => {
  const pending = [];
  const results = mountResults({ copy: () => new Promise(resolve => pending.push(resolve)) });
  const share = results.button('Share results').props.onClick;
  const copy = results.button('Copy results link').props.onClick;
  const first = share();
  const duplicate = share(); // Same render, before disabled state can update.
  const competing = copy();
  assert.equal(pending.length, 1);
  assert.equal(results.button('Copy results link').props.disabled, true);
  pending[0]();
  await Promise.all([first, duplicate, competing]);

  const next = copy();
  assert.equal(results.button('Copied share link').props.disabled, true);
  await share();
  assert.equal(pending.length, 2, 'sharing cannot start during a direct copy');
  pending[1]();
  await next;
  assert.equal(results.button('Copied share link').props.disabled, false);
});

test('native share holds the shared lock until completion or cancellation', async () => {
  let finish;
  let shareCalls = 0;
  let copyCalls = 0;
  const results = mountResults({
    navigator: { share: () => { shareCalls++; return new Promise((resolve, reject) => { finish = reject; }); } },
    copy: async () => { copyCalls++; },
  });
  const share = results.button('Share results').props.onClick;
  const copy = results.button('Copy book code').props.onClick;
  const first = share();
  await share();
  await copy();
  assert.equal(shareCalls, 1);
  assert.equal(copyCalls, 0);
  finish(new DOMException('Cancelled', 'AbortError'));
  await first;
  await copy();
  assert.equal(copyCalls, 1, 'cancellation releases the lock');
});
