// @vitest-environment node
// リリースの PR の版を出す台本 (scripts/release/next-version.mjs・イシュー#875) を、
// 一時フォルダに本物の git の repo と bare の origin を作り、CLI を子プロセスで流して確かめる (外へは接続しない)。
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../../scripts/release/next-version.mjs', import.meta.url));
const ENV = {
  ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid',
};
const SITE = { mode: 'list', include: ['index.html', 'js/**', 'css/**'], mustExist: [], mustNotExist: [] };
const INDEX = '<p class="about-version">バージョン <span data-app-release>v1.0.0</span></p>\n';

let tmp; let repo; let origin;
const g = (cwd, ...args) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: ENV });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
const put = (p, text) => { mkdirSync(dirname(join(repo, p)), { recursive: true }); writeFileSync(join(repo, p), text); };
const commit = (files, msg) => {
  for (const [p, t] of Object.entries(files)) put(p, t);
  g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', msg);
  return g(repo, 'rev-parse', 'HEAD');
};
const run = (...args) => spawnSync(process.execPath, [CLI, '--date', '2026-12-27', ...args], { cwd: repo, encoding: 'utf8', env: ENV });

function setup({ tag = true } = {}) {
  tmp = mkdtempSync(join(tmpdir(), 'nv875-'));
  origin = join(tmp, 'origin.git'); repo = join(tmp, 'work');
  g(tmp, 'init', '-q', '--bare', '-b', 'main', origin);
  g(tmp, 'init', '-q', '-b', 'main', repo);
  g(repo, 'remote', 'add', 'origin', origin);
  commit({ 'index.html': INDEX, 'scripts/pages/site-files.json': JSON.stringify(SITE), 'js/app.js': '1\n' }, 'chore: はじめ');
  if (tag) g(repo, 'tag', 'v1.0.0'); // 軽い tag (リリースの日の 30-rebuild と同じ)
  g(repo, 'push', '-q', 'origin', 'main', ...(tag ? ['v1.0.0'] : []));
  g(repo, 'fetch', '-q', 'origin');
  g(repo, 'checkout', '-q', '-b', 'release/2026-12-27');
}

describe('next-version.mjs (#875)', () => {
  beforeEach(() => setup());
  afterEach(() => rmSync(tmp, { recursive: true, force: true }));

  it('feat が外から見える所を変えていれば中を上げる', () => {
    commit({ 'js/app.js': '2\n' }, 'feat: 画面に行を足す\n\nIssue: #12');
    commit({ 'cf-worker/hub.js': 'x\n' }, 'feat(hub): 口を足す\n\nIssue: #34');
    commit({ 'js/b.js': 'b\n' }, 'fix: 直す\n\nIssue: #56');
    const r = run();
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('題: v1.1.0 リリース（2026-12-27）');
    expect(r.stdout).toContain('v1.0.0 → v1.1.0（中を上げた：外から見て挙動が変わる物 2 件＝#12・#34）');
    const j = JSON.parse(run('--json').stdout);
    expect(j).toMatchObject({ ok: true, prev: 'v1.0.0', next: 'v1.1.0', kind: 'minor', title: 'v1.1.0 リリース（2026-12-27）' });
    expect(j.commits.map((c) => c.raisesMinor)).toEqual([true, true, false]);
  });

  it('feat でも台本・テスト・docs・cf-worker のテストだけなら右を上げる', () => {
    commit({ 'scripts/release/x.mjs': 'x\n', 'tests/unit/x.test.js': 't\n' }, 'feat: 台本を足す\n\nIssue: #7');
    commit({ 'cf-worker/tests/hub.test.js': 't\n', 'docs/ops/a.md': 'a\n' }, 'feat: 検査と文書\n\nIssue: #8');
    commit({ 'js/app.js': '3\n' }, 'fix: 画面の直し\n\nIssue: #9');
    const r = run('--json');
    expect(r.status, r.stderr).toBe(0);
    const j = JSON.parse(r.stdout);
    expect(j).toMatchObject({ next: 'v1.0.1', kind: 'patch', title: 'v1.0.1 リリース（2026-12-27）' });
    expect(j.lead).toBe('v1.0.0 → v1.0.1（右を上げた：外から見て挙動が変わる物は無い・入った commit 3 件）');
  });

  it('左を上げる変更 (! か BREAKING CHANGE:) が在れば止まる (exit 3)', () => {
    commit({ 'js/app.js': '4\n' }, 'feat!: 形を変える\n\nIssue: #1');
    const r = run();
    expect(r.status).toBe(3);
    expect(r.stderr).toContain('左を上げる変更が在る');
    g(repo, 'reset', '-q', '--hard', 'origin/main');
    commit({ 'js/app.js': '5\n' }, 'fix: 直す\n\nBREAKING CHANGE: 古いデータを読めない\nIssue: #2');
    expect(run().status).toBe(3);
  });

  it('v* の tag が無ければ止まる (exit 2)', () => {
    rmSync(tmp, { recursive: true, force: true });
    setup({ tag: false });
    commit({ 'js/app.js': '6\n' }, 'feat: 足す\n\nIssue: #3');
    const r = run();
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('v1.0.0 がまだ無い');
  });

  it('上書きは --reason が要り、本文に台本の値と人の値を残す', () => {
    commit({ 'js/app.js': '7\n' }, 'fix: 直す\n\nIssue: #4');
    const bad = run('--version', 'v1.2.0');
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain('--reason');
    const ok = run('--version', 'v1.2.0', '--reason', '中身は直しだが案内の都合で中を上げる', '--json');
    expect(ok.status, ok.stderr).toBe(0);
    const j = JSON.parse(ok.stdout);
    expect(j).toMatchObject({ computed: 'v1.0.1', next: 'v1.2.0', title: 'v1.2.0 リリース（2026-12-27）' });
    expect(j.lead).toContain('台本の値 v1.0.1 → 人の値 v1.2.0（中身は直しだが案内の都合で中を上げる）');
    expect(run('--version', 'v1.0.0', '--reason', 'x').status).toBe(1); // 前の版より大きくない
    expect(run('--version', '1.2.0', '--reason', 'x').status).toBe(1); // 形が違う
  });

  it('同じ名前の tag が origin に在れば落ちる', () => {
    const sha = commit({ 'js/app.js': '8\n' }, 'feat: 足す\n\nIssue: #5');
    g(repo, 'tag', 'v1.1.0', sha);
    g(repo, 'push', '-q', 'origin', 'v1.1.0');
    g(repo, 'tag', '-d', 'v1.1.0'); // 手元には無くても origin を見て落ちる
    const r = run();
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('同じ名前の tag が origin に在る: v1.1.0');
  });

  it('--write で index.html の data-app-release を同じ値に書き換える', () => {
    commit({ 'js/app.js': '9\n' }, 'feat: 足す\n\nIssue: #6');
    const r = run('--write');
    expect(r.status, r.stderr).toBe(0);
    expect(readFileSync(join(repo, 'index.html'), 'utf8')).toBe(INDEX.replace('v1.0.0', 'v1.1.0'));
    expect(r.stdout).toContain('data-app-release を v1.1.0 に書き換えた');
  });
});
