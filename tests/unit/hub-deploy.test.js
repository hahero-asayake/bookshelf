// @vitest-environment node
// ハブを本番へ出す台本 scripts/hub/deploy.mjs の検査と流れ (イシュー#864)。
// git・wrangler・diff・tar の起動 (io.run) と Cloudflare API・確かめ (io.fetch) を差し替えて、本体 runDeploy を通す。
// 本番を叩かない・外へ接続しない。cf-worker の toml と migrations は本物を読む。
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readdirSync, readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runDeploy } from '../../scripts/hub/deploy.mjs';
import { runRollback } from '../../scripts/hub/rollback.mjs';
import { TARGETS, REPO, lastMigration, parseDeployments, currentAndPrevious, buildMessage, VERSION_RE } from '../../scripts/hub/lib.mjs';

// 版の名前の節で使う本物の git (利用者の設定を読まない・署名しない・外へ接続しない)。
const GIT_ENV = {
    ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid'
};

const HEAD = 'a'.repeat(40);
const LAST = lastMigration(join(REPO, 'cf-worker'));
const V = (n) => `${String(n).repeat(8)}-0000-0000-0000-000000000000`;
const depText = (ids) => ids.map((id, i) => `Created:     2026-12-0${i + 1}T00:00:00.000Z\nAuthor:      x\nSource:      Upload\nMessage:     m${i}\nVersion(s):  (100%) ${id}\n                 Created:  x\n                     Tag:  -\n                 Message:  -\n`).join('\n');

let out;
function makeIo(o = {}) {
    const s = {
        head: HEAD, main: HEAD, dirty: '', ignored: '', fetchFails: false,
        prod: { 'asayake-hub': 'HUB-OLD', 'bookshelf-cdn': 'CDN-OLD' },
        local: { 'wrangler.hub.toml': 'HUB-NEW', 'wrangler.bookshelf.toml': 'CDN-NEW' },
        versions: { 'wrangler.hub.toml': [V(1), V(2)], 'wrangler.bookshelf.toml': [V(3), V(4)] },
        deployFails: {}, applyDeploy: true, probeStatus: null,
        ...o
    };
    const calls = { deploy: [], fetch: [] };
    const scriptOfToml = (toml) => Object.values(TARGETS).find((t) => t.toml === toml).script;
    const run = (cmd, args) => {
        if (cmd === 'git' && s.gitRepo) {
            // 版の名前の節: git だけを一時フォルダの本物の repo へ流す (wrangler・fetch は偽のまま)
            calls.git = [...(calls.git || []), args];
            return spawnSync('git', args, { cwd: s.gitRepo, encoding: 'utf8', env: GIT_ENV });
        }
        if (cmd === 'git') {
            if (args[0] === 'fetch') return { status: s.fetchFails ? 128 : 0, stdout: '' };
            if (args[0] === 'rev-parse') return { status: 0, stdout: (args[1] === 'HEAD' ? s.head : s.main) + '\n' };
            if (args[0] === 'status') return { status: 0, stdout: args.includes('--ignored') ? s.ignored : s.dirty };
            if (args[0] === 'describe') return { status: 128, stdout: '' }; // 既定は tag の無い commit
            if (args[0] === 'ls-remote') return { status: 0, stdout: '' };
            throw new Error(`想定外の git ${args.join(' ')}`);
        }
        if (cmd === 'diff') return { status: 1, stdout: '--- a\n+++ b\n-x\n+y\n' };
        const w = args.slice(1);
        const toml = w[w.indexOf('-c') + 1];
        if (w[0] === 'deployments') return { status: 0, stdout: depText(s.versions[toml]) };
        if (w[0] === 'deploy' && w.includes('--dry-run')) {
            const dir = w[w.indexOf('--outdir') + 1];
            mkdirSync(dir, { recursive: true });
            writeFileSync(join(dir, 'index.js'), s.local[toml]);
            return { status: 0, stdout: '' };
        }
        if (w[0] === 'deploy') {
            calls.deploy.push({ toml, args: w });
            if (s.deployFails[toml]) return { status: 1, stdout: '' };
            s.versions[toml] = [...s.versions[toml], V(9)];
            if (s.applyDeploy) s.prod[scriptOfToml(toml)] = s.local[toml];
            return { status: 0, stdout: '' };
        }
        throw new Error(`想定外の起動 ${cmd} ${args.join(' ')}`);
    };
    const fetch = async (url, init = {}) => {
        calls.fetch.push({ url, method: init.method || 'GET' });
        const m = url.match(/workers\/scripts\/([^/]+)\/content\/v2$/);
        if (m) {
            const body = `--B\r\nContent-Disposition: form-data; name="index.js"\r\n\r\n${s.prod[m[1]]}\r\n--B--\r\n`;
            return new Response(body, { status: 200, headers: { 'content-type': 'multipart/form-data; boundary=B' } });
        }
        if (s.probeStatus) return new Response('', { status: s.probeStatus });
        if (url.endsWith('/session') || url.endsWith('/usage')) return new Response('', { status: 401 });
        return new Response('', { status: 200 });
    };
    const logs = [];
    const io = { repo: REPO, run, fetch, sleep: async () => {}, log: (x) => logs.push(x), token: () => 'dummy', wranglerJs: 'wrangler.js', env: { BOOKSHELF_VERIFY_OUT: out, PATH: '' } };
    return { io, calls, logs, s };
}
const base = (more = []) => ['--target', 'all', '--issue', '864', '--d1-applied', LAST, '--execute', ...more];

