// @vitest-environment node
// 公開の門 (scripts/git/public-gate.mjs・イシュー#845) を、一時の git リポジトリを作って本体を流して確かめる。
// 見本の値は実行時に組み立てる (このファイル自身が門に当たらないように)。
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const GATE = fileURLToPath(new URL('../../scripts/git/public-gate.mjs', import.meta.url));
const HOME_LIKE = ['', 'ho' + 'me', 'alice', 'work', 'a.txt'].join('/');
const TAILNET = 'box.' + 'tail' + 'c0ffee' + '.t' + 's.n' + 'et';
const MACHINE = 'zeb' + 'ra' + 'box';
const sha12 = (s) => createHash('sha256').update(s, 'utf8').digest('hex').slice(0, 12);

let repo; let cfg;
const g = (...args) => {
  const r = spawnSync('git', args, { cwd: repo, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout.trim();
};
const put = (p, text) => { mkdirSync(dirname(join(repo, p)), { recursive: true }); writeFileSync(join(repo, p), text); };
const commit = (msg) => { g('add', '-A'); g('commit', '-q', '-m', msg); return g('rev-parse', 'HEAD'); };
function gate(args, env = {}) {
  const e = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', BOOKSHELF_PUBLIC_GATE_DIR: cfg, ...env };
  delete e.BOOKSHELF_PUBLIC_GATE_TERMS_TEXT; delete e.GITHUB_ACTIONS;
  if (!('BOOKSHELF_PUBLIC_GATE_TERMS' in env)) delete e.BOOKSHELF_PUBLIC_GATE_TERMS;
  if (!('BOOKSHELF_PUBLIC_GATE' in env)) delete e.BOOKSHELF_PUBLIC_GATE;
  const r = spawnSync(process.execPath, [GATE, ...args], { cwd: repo, encoding: 'utf8', env: e });
  return { code: r.status, out: r.stdout + r.stderr };
}
const BLOCK = { BOOKSHELF_PUBLIC_GATE: 'block' };

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'pg845-repo-'));
  cfg = mkdtempSync(join(tmpdir(), 'pg845-cfg-'));
  g('init', '-q', '-b', 'main');
  g('config', 'user.name', 't'); g('config', 'user.email', 't@users.noreply.github.com');
  put('src/app.js', 'const a = 1;\n');
  commit('init');
});
afterEach(() => { rmSync(repo, { recursive: true, force: true }); rmSync(cfg, { recursive: true, force: true }); });

