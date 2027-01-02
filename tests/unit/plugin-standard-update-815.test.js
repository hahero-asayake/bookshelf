// イシュー#815: 標準機能の更新の判定 (getStandardUpdateStatus) と受け入れ (acceptStandardUpdate)。
// loader は実物・保存先 (app.storage) だけ模擬 (メモリ上のファイル)。配布 (plugins-sample) は fetch を差し替えて
// リポジトリの本物のファイルを返す。判定→受け入れ→もう一度判定を通す (関数の直呼びで「通った」ことにしない)。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

await import('../../js/plugin-loader.js');
const BookshelfPluginLoader = window.BookshelfPluginLoader;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dist = (id, f) => readFileSync(path.join(ROOT, 'plugins-sample', id, f), 'utf8');
const sha = (t) => 'sha256:' + createHash('sha256').update(t, 'utf8').digest('hex');
const seedOf = (m, i) => JSON.stringify({ version: '0.2.0', files: { 'manifest.json': sha(m), 'index.js': sha(i) } }, null, 2);

const STD = BookshelfPluginLoader.STANDARD_PLUGIN_IDS;

function makeStore(files, { throwOn = new Set() } = {}) {
    const m = new Map(Object.entries(files));
    const batches = [];
    return {
        files: m,
        batches,
        async listDirs(dir) {
            const pre = dir + '/';
            return [...new Set([...m.keys()].filter(k => k.startsWith(pre)).map(k => k.slice(pre.length).split('/')[0]))];
        },
        async readText(p) {
            if (throwOn.has(p)) throw new Error(`read failed: ${p}`);
            return m.has(p) ? m.get(p) : null;
        },
        async readJSON(p) {
            const t = await this.readText(p);
            return t == null ? null : JSON.parse(t);
        },
        async syncBatch(entries) {
            batches.push(entries);
            for (const e of entries) {
                if (e.op === 'delete') m.delete(e.path);
                else m.set(e.path, e.kind === 'text' ? String(e.data) : JSON.stringify(e.data, null, 2));
            }
        }
    };
}

function makeLoader(store, disabledPlugins = []) {
    return new BookshelfPluginLoader({
        _isSyncReady: () => true,
        storage: store,
        userData: { settings: { disabledPlugins } }
    });
}

// 保存先の見本: 標準機能 + 標準でない2個 (reading-goal・昔のサンプル)
function baseFiles() {
    const f = {};
    const put = (id, manifest, index, seed) => {
        f[`plugins/${id}/manifest.json`] = manifest;
        f[`plugins/${id}/index.js`] = index;
        if (seed != null) f[`plugins/${id}/.seed`] = seed;
    };
    // 同じ (.seed も配布と同じ)
    put('author-grouping', dist('author-grouping', 'manifest.json'), dist('author-grouping', 'index.js'),
        seedOf(dist('author-grouping', 'manifest.json'), dist('author-grouping', 'index.js')));
    // 更新あり・未編集 (古い版を種で入れたまま)
    const oldDark = '// old dark-theme\nexport function activate() {}\n';
    put('dark-theme', dist('dark-theme', 'manifest.json'), oldDark, seedOf(dist('dark-theme', 'manifest.json'), oldDark));
    f['plugins/dark-theme/data/state.json'] = '{"mine":1}';
    // 更新あり・編集済み (種の後に本人が書き換えた)
    const seededHl = '// seeded highlights\n';
    put('highlights-builtin', dist('highlights-builtin', 'manifest.json'), seededHl + '// my edit\n',
        seedOf(dist('highlights-builtin', 'manifest.json'), seededHl));
    // .seed 無し (仕組みより前の保存先＝ハヘロの形)・中身は古い
    put('series-grouping', '{"id":"series-grouping","version":"0.2.0"}\n', '// 6/07 series\n', null);
    // 無効の標準・.seed 無し・中身は配布と同じ
    put('memo-templates', dist('memo-templates', 'manifest.json'), dist('memo-templates', 'index.js'), null);
    // 標準のうち上で置いていない物 (#830 の widget-pack 等) は「同じ」で置く＝標準を足しても下の判定は変わらない
    for (const id of STD) {
        if (f[`plugins/${id}/manifest.json`] != null) continue;
        put(id, dist(id, 'manifest.json'), dist(id, 'index.js'), seedOf(dist(id, 'manifest.json'), dist(id, 'index.js')));
    }
    // 標準でない物
    put('reading-goal', '{"id":"reading-goal","version":"0.1.0"}', '// rg\n', null);
    put('csv-export', '{"id":"csv-export","version":"0.1.0"}', '// csv\n', null);
    return f;
}