beforeEach(() => { out = mkdtempSync(join(tmpdir(), 'hub-deploy-')); });
afterEach(() => { rmSync(out, { recursive: true, force: true }); });

describe('出さない検査 (exit 2・deploy を1回も呼ばない)', () => {
    const cases = [
        ['HEAD が origin/main と違う (祖先でも通さない)', { main: 'b'.repeat(40) }, base()],
        ['作業ツリーに変更', { dirty: ' M js/bookshelf.js' }, base()],
        ['cf-worker に未追跡', { dirty: '?? cf-worker/new.js' }, base()],
        ['cf-worker に無視されたファイル', { ignored: '!! cf-worker/.wrangler/' }, base()],
        ['git fetch の失敗', { fetchFails: true }, base()],
        ['--d1-applied の食い違い', {}, ['--target', 'all', '--issue', '864', '--d1-applied', '0001_index_articles.sql', '--execute']],
        ['--issue 無し', {}, ['--target', 'all', '--d1-applied', LAST, '--execute']],
        ['--target 無し', {}, ['--issue', '864', '--d1-applied', LAST, '--execute']],
        ['--expect-hub が今の版と違う', {}, base(['--expect-hub', V(7)])]
    ];
    for (const [name, o, argv] of cases) {
        it(name, async () => {
            const { io, calls } = makeIo(o);
            expect(await runDeploy(argv, io)).toBe(2);
            expect(calls.deploy).toHaveLength(0);
        });
    }
});

