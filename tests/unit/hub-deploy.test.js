// @vitest-environment node
// ハブを本番へ出す台本 scripts/hub/deploy.mjs の検査と流れ (イシュー#864)。
// git・wrangler・diff・tar の起動 (io.run) と Cloudflare API・確かめ (io.fetch) を差し替えて、本体 runDeploy を通す。
// 本番を叩かない・外へ接続しない。cf-worker の toml と migrations は本物を読む。
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runDeploy } from '../../scripts/hub/deploy.mjs';
import { TARGETS, REPO, lastMigration, parseDeployments, currentAndPrevious, buildMessage } from '../../scripts/hub/lib.mjs';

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
        if (cmd === 'git') {
            if (args[0] === 'fetch') return { status: s.fetchFails ? 128 : 0, stdout: '' };
            if (args[0] === 'rev-parse') return { status: 0, stdout: (args[1] === 'HEAD' ? s.head : s.main) + '\n' };
            if (args[0] === 'status') return { status: 0, stdout: args.includes('--ignored') ? s.ignored : s.dirty };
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
