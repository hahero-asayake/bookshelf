// @vitest-environment node
// アプリの版の字と tag の検査 (scripts/check-app-release.mjs・npm run lint:app-release・イシュー#875) を、
// 一時フォルダに本物の git の repo を作り、CLI を子プロセスで流して (a)〜(d) を確かめる (外へは接続しない)。
import { describe, it, expect, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../../scripts/check-app-release.mjs', import.meta.url));
const ENV = {
  ...process.env, CI: '', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid',
};
const html = (v, n = 1) => `<p class="about-version">バージョン <span data-app-release>${v}</span></p>\n`
  + (n > 1 ? `<i data-app-release>${v}</i>\n` : '');

let tmp;
const g = (...args) => {
  const r = spawnSync('git', args, { cwd: tmp, encoding: 'utf8', env: ENV });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
const commit = (text, msg = 'x') => { writeFileSync(join(tmp, 'index.html'), text); g('add', '-A'); g('commit', '-q', '-m', msg); };
const run = (env = {}) => spawnSync(process.execPath, [CLI, '--cwd', tmp], { encoding: 'utf8', env: { ...ENV, ...env } });
const repo = () => { tmp = mkdtempSync(join(tmpdir(), 'car875-')); g('init', '-q', '-b', 'main'); };

describe('check-app-release.mjs (#875)', () => {
  afterEach(() => rmSync(tmp, { recursive: true, force: true }));

  it('(a) 置き場が1か所でない・形が違うと落ちる', () => {
    repo();
    commit(html('v1.0.0', 2));
    expect(run().stderr).toContain('ちょうど1か所でない (2 か所)');
    commit('<p>なし</p>\n');
    expect(run().stderr).toContain('(0 か所)');
    commit(html('1.0.0'));
    const r = run();
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('(a) index.html の data-app-release の字が vX.Y.Z の形でない: 1.0.0');
  });

  it('(b) tag が無い間は v1.0.0 なら通り、それ以外は落ちる', () => {
    repo();
    commit(html('v1.0.0'));
    const ok = run();
    expect(ok.status, ok.stderr).toBe(0);
    expect(ok.stdout).toContain('OK (data-app-release=v1.0.0)');
    commit(html('v1.1.0'));
    expect(run().stderr).toContain('(b) v* の tag がまだ無い');
  });

  it('(c) tag の index.html の字が tag の名前と違えば落ちる (軽い tag も注釈つきも読む)', () => {
    repo();
    commit(html('v1.0.0'));
    g('tag', 'v1.0.0'); // 軽い tag
    commit(html('v1.1.0'));
    g('tag', '-a', 'v1.1.0', '-m', 'v1.1.0（2026-12-27）'); // 注釈つき
    expect(run().status).toBe(0);
    g('tag', 'v1.2.0', 'v1.0.0'); // 字は v1.0.0 のまま
    commit(html('v1.2.0'));
    const r = run();
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('(c) tag v1.2.0 の index.html の字が tag の名前と違う: v1.0.0');
  });

  it('(d) 字が一番大きい tag より小さいと落ちる', () => {
    repo();
    commit(html('v1.0.0'));
    g('tag', 'v1.0.0');
    commit(html('v1.1.0'));
    g('tag', '-a', 'v1.1.0', '-m', 'v1.1.0');
    commit(html('v1.0.1'));
    const r = run();
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('(d) 字 v1.0.1 が一番大きい tag v1.1.0 より小さい');
  });

  it('git の repo の外では (a) だけ見て飛ばす。CI=true なら落とす', () => {
    tmp = mkdtempSync(join(tmpdir(), 'car875-'));
    writeFileSync(join(tmp, 'index.html'), html('v1.0.0'));
    const r = run();
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('git の repo の外なので (b)〜(d)');
    const ci = run({ CI: 'true' });
    expect(ci.status).toBe(1);
    expect(ci.stderr).toContain('CI では飛ばさない');
  });
});