describe('出す流れ', () => {
    it('hub → cdn の順に出し、Message にイシュー番号と commit が入り、出した後の照合と確かめが通る', async () => {
        const { io, calls } = makeIo();
        expect(await runDeploy(base(['--note', 'テスト']), io)).toBe(0);
        expect(calls.deploy.map((d) => d.toml)).toEqual(['wrangler.hub.toml', 'wrangler.bookshelf.toml']);
        const a = calls.deploy[0].args;
        expect(a[a.indexOf('--message') + 1]).toBe(`#864 ${HEAD.slice(0, 7)} テスト`);
        expect(a[a.indexOf('--tag') + 1]).toBe(HEAD.slice(0, 7));
        expect(calls.fetch.some((f) => f.url.endsWith('/sitemap.xml'))).toBe(false);
        const rec = JSON.parse(readFileSync(join(out, readdirSync(out).find((f) => f.endsWith('.json'))), 'utf8'));
        expect(rec.targets.hub.result).toBe('deployed');
        expect(rec.targets.hub.before.version).toBe(V(2));
        expect(rec.targets.hub.after.version).toBe(V(9));
        expect(JSON.stringify(rec)).not.toContain('dummy');
    });
    it('本番 = HEAD の Worker は出さない', async () => {
        const { io, calls } = makeIo({ prod: { 'asayake-hub': 'HUB-NEW', 'bookshelf-cdn': 'CDN-OLD' } });
        expect(await runDeploy(base(), io)).toBe(0);
        expect(calls.deploy.map((d) => d.toml)).toEqual(['wrangler.bookshelf.toml']);
    });
    it('--execute が無ければ deploy を呼ばない (空回し)', async () => {
        const { io, calls } = makeIo();
        expect(await runDeploy(['--target', 'all', '--issue', '864', '--d1-applied', LAST], io)).toBe(0);
        expect(calls.deploy).toHaveLength(0);
    });
    it('hub が失敗したら cdn を呼ばない', async () => {
        const { io, calls } = makeIo({ deployFails: { 'wrangler.hub.toml': true } });
        expect(await runDeploy(base(), io)).toBe(1);
        expect(calls.deploy.map((d) => d.toml)).toEqual(['wrangler.hub.toml']);
    });
    it('出した後に本番が HEAD と一致しなければ exit 1 と戻す命令 (直前の版つき)・cdn へ進まない', async () => {
        const { io, calls, logs } = makeIo({ applyDeploy: false });
        expect(await runDeploy(base(), io)).toBe(1);
        expect(calls.deploy).toHaveLength(1);
        expect(logs.join('\n')).toContain(V(2));
    });
    it('確かめに NG が在れば exit 1', async () => {
        const { io } = makeIo({ probeStatus: 500 });
        expect(await runDeploy(base(), io)).toBe(1);
    });
});

describe('部品', () => {
    it('対象の表に oauth-proxy (wrangler.toml) が無い', () => {
        expect(Object.values(TARGETS).map((t) => t.toml)).toEqual(['wrangler.hub.toml', 'wrangler.bookshelf.toml']);
        expect(JSON.stringify(TARGETS)).not.toContain('oauth-proxy');
    });
    it('deployments list から今の版と直前の版を取る・100% でない版で例外', () => {
        expect(currentAndPrevious(depText([V(1), V(2), V(3)]))).toMatchObject({ current: V(3), previous: V(2) });
        const split = depText([V(1)]) + `\nCreated:     x\nMessage:     -\nVersion(s):  (50%) ${V(2)}\n             (50%) ${V(3)}\n`;
        expect(parseDeployments(split)).toHaveLength(2);
        expect(() => currentAndPrevious(split)).toThrow(/100%/);
    });
    it('Message は100字で切る', () => {
        expect([...buildMessage('1', HEAD, 'あ'.repeat(200))]).toHaveLength(100);
    });
});

