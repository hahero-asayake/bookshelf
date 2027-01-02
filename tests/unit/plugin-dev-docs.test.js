// プラグイン開発者向けガイド (docs/plugin-dev.md) を実装と突き合わせる。
// API を足した・名前を変えた・イベントを足した・manifest の項目を足した時に、ガイドを直し忘れるとここが赤になる。
// API の一覧はコメントや正規表現から作らず、BookshelfPluginAPI を実際に作って forPlugin が返すキーを見る。
// 見本が動くかは E2E (tests/e2e/plugin-dev-examples.spec.js)。
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync, existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { codeBlocks, docExamplePlugins, REPO_ROOT } from '../e2e/helpers/plugin-dev-doc.js';

await import('../../js/plugin-api.js');
const BookshelfPluginAPI = window.BookshelfPluginAPI;

const DOC_PATH = 'docs/plugin-dev.md';
const read = (rel) => readFileSync(join(REPO_ROOT, rel), 'utf8');
const DOC = read(DOC_PATH);

/** 見出し (## の行) で始まる節を、次の同じ深さの見出しの手前まで返す */
function section(md, headingRe) {
    const lines = md.split('\n');
    const start = lines.findIndex((l) => headingRe.test(l));
    if (start < 0) return '';
    const depth = lines[start].match(/^#+/)[0].length;
    const end = lines.findIndex((l, i) => i > start && new RegExp(`^#{1,${depth}}\\s`).test(l));
    return lines.slice(start, end < 0 ? undefined : end).join('\n');
}
const tableRows = (md) => md.split('\n').filter((l) => l.startsWith('|') && !/^\|\s*-/.test(l));
/** 表の1列目の `名前` (先頭の識別子だけ) を集める */
const firstColNames = (md) => tableRows(md).map((l) => l.split('|')[1].trim().match(/^`([A-Za-z_:.-]+)/)?.[1]).filter(Boolean);

function forPluginKeys() {
    const app = { books: [], userData: { settings: {}, notes: {} } };
    return Object.keys(new BookshelfPluginAPI(app).forPlugin('x')).sort();
}

function jsFiles(dir) {
    return readdirSync(dir).flatMap((n) => {
        const p = join(dir, n);
        return statSync(p).isDirectory() ? jsFiles(p) : n.endsWith('.js') ? [p] : [];
    });
}

/** 検査の本体 (md を引数で受ける＝古い版や1行消した版にも当てられる) */
const checks = {
    apiTableMissing(md, keys) {
        const names = new Set(firstColNames(section(md, /^## \d+\. API リファレンス/)));
        return keys.filter((k) => !names.has(k));
    },
    unknownApiNames(md, keys) {
        const used = [...md.matchAll(/\bapi\.([A-Za-z_]\w*)/g)].map((m) => m[1]);
        return [...new Set(used)].filter((n) => !keys.includes(n));
    },
    internalWords(text) {
        return [...text.matchAll(/#\d{3,}|ADR-\d+|ハヘロ|クロコ|kuroko|\/home\//g)].map((m) => m[0]);
    },
};

describe('プラグイン開発者向けガイドと実装の突き合わせ', () => {
    const keys = forPluginKeys();

    it('(a) forPlugin が返すキーは全部、API リファレンスの表に出る', () => {
        expect(keys.length).toBeGreaterThan(30);
        expect(checks.apiTableMissing(DOC, keys)).toEqual([]);
    });

    it('(b) ガイドに api.<名前> と書いた名前は全部 forPlugin に在る', () => {
        expect(checks.unknownApiNames(DOC, keys)).toEqual([]);
    });

    it('(c) js の _emit のイベントは全部イベント一覧に出て、表に在って出さない物は「今は出ない」と書いてある', () => {
        const emitted = new Set(jsFiles(join(REPO_ROOT, 'js')).flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/_emit\(\s*['"]([\w:-]+)['"]/g)].map((m) => m[1])));
        expect(emitted.size).toBeGreaterThan(10);
        const sec = section(DOC, /^## \d+\. イベント一覧/);
        const rows = tableRows(sec);
        const inTable = new Set(firstColNames(sec));
        expect([...emitted].filter((e) => !inTable.has(e))).toEqual([]);
        const notEmitted = [...inTable].filter((e) => e !== 'イベント' && !emitted.has(e));
        for (const e of notEmitted) expect(rows.find((r) => r.includes(`\`${e}\``)), e).toContain('今は出ない');
    });

    it('(d) 印の付いた見本は構文として読め (json は JSON.parse・js は import できて activate が在る)、印の無いコードは5行以下', async () => {
        const examples = docExamplePlugins(DOC);
        expect(examples.length).toBeGreaterThanOrEqual(5);
        const dir = mkdtempSync(join(tmpdir(), 'plugin-dev-doc-'));
        const files = [];
        for (const ex of examples) {
            const man = JSON.parse(ex.plugin['manifest.json']);
            expect(man.id, `${ex.id} の manifest の id`).toBe(ex.id);
            const file = join(dir, `${ex.id}.mjs`);
            writeFileSync(file, ex.plugin['index.js']);
            files.push(pathToFileURL(file).href);
        }
        // 別の node で素の ES Module として import する (vite の変換を通さない＝ブラウザと同じく読めるか)。activate が無い物の名前を返す
        const script = `const r=[];for(const u of ${JSON.stringify(files)}){const m=await import(u);if(typeof(m.activate||m.default)!=='function')r.push(u)}console.log(JSON.stringify(r))`;
        const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });
        expect(JSON.parse(out.trim())).toEqual([]);
        const unmarked = codeBlocks(DOC).filter((b) => !b.mark && /^(js|json)$/.test(b.lang));
        for (const b of unmarked) expect(b.code.split('\n').length, `L${b.line} の印の無いコード`).toBeLessThanOrEqual(5);
    });

    it('(e) ガイド・plugins-sample/README.md・README.md のプラグイン開発の節に内部の語が無い', () => {
        expect(checks.internalWords(DOC)).toEqual([]);
        expect(checks.internalWords(read('plugins-sample/README.md'))).toEqual([]);
        const readmeSec = section(read('README.md'), /^## プラグイン開発/);
        expect(readmeSec).toContain('docs/plugin-dev.md');
        expect(checks.internalWords(readmeSec)).toEqual([]);
    });

    it('(f) md の相対リンクの先が在り、plugins-sample/<id> と書いた id のフォルダが在る', () => {
        for (const rel of [DOC_PATH, 'plugins-sample/README.md']) {
            const md = read(rel);
            const links = [...md.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]).filter((u) => !/^(https?:|mailto:|#)/.test(u));
            expect(links.length, rel).toBeGreaterThan(0);
            for (const u of links) expect(existsSync(resolve(join(REPO_ROOT, dirname(rel)), u.split('#')[0])), `${rel} → ${u}`).toBe(true);
        }
        const ids = [...DOC.matchAll(/plugins-sample\/([a-z0-9-]+)/g)].map((m) => m[1]);
        expect(ids.length).toBeGreaterThan(0);
        for (const id of new Set(ids)) expect(existsSync(join(REPO_ROOT, 'plugins-sample', id, 'manifest.json')), id).toBe(true);
    });

    it('(g) manifest の表の項目は、plugin-loader.js・settings.js・bookshelf.js が読む manifest.<名前> と同じ集合', () => {
        const read2 = ['js/plugin-loader.js', 'js/screens/settings.js', 'js/bookshelf.js'].map(read).join('\n');
        const used = new Set([...read2.matchAll(/\bmanifest\??\.([a-z]\w*)/g)].map((m) => m[1]).filter((n) => n !== 'json'));
        const inTable = new Set(firstColNames(section(DOC, /^## \d+\. manifest\.json リファレンス/)));
        expect([...inTable].sort()).toEqual([...used].sort());
    });
});