beforeEach(() => {
    vi.stubGlobal('fetch', async (url) => {
        const m = /^plugins-sample\/([^/]+)\/(manifest\.json|index\.js)$/.exec(String(url));
        if (!m) return { ok: false, status: 404, text: async () => '' };
        try { return { ok: true, status: 200, text: async () => dist(m[1], m[2]) }; }
        catch { return { ok: false, status: 404, text: async () => '' }; }
    });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const byId = (rows) => Object.fromEntries(rows.map(r => [r.id, r]));

describe('getStandardUpdateStatus (判定)', () => {
    it('同じ／更新あり・未編集／更新あり・編集済み／.seed 無し／無効の標準も対象／標準でない id は出ない', async () => {
        const store = makeStore(baseFiles());
        const ld = makeLoader(store, ['memo-templates']);
        const rows = await ld.getStandardUpdateStatus();
        const r = byId(rows);
        expect(Object.keys(r).sort()).toEqual([...STD].sort());
        expect(r['author-grouping']).toMatchObject({ id: 'author-grouping', hasUpdate: false, edited: false });
        expect(r['dark-theme']).toMatchObject({ id: 'dark-theme', hasUpdate: true, edited: false });
        expect(r['highlights-builtin']).toMatchObject({ id: 'highlights-builtin', hasUpdate: true, edited: true });
        expect(r['series-grouping']).toMatchObject({ id: 'series-grouping', hasUpdate: true, edited: 'unknown' });
        expect(r['memo-templates']).toMatchObject({ id: 'memo-templates', hasUpdate: false, edited: 'unknown' });
        expect(r['reading-goal']).toBeUndefined();
        expect(r['csv-export']).toBeUndefined();
        expect(ld.getStandardUpdateCount()).toBe(3);
        expect(store.batches).toHaveLength(0); // 判定は書かない
    });

    it('version の数字が同じでも中身が違えば更新あり (version では判定しない)', async () => {
        const f = baseFiles();
        const m = JSON.parse(dist('author-grouping', 'manifest.json'));
        f['plugins/author-grouping/manifest.json'] = JSON.stringify({ ...m, icon: 'old' }, null, 2);
        const rows = byId(await makeLoader(makeStore(f)).getStandardUpdateStatus());
        expect(rows['author-grouping'].hasUpdate).toBe(true);
    });

    // イシュー#1165: 画面は配布の説明を出すので、説明の字と版の番号だけの違いは「更新あり」にしない
    const DARK = 'plugins/dark-theme/manifest.json';
    const oldText = (m) => ({ ...m, version: '0.0.1', description: '前の説明', about: undefined, whenOff: '前の文' });
    for (const [name, manifest, index, want] of [
        ['説明と版だけ違う', oldText, (i) => i, false],
        ['欄の順と空白だけ違う', (m) => Object.fromEntries(Object.entries(m).reverse()), (i) => i, false],
        ['index.js だけ違う', (m) => m, (i) => i + '\n// old', true],
        ['ほかの欄だけ違う', (m) => ({ ...m, files: ['index.js', 'x.js'] }), (i) => i, true],
        ['ほかの欄が1つ多い', (m) => ({ ...m, homepage: 'x' }), (i) => i, true],
        ['説明と index.js が違う', oldText, (i) => i + '\n// old', true],
        ['説明とほかの欄が違う', (m) => ({ ...oldText(m), name: '別の名前' }), (i) => i, true],
        ['壊れた manifest', () => null, (i) => i, true],
    ]) {
        it(`${name} → hasUpdate=${want}`, async () => {
            const f = baseFiles();
            const next = manifest(JSON.parse(dist('dark-theme', 'manifest.json')));
            const ld = makeLoader(makeStore(f));
            await ld.listInstalledPlugins(); // 一覧は読めた後に、判定が読む本文だけを替える
            ld.app.storage.files.set(DARK, next ? JSON.stringify(next) : '{broken');
            ld.app.storage.files.set('plugins/dark-theme/index.js', index(dist('dark-theme', 'index.js')));
            expect(byId(await ld.getStandardUpdateStatus())['dark-theme'].hasUpdate).toBe(want);
            expect(ld.getStandardUpdateCount()).toBe(want ? 3 : 2); // ほかに highlights-builtin と series-grouping が更新あり
        });
    }

    it('getDistManifest: 公式は配布の manifest・公式でない物と読めない時は null で、次に読めれば出る', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const ld = makeLoader(makeStore(baseFiles()));
        const good = globalThis.fetch;
        vi.stubGlobal('fetch', async () => { throw new Error('offline'); });
        expect(await ld.getDistManifest('dark-theme')).toBeNull();
        vi.stubGlobal('fetch', good);
        expect(await ld.getDistManifest('dark-theme')).toEqual(JSON.parse(dist('dark-theme', 'manifest.json')));
        expect(await ld.getDistManifest('reading-goal')).toBeNull();
    });

    it('読めない (保存先の読み失敗)・配布の取得の失敗の id は結果に出さず console.warn', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const store = makeStore(baseFiles(), { throwOn: new Set(['plugins/dark-theme/index.js']) });
        const ld = makeLoader(store);
        const realFetch = globalThis.fetch;
        vi.stubGlobal('fetch', async (url) => String(url).startsWith('plugins-sample/series-grouping/')
            ? { ok: false, status: 500, text: async () => '' } : realFetch(url));
        const r = byId(await ld.getStandardUpdateStatus());
        expect(r['dark-theme']).toBeUndefined();
        expect(r['series-grouping']).toBeUndefined();
        expect(r['author-grouping']).toBeDefined();
        expect(warn.mock.calls.some(c => String(c[0]).includes('"dark-theme"'))).toBe(true);
        expect(warn.mock.calls.some(c => String(c[0]).includes('"series-grouping"'))).toBe(true);
    });

    it('未接続なら空', async () => {
        const ld = new BookshelfPluginLoader({ _isSyncReady: () => false, storage: makeStore(baseFiles()), userData: {} });
        expect(await ld.getStandardUpdateStatus()).toEqual([]);
    });
});