describe('版の名前 (イシュー#881・本物の git の repo と bare の origin で runDeploy を通す)', () => {
    let tmp; let work; let origin;
    const g = (cwd, ...args) => {
        const r = spawnSync('git', ['-c', 'commit.gpgSign=false', '-c', 'tag.gpgSign=false', ...args], { cwd, encoding: 'utf8', env: GIT_ENV });
        if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
        return r.stdout.trim();
    };
    const commit = (msg) => {
        writeFileSync(join(work, 'f.txt'), msg);
        g(work, 'add', 'f.txt');
        g(work, 'commit', '-q', '-m', msg);
        return g(work, 'rev-parse', 'HEAD');
    };
    let h7;
    beforeEach(() => {
        tmp = mkdtempSync(join(tmpdir(), 'hub881-'));
        origin = join(tmp, 'origin.git');
        work = join(tmp, 'work');
        g(tmp, 'init', '-q', '--bare', '-b', 'main', origin);
        g(tmp, 'init', '-q', '-b', 'main', work);
        g(work, 'remote', 'add', 'origin', origin);
        h7 = commit('はじめ').slice(0, 7);
        g(work, 'push', '-q', 'origin', 'main');
    });
    afterEach(() => { rmSync(tmp, { recursive: true, force: true }); });
    const deploy = async (issue, note) => {
        const { io, calls, logs } = makeIo({ gitRepo: work });
        const code = await runDeploy(['--target', 'hub', '--issue', issue, '--d1-applied', LAST, '--execute', ...(note ? ['--note', note] : [])], io);
        const a = calls.deploy[0]?.args || [];
        const rec = JSON.parse(readFileSync(join(out, readdirSync(out).find((f) => f.endsWith('.json'))), 'utf8'));
        return { code, message: a[a.indexOf('--message') + 1], tag: a[a.indexOf('--tag') + 1], log: logs.join('\n'), rec, git: calls.git };
    };

    it('(a) 注釈つきの v1.1.0 が origin に在る (別の写しで打って push)・release＝頭に版の名前。tag は deploy の fetch で手元に来る', async () => {
        const other = join(tmp, 'other');
        g(tmp, 'clone', '-q', origin, other);
        g(other, 'tag', '-a', 'v1.1.0', '-m', 'v1.1.0');
        g(other, 'push', '-q', 'origin', 'v1.1.0');
        expect(g(work, 'tag', '-l')).toBe('');
        const r = await deploy('release', 'actions run 12');
        expect(r.code).toBe(0);
        expect(r.message).toBe(`v1.1.0 release ${h7} actions run 12`);
        expect(r.tag).toBe(h7); // Cloudflare の --tag は HEAD の7桁のまま
        expect(r.rec.version).toBe('v1.1.0');
        expect(r.rec.message).toBe(r.message);
        expect(r.log).toContain('版の名前: v1.1.0 (HEAD の tag・origin と同じ commit)');
        expect(g(work, 'tag', '-l')).toBe('v1.1.0');
    });
    it('(b) 軽い tag の v1.0.0＋イシュー番号＝`v1.0.0 #890 <7桁> …`。describe は --tags が無いと当たらない', async () => {
        g(work, 'tag', 'v1.0.0');
        g(work, 'push', '-q', 'origin', 'v1.0.0');
        const r = await deploy('890', '一言');
        expect(r.message).toBe(`v1.0.0 #890 ${h7} 一言`);
        expect(r.rec.version).toBe('v1.0.0');
        const describe = r.git.find((a) => a[0] === 'describe');
        expect(describe).toContain('--tags');
        const noTags = spawnSync('git', describe.filter((a) => a !== '--tags'), { cwd: work, encoding: 'utf8', env: GIT_ENV });
        expect(noTags.status).not.toBe(0);
    });
    it('(c) tag の無い commit＝今の形', async () => {
        const r = await deploy('890', '一言');
        expect(r.code).toBe(0);
        expect(r.message).toBe(`#890 ${h7} 一言`);
        expect(r.rec.version).toBeNull();
        expect(r.log).toContain('版の名前: 無し (tag の無い commit)＝Message は今の形');
    });
    it('(d) 手元だけの tag (push していない v1.2.0)＝今の形・log に「手元だけ」', async () => {
        g(work, 'tag', 'v1.2.0');
        const r = await deploy('890');
        expect(r.code).toBe(0);
        expect(r.message).toBe(`#890 ${h7}`);
        expect(r.rec.version).toBeNull();
        expect(r.log).toContain('tag v1.2.0 は手元だけ');
    });
    it('(e) 形の違う tag (v1.2.0-rc1・origin に在る)＝今の形', async () => {
        g(work, 'tag', 'v1.2.0-rc1');
        g(work, 'push', '-q', 'origin', 'v1.2.0-rc1');
        const r = await deploy('release');
        expect(r.message).toBe(`release ${h7}`);
        expect(r.rec.version).toBeNull();
        expect(r.log).toContain('v1.2.0-rc1 は版の名前の形');
    });
    it('origin の同じ名前の tag が別の commit を指す＝今の形', async () => {
        g(work, 'tag', 'v1.3.0');
        g(work, 'push', '-q', 'origin', 'v1.3.0');
        const h = commit('つぎ').slice(0, 7);
        g(work, 'push', '-q', 'origin', 'main');
        g(work, 'tag', '-f', 'v1.3.0');
        const r = await deploy('890');
        expect(r.message).toBe(`#890 ${h}`);
        expect(r.log).toContain(`origin の tag v1.3.0 は別の commit (${h7})`);
    });
    it('版つきでも頭から100字で切る (版の名前と7桁は残る)', async () => {
        g(work, 'tag', '-a', 'v1.1.0', '-m', 'v1.1.0');
        g(work, 'push', '-q', 'origin', 'v1.1.0');
        const r = await deploy('release', 'あ'.repeat(200));
        expect([...r.message]).toHaveLength(100);
        expect(r.message.startsWith(`v1.1.0 release ${h7} あ`)).toBe(true);
    });
    const RELEASE_LIB = join(REPO, 'scripts/release/lib.mjs');
    it.skipIf(!existsSync(RELEASE_LIB))('VERSION_RE は scripts/release/lib.mjs (#875) と同じ字', async () => {
        const m = await import(/* @vite-ignore */ pathToFileURL(RELEASE_LIB).href);
        expect(VERSION_RE.source).toBe(m.VERSION_RE.source);
        expect(VERSION_RE.flags).toBe(m.VERSION_RE.flags);
    });
});

