// @vitest-environment node
// merge の後に版の名前の tag を打つ台本 (scripts/release/tag-release.mjs・イシュー#875) を、
// 一時フォルダに本物の git の repo と bare の origin を作り、CLI を子プロセスで流して確かめる。
// gh は --pr-json と偽の gh (引数を書き出すだけの node の台本) で置き換える (外へは接続しない)。
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync, chmodSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../../scripts/release/tag-release.mjs', import.meta.url));
const ENV = {
  ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid',
};
delete ENV.BOOKSHELF_GH;
const index = (v) => `<p class="about-version">バージョン <span data-app-release>${v}</span></p>\n`;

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
const remoteTags = () => g(repo, 'ls-remote', '--tags', 'origin');

// main に v1.0.0 (軽い tag) → release/2026-12-27 で画面の字を appVersion にして merge commit で main へ入れる。
function setup({ appVersion = 'v1.1.0' } = {}) {
  tmp = mkdtempSync(join(tmpdir(), 'tr875-'));
  origin = join(tmp, 'origin.git'); repo = join(tmp, 'work');
  g(tmp, 'init', '-q', '--bare', '-b', 'main', origin);
  g(tmp, 'init', '-q', '-b', 'main', repo);
  g(repo, 'remote', 'add', 'origin', origin);
  commit({ 'index.html': index('v1.0.0'), 'js/app.js': '1\n' }, 'chore: はじめ');
  g(repo, 'tag', 'v1.0.0'); // 軽い tag (リリースの日の 30-rebuild と同じ)
  g(repo, 'checkout', '-q', '-b', 'release/2026-12-27');
  commit({ 'index.html': index(appVersion), 'js/app.js': '2\n' }, 'feat: 足す\n\nIssue: #12');
  g(repo, 'checkout', '-q', 'main');
  g(repo, 'merge', '-q', '--no-ff', '-m', 'Merge pull request #90 from release/2026-12-27', 'release/2026-12-27');
  g(repo, 'push', '-q', 'origin', 'main', 'v1.0.0');
  return g(repo, 'rev-parse', 'HEAD');
}
const prJson = (over = {}) => {
  const p = join(tmp, 'pr.json');
  writeFileSync(p, JSON.stringify({
    number: 90, state: 'MERGED', baseRefName: 'main', title: 'v1.1.0 リリース（2026-12-27）',
    body: 'v1.0.0 → v1.1.0（中を上げた：外から見て挙動が変わる物 1 件＝#12）\n', mergeCommit: { oid: mergeSha }, ...over,
  }));
  return p;
};
// 偽の gh：受けた引数と --notes-file の中身を gh-call.json に書くだけ。
function fakeGh() {
  const p = join(tmp, 'fake-gh.mjs');
  writeFileSync(p, `#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
const a = process.argv.slice(2);
const i = a.indexOf('--notes-file');
writeFileSync(${JSON.stringify(join(tmp, 'gh-call.json'))}, JSON.stringify({ args: a, notes: i >= 0 ? readFileSync(a[i + 1], 'utf8') : null }));
`);
  chmodSync(p, 0o755);
  return p;
}
const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: repo, encoding: 'utf8', env: ENV });

let mergeSha;

describe('tag-release.mjs (#875)', () => {
  beforeEach(() => { mergeSha = setup(); });
  afterEach(() => rmSync(tmp, { recursive: true, force: true }));

  it('空回しは打つ命令を出すだけで、手元にも origin にも tag を打たない', () => {
    const before = remoteTags();
    const r = run('--pr-json', prJson());
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('空回し');
    expect(r.stdout).toContain(`git tag -a v1.1.0 ${mergeSha} -m "v1.1.0（2026-12-27）"`);
    expect(remoteTags()).toBe(before);
    expect(g(repo, 'tag', '-l', 'v1.1.0')).toBe('');
  });

  it('--apply で注釈つきの tag が origin に乗り、^{} の sha が merge commit と同じ', () => {
    const r = run('--pr-json', prJson(), '--apply');
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain(`確かめた: origin の v1.1.0^{} = ${mergeSha}`);
    const lines = remoteTags().split('\n');
    expect(lines).toContain(`${mergeSha}\trefs/tags/v1.1.0^{}`);
    expect(g(origin, 'cat-file', '-t', 'v1.1.0')).toBe('tag'); // 注釈つき
    expect(g(origin, 'tag', '-l', '--format=%(contents:subject)', 'v1.1.0')).toBe('v1.1.0（2026-12-27）');
  });

  it('--apply --release で偽の gh に Release を作らせ、本文は PR の本文', () => {
    const gh = fakeGh();
    const r = run('--pr-json', prJson(), '--apply', '--release', '--gh', gh);
    expect(r.status, r.stderr).toBe(0);
    const call = JSON.parse(readFileSync(join(tmp, 'gh-call.json'), 'utf8'));
    expect(call.args.slice(0, 5)).toEqual(['release', 'create', 'v1.1.0', '--title', 'v1.1.0']);
    expect(call.notes).toContain('v1.0.0 → v1.1.0');
  });

  it('画面の字が題の版と違えば落ちて何も打たない', () => {
    rmSync(tmp, { recursive: true, force: true });
    mergeSha = setup({ appVersion: 'v1.0.1' });
    const r = run('--pr-json', prJson(), '--apply');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('index.html の版の字 (v1.0.1) が題の版 (v1.1.0) と違う');
    expect(remoteTags()).not.toContain('v1.1.0');
  });

  it('同じ名前の tag が origin に在れば落ちる (手元に無くても)', () => {
    g(repo, 'tag', 'v1.1.0', 'v1.0.0');
    g(repo, 'push', '-q', 'origin', 'v1.1.0');
    g(repo, 'tag', '-d', 'v1.1.0');
    const r = run('--pr-json', prJson(), '--apply');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('同じ名前の tag が origin に在る: v1.1.0');
  });

  it('版が前の tag 以下・題の形の誤り・MERGED でない・main に無い commit は落ちる', () => {
    expect(run('--pr-json', prJson({ title: 'v1.0.0 リリース（2026-12-27）' })).stderr).toContain('前の版 v1.0.0 より大きくない');
    const bad = run('--pr-json', prJson({ title: '1.1.0 リリース' }));
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain('題の頭が');
    expect(run('--pr-json', prJson({ state: 'OPEN' })).stderr).toContain('MERGED でない');
    g(repo, 'checkout', '-q', '-b', 'side');
    const side = commit({ 'js/app.js': 'side\n' }, 'chore: main に入らない');
    const r = run('--pr-json', prJson({ mergeCommit: { oid: side } }), '--apply');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('に無い');
    expect(existsSync(join(tmp, 'gh-call.json'))).toBe(false);
    expect(remoteTags()).not.toContain('v1.1.0');
  });
});