describe('acceptStandardUpdate (受け入れ) → もう一度判定', () => {
    it('受け入れ後は hasUpdate=false・.seed が配布のハッシュ・data/ と他の id のファイルは1バイトも変わらない', async () => {
        const store = makeStore(baseFiles());
        const ld = makeLoader(store);
        const before = new Map(store.files);
        const r1 = byId(await ld.getStandardUpdateStatus());
        expect(r1['series-grouping'].hasUpdate).toBe(true);

        await ld.acceptStandardUpdate('series-grouping');

        // 書いたのは1まとまりで、その id の3ファイルだけ
        expect(store.batches).toHaveLength(1);
        expect(store.batches[0].map(e => e.path).sort()).toEqual([
            'plugins/series-grouping/.seed', 'plugins/series-grouping/index.js', 'plugins/series-grouping/manifest.json'
        ]);
        const dm = dist('series-grouping', 'manifest.json');
        const di = dist('series-grouping', 'index.js');
        expect(store.files.get('plugins/series-grouping/manifest.json')).toBe(dm);
        expect(store.files.get('plugins/series-grouping/index.js')).toBe(di);
        expect(JSON.parse(store.files.get('plugins/series-grouping/.seed')).files)
            .toEqual({ 'manifest.json': sha(dm), 'index.js': sha(di) });
        for (const [p, v] of before) {
            if (p.startsWith('plugins/series-grouping/')) continue;
            expect(store.files.get(p)).toBe(v);
        }
        expect(store.files.get('plugins/dark-theme/data/state.json')).toBe('{"mine":1}');

        // 控えも更新されている
        expect(ld.getStandardUpdateCount()).toBe(2);
        // もう一度判定 (保存先から読み直す)
        const r2 = byId(await ld.getStandardUpdateStatus());
        expect(r2['series-grouping']).toMatchObject({ id: 'series-grouping', hasUpdate: false, edited: false });
        expect(r2['dark-theme'].hasUpdate).toBe(true);
        expect(r2['highlights-builtin'].hasUpdate).toBe(true);
    });

    it('受け入れで data/ は残り、編集済みの物も置き換わる (確かめは呼び出し側の役目)', async () => {
        const store = makeStore(baseFiles());
        const ld = makeLoader(store);
        await ld.acceptStandardUpdate('highlights-builtin');
        await ld.acceptStandardUpdate('dark-theme');
        expect(store.files.get('plugins/dark-theme/data/state.json')).toBe('{"mine":1}');
        const r = byId(await ld.getStandardUpdateStatus());
        expect(r['highlights-builtin']).toMatchObject({ id: 'highlights-builtin', hasUpdate: false, edited: false });
        expect(r['dark-theme']).toMatchObject({ id: 'dark-theme', hasUpdate: false, edited: false });
    });

    it('動いている版は有効・無効の切り替えと同じ道 (unloadPlugin → _loadPlugin) で差し替える・無効の物は書くだけ', async () => {
        const store = makeStore(baseFiles());
        const ld = makeLoader(store, ['memo-templates']);
        const deactivate = vi.fn();
        ld.loaded.set('dark-theme', { manifest: { id: 'dark-theme' }, deactivate, module: {} });
        const loadSpy = vi.spyOn(ld, '_loadPlugin').mockResolvedValue();
        vi.spyOn(console, 'log').mockImplementation(() => {});

        await ld.acceptStandardUpdate('dark-theme');
        expect(deactivate).toHaveBeenCalledTimes(1);
        expect(loadSpy).toHaveBeenCalledTimes(1);
        expect(loadSpy.mock.calls[0][0].id).toBe('dark-theme');

        await ld.acceptStandardUpdate('memo-templates');
        expect(loadSpy).toHaveBeenCalledTimes(1); // 無効の物は読み込まない
        expect(ld.app.userData.settings.disabledPlugins).toEqual(['memo-templates']);
    });

    it('標準でない id・書き込みの失敗は例外で返す', async () => {
        const store = makeStore(baseFiles());
        const ld = makeLoader(store);
        await expect(ld.acceptStandardUpdate('reading-goal')).rejects.toThrow(/公式のプラグインではありません/);
        await expect(ld.acceptStandardUpdate('csv-export')).rejects.toThrow();
        store.syncBatch = async () => { throw new Error('write failed'); };
        await expect(ld.acceptStandardUpdate('dark-theme')).rejects.toThrow('write failed');
        expect(store.files.get('plugins/dark-theme/index.js')).toContain('old dark-theme');
    });
});

describe('起動の種 (ensureStandardPlugins) の .seed は _buildSeedText と同じ形', () => {
    it('欠けている標準を書いた .seed で判定すると同じ・未編集', async () => {
        const store = makeStore({});
        store.syncGroups = async (groups) => {
            for (const g of groups) await store.syncBatch(g.entries);
            return { ok: groups.map(g => g.key), failed: [] };
        };
        const ld = makeLoader(store);
        await ld.ensureStandardPlugins();
        const seed = JSON.parse(store.files.get('plugins/dark-theme/.seed'));
        expect(seed.version).toBe(JSON.parse(dist('dark-theme', 'manifest.json')).version);
        const r = byId(await ld.getStandardUpdateStatus());
        for (const id of STD) expect(r[id]).toMatchObject({ id, hasUpdate: false, edited: false });
    });
});