describe('戻しの台本 rollback.mjs (戻し先は直前の版に固定)', () => {
    it('直前の版 (末尾から2番目) へ戻し、戻した後の版と確かめを見る', async () => {
        const { io, s } = makeIo();
        const runs = [];
        const orig = io.run;
        io.run = (cmd, args, opts) => {
            const w = args.slice(1);
            if (w[0] === 'rollback') {
                runs.push(w);
                const toml = w[w.indexOf('-c') + 1];
                s.versions[toml] = [...s.versions[toml], w[1]];
                return { status: 0, stdout: '' };
            }
            return orig(cmd, args, opts);
        };
        expect(await runRollback(['--target', 'hub', '--reason', '壊れた', '--execute'], io)).toBe(0);
        expect(runs).toHaveLength(1);
        expect(runs[0].slice(0, 2)).toEqual(['rollback', V(1)]);
        expect(runs[0]).toContain('-y');
        expect(runs[0][runs[0].indexOf('-m') + 1]).toBe('壊れた');
    });
    it('版 ID を渡す引数は受けない', async () => {
        const { io, calls } = makeIo();
        expect(await runRollback(['--target', 'hub', '--reason', 'x', '--version', V(1), '--execute'], io)).toBe(2);
        expect(calls.deploy).toHaveLength(0);
    });
    it('100% でない版が在れば戻さない', async () => {
        const { io } = makeIo();
        let called = 0;
        const orig = io.run;
        io.run = (cmd, args, opts) => {
            const w = args.slice(1);
            if (w[0] === 'deployments') return { status: 0, stdout: depText([V(1)]) + `\nCreated:     x\nMessage:     -\nVersion(s):  (50%) ${V(2)}\n             (50%) ${V(3)}\n` };
            if (w[0] === 'rollback') called++;
            return orig(cmd, args, opts);
        };
        expect(await runRollback(['--target', 'hub', '--reason', 'x', '--execute'], io)).toBe(2);
        expect(called).toBe(0);
    });
    it('--execute が無ければ rollback を呼ばない・all は受けない・理由が要る', async () => {
        for (const [argv, code] of [[['--target', 'cdn', '--reason', 'x'], 0], [['--target', 'all', '--reason', 'x', '--execute'], 2], [['--target', 'hub', '--execute'], 2]]) {
            const { io } = makeIo();
            let called = 0;
            const orig = io.run;
            io.run = (cmd, args, opts) => { if (args[1] === 'rollback') called++; return orig(cmd, args, opts); };
            expect(await runRollback(argv, io)).toBe(code);
            expect(called).toBe(0);
        }
    });
});