describe('public-gate', () => {
  it('(a) 型に当たる行を足した commit で落ち、字は出さない', () => {
    const base = g('rev-parse', 'HEAD');
    put('src/app.js', `const a = 1;\nconst p = '${HOME_LIKE}';\n`);
    commit('add path');
    const r = gate(['--range', `${base}..HEAD`], BLOCK);
    expect(r.code).toBe(10);
    expect(r.out).toMatch(/\[止める\] home-path src\/app\.js:2 /);
    expect(r.out).toContain(`sha=${sha12(HOME_LIKE.slice(0, HOME_LIKE.indexOf('work')))}`);
    expect(r.out).not.toContain('alice');
  });

  it('(b) 許可 (rule・path・digest) が合えば通る', () => {
    const base = g('rev-parse', 'HEAD');
    put('src/app.js', `const p = '${HOME_LIKE}';\n`);
    commit('add path');
    const hit = HOME_LIKE.slice(0, HOME_LIKE.indexOf('work'));
    writeFileSync(join(cfg, 'public-gate.allow.json'), JSON.stringify({ version: 1, entries: [{ rule: 'home-path', path: 'src/*.js', digest: sha12(hit), reason: '見本' }] }));
    const r = gate(['--range', `${base}..HEAD`], BLOCK);
    expect(r.code).toBe(0);
    expect(r.out).toContain('許可で外した=1');
  });

  it('(c) 入れてよい場所の一覧の外へ足したファイルで落ちる', () => {
    const base = g('rev-parse', 'HEAD');
    writeFileSync(join(cfg, 'public-gate.paths.txt'), 'src/**\n!**/*-results.md\n');
    put('notes/x.md', 'hello\n');
    put('src/845-results.md', 'hello\n');
    commit('add notes');
    const r = gate(['--range', `${base}..HEAD`], BLOCK);
    expect(r.code).toBe(10);
    expect(r.out).toMatch(/path-not-allowed notes\/x\.md/);
    expect(r.out).toMatch(/path-not-allowed src\/845-results\.md/);
    expect(r.out).toContain('場所の検査=有効');
  });

  it('(d) commit の文面に当たると落ちる', () => {
    const base = g('rev-parse', 'HEAD');
    put('src/b.js', 'ok\n');
    commit(`fix: ${TAILNET} で確かめた`);
    const r = gate(['--range', `${base}..HEAD`], BLOCK);
    expect(r.code).toBe(10);
    expect(r.out).toMatch(/tailnet-host <commit-msg>:1 /);
    expect(r.out).not.toContain('c0ffee');
  });

  it('(e) 既に在る行は増えた分のモードで見逃し、(f) 木の全体のモードで拾う', () => {
    put('docs/old.md', `${HOME_LIKE}\n`);
    commit('old');
    const base = g('rev-parse', 'HEAD');
    put('docs/old.md', `${HOME_LIKE}\nnew line\n`);
    commit('edit other line');
    const range = gate(['--range', `${base}..HEAD`], BLOCK);
    expect(range.code).toBe(0);
    expect(range.out).toContain('止める=0');
    const tree = gate(['--tree', 'HEAD'], BLOCK);
    expect(tree.code).toBe(10);
    expect(tree.out).toMatch(/home-path docs\/old\.md:1 /);
  });

  it('(g) 固有の語のファイルが無い時は一般の型だけで動き、その旨を出す。在れば当てる', () => {
    const base = g('rev-parse', 'HEAD');
    put('src/c.js', `// ${MACHINE} で動かす\n`);
    commit('add c');
    const without = gate(['--range', `${base}..HEAD`], BLOCK);
    expect(without.code).toBe(0);
    expect(without.out).toContain('固有の語のファイルが無い');
    const terms = join(cfg, 'terms.txt');
    writeFileSync(terms, `# terms\n[machine-name] block\n${MACHINE}\n`);
    const withT = gate(['--range', `${base}..HEAD`], { ...BLOCK, BOOKSHELF_PUBLIC_GATE_TERMS: terms });
    expect(withT.code).toBe(10);
    expect(withT.out).toMatch(/machine-name src\/c\.js:1 /);
    expect(withT.out).not.toContain(MACHINE);
  });

  it('(h) 警告だけ (既定の mode=warn) なら当たっても exit 0', () => {
    const base = g('rev-parse', 'HEAD');
    put('src/d.js', `x('${HOME_LIKE}')\n`);
    commit('add d');
    const r = gate(['--range', `${base}..HEAD`]);
    expect(r.code).toBe(0);
    expect(r.out).toContain('mode=warn');
    expect(r.out).toContain('警告だけ');
  });

  it('(i) 新しい根が設定されていれば、その子孫でない head を止める・空なら飛ばす', () => {
    const oldHead = g('rev-parse', 'HEAD');
    g('checkout', '-q', '--orphan', 'fresh');
    put('src/app.js', 'fresh\n');
    const newRoot = commit('fresh root');
    expect(gate(['--range', `${newRoot}..${oldHead}`], BLOCK).out).toContain('新しい根=skip');
    g('config', 'bookshelf.publicGateRoot', newRoot);
    const ng = gate(['--range', `${newRoot}..${oldHead}`], BLOCK);
    expect(ng.code).toBe(10);
    expect(ng.out).toContain('not-descendant-of-new-root');
    put('src/e.js', 'ok\n');
    commit('on fresh');
    expect(gate(['--range', `${newRoot}..HEAD`], BLOCK).out).toContain('新しい根=ok');
  });

  it('(k) 手元のデータ・状態の置き場 (~ / $HOME の .local/share・.local/state の具体のパス) を拾い、.local/bin や他の ~ の道は拾わない', () => {
    const base = g('rev-parse', 'HEAD');
    const LOCAL = '.lo' + 'cal';
    put('src/k.js', [
      `a('~/${LOCAL}/sh` + `are/someapp/key')`,
      `b('$HOME/${LOCAL}/st` + `ate/someapp/state.json')`,
      `c('~/${LOCAL}/bin/tool')`,
      `d('~/work/notes/a.txt')`,
    ].join('\n') + '\n');
    commit('add k');
    const r = gate(['--range', `${base}..HEAD`], BLOCK);
    expect(r.code).toBe(10);
    expect(r.out).toMatch(/\[止める\] xdg-data-path src\/k\.js:1 /);
    expect(r.out).toMatch(/\[止める\] xdg-data-path src\/k\.js:2 /);
    expect(r.out).not.toMatch(/src\/k\.js:3 /);
    expect(r.out).not.toMatch(/src\/k\.js:4 /);
    expect(r.out).not.toContain('someapp');
  });

  it('(j) 許可のファイルが壊れていれば設定の誤りで exit 20', () => {
    writeFileSync(join(cfg, 'public-gate.allow.json'), '{ broken');
    const r = gate(['--tree', 'HEAD']);
    expect(r.code).toBe(20);
    expect(r.out).toContain('設定の誤り');
  });

  it('(l) 固有の語は前後が英数字の時だけ外す＝_・-・日本語・行の端が隣なら当たる (イシュー#894)', () => {
    const lines = [
      `dir 41_${MACHINE}/notes`, // 1 前が _ (#894 の前は \b のため漏れていた)
      `${MACHINE}_old`, // 2 後ろが _
      `__${MACHINE}__`, // 3 前後とも _
      `a-${MACHINE}-b`, // 4 前後とも -
      `日本${MACHINE}語`, // 5 前後とも英数字でない字
      MACHINE.toUpperCase(), // 6 大文字 (行の端)
      `x${MACHINE}`, // 7 前が英字＝語の一部なので当たらない
      `${MACHINE}2`, // 8 後ろが数字＝当たらない
      `9${MACHINE}x`, // 9 前後とも英数字＝当たらない
    ];
    put('notes/u.txt', `${lines.join('\n')}\n`);
    commit('add u');
    const terms = join(cfg, 'terms.txt');
    writeFileSync(terms, `[machine-name] block\n${MACHINE}\n`);
    const r = gate(['--tree', 'HEAD'], { ...BLOCK, BOOKSHELF_PUBLIC_GATE_TERMS: terms });
    expect(r.code).toBe(10);
    const got = [...r.out.matchAll(/\[止める\] machine-name notes\/u\.txt:(\d+) /g)].map((m) => Number(m[1]));
    expect(got).toEqual([1, 2, 3, 4, 5, 6]);
    expect(r.out).not.toContain(MACHINE);
    expect(r.out).not.toContain(MACHINE.toUpperCase());
  });
});
