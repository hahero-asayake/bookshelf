// @vitest-environment node
// 本番 (GitHub Pages) に出す物の一覧 scripts/pages/site-files.json の漏れと混入を落とす (イシュー#843)。
// 組み立て台本 scripts/pages/build-site.mjs を CLI のまま流して写し先を作り、アプリ・手引き・legal が相対で読む物が
// 写し先に在ること、記録・作業用の物が無いことを確かめる。アプリが読むファイルを新しい置き場に足したら
// site-files.json の include にも足す (足さないとここで落ちる＝本番で 404 になる所)。
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const SCRIPT = join(ROOT, 'scripts/pages/build-site.mjs');
const cfg = JSON.parse(readFileSync(join(ROOT, 'scripts/pages/site-files.json'), 'utf-8'));
let OUT;
let tmp;

// 相対の参照だけを拾う (外の URL・#・data:・mailto: は除く)。? と # の後ろは落とす。base はそのファイルの置き場。
function relRefs(html, base = '') {
    const refs = [];
    for (const m of html.matchAll(/\b(?:src|href)\s*=\s*["']([^"']+)["']/g)) {
        const raw = m[1].trim();
        if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(raw) || raw.includes('${')) continue;
        const path = raw.split(/[?#]/)[0];
        if (!path) continue;
        const joined = posix.normalize(posix.join(base, path));
        refs.push(joined.endsWith('/') ? joined + 'index.html' : joined);
    }
    return [...new Set(refs)];
}

const inOut = (p) => existsSync(join(OUT, p));

beforeAll(() => {
    tmp = mkdtempSync(join(tmpdir(), 'pages-843-'));
    OUT = join(tmp, 'src');
    execFileSync(process.execPath, [SCRIPT, '--out', OUT], { cwd: ROOT, stdio: 'pipe' });
});
afterAll(() => { if (tmp) rmSync(tmp, { recursive: true, force: true }); });

describe('本番に出す物の一覧 (site-files.json)', () => {
    it('mode は list (all は戻し口＝木を丸ごと出す。戻した時はこのテストも一緒に直す)', () => {
        expect(cfg.mode).toBe('list');
    });

    it('index.html が相対で読む物 (script・stylesheet・preload・bookshelf-precache 等＝sw.js の先読みも含む) が全部写る', () => {
        const refs = relRefs(readFileSync(join(ROOT, 'index.html'), 'utf-8'));
        expect(refs.length).toBeGreaterThan(50);
        expect(refs).toContain('data/config.json');
        expect(refs.filter((p) => !inOut(p))).toEqual([]);
    });

    it('manifest.webmanifest の icons が写る', () => {
        const icons = JSON.parse(readFileSync(join(ROOT, 'manifest.webmanifest'), 'utf-8')).icons.map((i) => i.src.split('?')[0]);
        expect(icons.length).toBeGreaterThan(0);
        expect(icons.filter((p) => !inOut(p))).toEqual([]);
    });

    it('js が相対で fetch する物 (data/config.json・plugins-sample/<id>/ の manifest と files) が写る', () => {
        expect(readFileSync(join(ROOT, 'js/bookshelf.js'), 'utf-8')).toMatch(/fetch\(\s*['"`]data\/config\.json/);
        expect(readFileSync(join(ROOT, 'js/plugin-loader.js'), 'utf-8')).toContain('fetch(`plugins-sample/${id}/${filename}`)');
        expect(inOut('data/config.json')).toBe(true);
        const ids = readdirSync(join(ROOT, 'plugins-sample'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
        expect(ids.length).toBeGreaterThan(0);
        const missing = [];
        for (const id of ids) {
            const manifest = JSON.parse(readFileSync(join(ROOT, 'plugins-sample', id, 'manifest.json'), 'utf-8'));
            for (const f of ['manifest.json', ...(manifest.files || [])]) if (!inOut(`plugins-sample/${id}/${f}`)) missing.push(`${id}/${f}`);
        }
        expect(missing).toEqual([]);
    });

    it('公開ページが指す legal/terms.html と icons/og-image.png が写る', () => {
        const gen = readFileSync(join(ROOT, 'js/publish-article-generator.js'), 'utf-8');
        expect(gen).toContain('legal/terms.html');
        expect(gen).toContain('icons/og-image.png');
        expect(inOut('legal/terms.html')).toBe(true);
        expect(inOut('icons/og-image.png')).toBe(true);
    });

    it('legal の頁が読む物 (_legal.css・../index.html) が写り、写し先に _config.yml で _legal.css を Jekyll に残させる', () => {
        const pages = readdirSync(join(ROOT, 'legal')).filter((f) => f.endsWith('.html'));
        expect(pages.length).toBe(4);
        const missing = [];
        for (const f of pages) for (const p of relRefs(readFileSync(join(ROOT, 'legal', f), 'utf-8'), 'legal')) if (!inOut(p)) missing.push(`${f} → ${p}`);
        expect(missing).toEqual([]);
        expect(inOut('legal/_legal.css')).toBe(true);
        expect(readFileSync(join(OUT, '_config.yml'), 'utf-8')).toMatch(/include:\s*\n\s*-\s*"_legal\.css"/);
    });

    it('手引き (docs/plugin-dev.md・docs/ios-shortcut-import.md) は写り、docs の他は写らない', () => {
        expect(inOut('docs/plugin-dev.md')).toBe(true);
        expect(inOut('docs/ios-shortcut-import.md')).toBe(true);
        expect(readdirSync(join(OUT, 'docs')).sort()).toEqual(['ios-shortcut-import.md', 'plugin-dev.md']);
    });

    it('記録・作業用の物 (CLAUDE.md・README・package・scripts・tests・cf-worker・mockups・docs/verify 等) は写らない', () => {
        const leaked = ['CLAUDE.md', 'README.md', 'package.json', 'package-lock.json', 'scripts', 'tests', 'cf-worker', 'mockups', 'archive', '_trash', 'docs/verify', 'docs/ops', '.github', '.githooks', 'node_modules'].filter(inOut);
        expect(leaked).toEqual([]);
        for (const p of cfg.mustNotExist) expect(inOut(p), p).toBe(false);
    });
});