// workflow を行で読む (yaml の部品に頼らない)。
const wf = (name) => readFileSync(join(REPO, '.github/workflows', name), 'utf8');
const topKeysUnder = (text, key, indent) => {
    const lines = text.split('\n');
    const i = lines.findIndex((l) => l === `${' '.repeat(indent - 2)}${key}:` || l.startsWith(`${' '.repeat(indent - 2)}${key}:`));
    const keys = [];
    for (const l of lines.slice(i + 1)) {
        if (l.trim() === '' || l.trim().startsWith('#')) continue;
        const ind = l.length - l.trimStart().length;
        if (ind < indent) break;
        if (ind === indent) keys.push(l.trim().replace(/:.*$/, ''));
    }
    return keys;
};
const steps = (text) => text.split(/\n(?=\s{6}- )/).slice(1);

describe('workflow (未有効)', () => {
    for (const name of ['hub-deploy.yml', 'hub-rollback.yml']) {
        it(`${name}: 引き金は workflow_dispatch だけ・environment は hub-production・secret は自前の run の step だけ`, () => {
            const t = wf(name);
            expect(topKeysUnder(t, 'on', 2)).toEqual(['workflow_dispatch']);
            expect(t).not.toMatch(/^\s*(push|pull_request|pull_request_target|schedule|workflow_run):/m);
            const envs = [...t.matchAll(/^\s*environment:\s*(\S+)/gm)].map((m) => m[1]);
            expect(envs.length).toBeGreaterThan(0);
            expect(new Set(envs)).toEqual(new Set(['hub-production']));
            const withSecret = steps(t).filter((s) => s.includes('secrets.'));
            expect(withSecret.length).toBeGreaterThan(0);
            for (const s of withSecret) {
                expect(s).toMatch(/\n\s+run:/);
                expect(s).not.toMatch(/uses:/);
            }
            const code = t.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
            expect(code).not.toMatch(/wrangler-action/);
            expect(t).not.toMatch(/[0-9a-f]{32}/);
            // gate は environment を名指ししない・後ろの job は gate の結果で止まる
            const gate = t.slice(t.indexOf('\n  gate:'), t.search(/\n {2}(deploy|rollback):/));
            expect(gate).not.toMatch(/environment:/);
            expect(gate).toMatch(/vars\.HUB_DEPLOY/);
            expect(t).toMatch(/if: needs\.gate\.outputs\.enabled == 'true'/);
        });
    }
    it('hub-deploy.yml: deploy の job の checkout は fetch-depth: 0 (全 tag を取る＝Message に版の名前が載る・イシュー#881)', () => {
        const t = wf('hub-deploy.yml');
        const job = t.slice(t.search(/\n {2}deploy:/));
        const checkout = steps(job).find((s) => /uses: actions\/checkout@/.test(s));
        expect(checkout).toBeTruthy();
        expect(checkout).toMatch(/\n\s+fetch-depth: 0\s*(\n|$)/);
    });
    it('hub-rollback.yml: 入力は choice の target 1つだけ (hub・cdn)・値は env 経由', () => {
        const t = wf('hub-rollback.yml');
        expect(topKeysUnder(t, 'inputs', 6)).toEqual(['target']);
        expect(t).toMatch(/type: choice/);
        expect(topKeysUnder(t, 'options', 10)).toEqual(['- hub', '- cdn']);
        const runs = [...t.matchAll(/run: (.*)/g)].map((m) => m[1]);
        for (const r of runs) expect(r).not.toMatch(/\$\{\{/);
    });
});
