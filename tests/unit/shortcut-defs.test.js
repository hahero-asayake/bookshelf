// @vitest-environment node
// キーの割り当ての表 (js/ui/shortcuts.js の DEFS) と、js の中の実際のキーの判定を両方向に突き合わせる。
// キーを足して表に足さないと ① が落ちる。表の行の判定が消えると ② が落ちる。
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const SRC = readFileSync(join(ROOT, 'js/ui/shortcuts.js'), 'utf-8');

function load(platform = 'Linux x86_64') {
    const window = {};
    vm.runInNewContext(SRC, { window, navigator: { platform } });
    return window.Shortcuts;
}
const S = load();

function walk(dir) {
    const out = [];
    for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) { if (name !== 'vendor') out.push(...walk(p)); }
        else if (name.endsWith('.js')) out.push(p);
    }
    return out;
}
const rel = (p) => relative(ROOT, p).split(sep).join('/');
const FILES = walk(join(ROOT, 'js')).map((p) => ({ file: rel(p), text: readFileSync(p, 'utf-8') }));

// キーの名前に見える物だけ (localStorage の key 等の長い字は除く)
const KEYISH = /^(Arrow(Up|Down|Left|Right)|Enter|Escape|Tab|Home|End|PageUp|PageDown|Backspace|Delete|Spacebar|F\d{1,2}|.)$/;
const norm = (k) => (k === ' ' || k === 'Spacebar' ? 'Space' : k.length === 1 ? k.toUpperCase() : k);
const base = (combo) => norm(combo.split('+').pop());

// js の中のキーの判定 (e.key / ev.key / key-nav の k と比べている所) を (ファイル, キー) で集める
function keyChecks() {
    const found = new Set();
    for (const { file, text } of FILES) {
        if (file === 'js/ui/shortcuts.js') continue;
        const re = file === 'js/ui/key-nav.js'
            ? /\b(?:e\.key|ev\.key|k)\s*[!=]==\s*'((?:[^'\\]|\\.)*)'/g
            : /\b(?:e|ev|event)\.key\s*[!=]==\s*'((?:[^'\\]|\\.)*)'/g;
        for (const m of text.matchAll(re)) {
            const k = m[1].replace(/\\\\/g, '\\');
            if (!KEYISH.test(k)) continue;
            found.add(`${file}|${norm(k)}`);
        }
    }
    return [...found];
}

// 表に行を持たなくてよい判定 (理由つき)
const ALLOW = {
    // 'js/…|キー': '理由' (足す時は理由を書く)
    'js/screens/article-editor.js|Space': 'キーの割り当てではない。ブラウザがボタンを Space で押している間、記事の絵の描き直しを待たせる印 (イシュー#1214)',
};

describe('キーの割り当ての表 (js/ui/shortcuts.js)', () => {
    it('① js の中のキーの判定は、src にそのファイルを持つ表の行に必ず当たる', () => {
        const checks = keyChecks();
        // 集め方が壊れて0件で素通りしないよう、今ある判定が拾えている事も見る
        for (const fk of ['js/ui/key-nav.js|Home', 'js/ui/key-nav.js|Space', 'js/dashboard.js|ArrowUp', 'js/screens/article-editor.js|Enter', 'js/ui/reorder.js|Escape']) expect(checks).toContain(fk);
        const missing = checks.filter((fk) => {
            if (ALLOW[fk]) return false;
            const [file, key] = fk.split('|');
            return !S.DEFS.some((d) => d.src === file && d.keys.some((c) => base(c) === key));
        });
        expect(missing, '表 (js/ui/shortcuts.js の DEFS) に行が無いキーの判定').toEqual([]);
    });

    it('② 表の行の src に実際の判定が在る', () => {
        const bad = [];
        const all = FILES.map((f) => f.text).join('\n');
        for (const d of S.DEFS) {
            if (d.src === null) continue; // ブラウザの標準 (Tab)
            const f = FILES.find((x) => x.file === d.src);
            if (!f || !existsSync(join(ROOT, d.src))) { bad.push(`${d.id}: ${d.src} が無い`); continue; }
            if (d.src === 'js/ui/shortcuts.js') {
                if (!all.includes(`Shortcuts.on('${d.id}'`)) bad.push(`${d.id}: Shortcuts.on('${d.id}' が無い`);
                continue;
            }
            if (d.easymde) {
                if (!f.text.includes('Shortcuts.easymdeShortcuts()')) bad.push(`${d.id}: ${d.src} が easymdeShortcuts() を渡していない`);
                continue;
            }
            for (const c of d.keys) {
                const k = base(c);
                const lits = k === 'Space' ? ["' '", "'Spacebar'"] : [`'${c.split('+').pop()}'`];
                if (!lits.some((l) => f.text.includes(l))) bad.push(`${d.id}: ${d.src} に ${k} の判定が無い`);
            }
        }
        expect(bad).toEqual([]);
    });

    it('③ 同じ画面 (どの画面でもを含む) の同じ所で、同じキーに意味が2つ無い', () => {
        const screens = new Set(S.DEFS.flatMap((d) => d.screens).filter((s) => s !== 'global'));
        const dup = [];
        for (const s of screens) {
            const seen = new Map();
            for (const d of S.DEFS.filter((x) => x.screens.includes(s) || x.screens.includes('global'))) {
                for (const c of d.keys) {
                    const k = `${d.context || ''}|${c.toUpperCase()}`;
                    if (seen.has(k) && seen.get(k) !== d.id) dup.push(`${s}: ${c} が ${seen.get(k)} と ${d.id}`);
                    seen.set(k, d.id);
                }
            }
        }
        expect(dup).toEqual([]);
    });

    it('④ id が重ならず、label が空でなく、画面の名前が決まった物だけ', () => {
        const ids = S.DEFS.map((d) => d.id);
        expect(new Set(ids).size).toBe(ids.length);
        const okScreens = new Set(['global', 'home', 'book-list', 'book-detail', 'memo', 'article-editor', 'publish', 'settings', 'shelves', 'palette', 'confirm', 'add-book', 'icon-picker']);
        for (const d of S.DEFS) {
            expect(d.label && d.label.trim(), d.id).toBeTruthy();
            expect(d.keys.length, d.id).toBeGreaterThan(0);
            for (const s of d.screens) expect(okScreens.has(s), `${d.id}: ${s}`).toBe(true);
            expect(typeof d.inInput, d.id).toBe('boolean');
        }
        for (const s of Object.values(S.SURFACE_SCREENS)) expect(okScreens.has(s), s).toBe(true);
    });

    it('⑤ EasyMDE の既定の割り当ては、表から同じ値で渡すか、外す理由が決まっている', () => {
        const vendor = readFileSync(join(ROOT, 'js/vendor/easymde.min.js'), 'utf-8');
        const m = vendor.match(/\{toggleBold:"Cmd-B"[^}]*\}/);
        expect(m, 'EasyMDE の既定の割り当てが見つからない (版が変わった？)').toBeTruthy();
        const defaults = Object.fromEntries([...m[0].matchAll(/(\w+):"([^"]*)"/g)].map((x) => [x[1], x[2]]));
        const given = S.easymdeShortcuts();
        // 外す・渡さない物と理由
        const OFF = {
            drawLink: 'Mod+K はどの画面でも検索 (リンクはツールバーのボタン)',
            toggleHeading1: 'EasyMDE の既定が + 区切りの書き方で、一覧に出せるか確かめていない (渡さず既定のまま)',
            toggleHeading2: '同上', toggleHeading3: '同上', toggleHeading4: '同上', toggleHeading5: '同上', toggleHeading6: '同上',
        };
        for (const [name, key] of Object.entries(defaults)) {
            if (OFF[name]) continue;
            expect(given[name], `${name} が表に無い`).toBe(key);
        }
        expect(given.drawLink).toBeNull();
        for (const name of Object.keys(given)) expect(name in defaults, `${name} は EasyMDE の既定に無い`).toBe(true);
    });
});

describe('Shortcuts の口', () => {
    const ev = (o) => ({ key: '', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...o });
    it('Mod は Mac で ⌘ だけ・ほかは Ctrl だけ', () => {
        const mac = load('MacIntel');
        expect(mac.match('palette.toggle', ev({ key: 'k', metaKey: true }))).toBe(true);
        expect(mac.match('palette.toggle', ev({ key: 'k', ctrlKey: true }))).toBe(false);
        expect(S.match('palette.toggle', ev({ key: 'k', ctrlKey: true }))).toBe(true);
        expect(S.match('palette.toggle', ev({ key: 'K', ctrlKey: true, shiftKey: true }))).toBe(false);
        expect(S.match('palette.toggle', ev({ key: 'k', metaKey: true }))).toBe(false);
        expect(S.match('pane.both', ev({ key: '\\', ctrlKey: true }))).toBe(true);
        expect(S.match('art.blockMove', ev({ key: 'ArrowUp', altKey: true }))).toBe(true);
        expect(S.match('art.blockMove', ev({ key: 'ArrowUp' }))).toBe(true); // つまみは ↑↓ だけでも動く (イシュー#1189)
        expect(S.match('art.blockMove', ev({ key: 'ArrowUp', ctrlKey: true }))).toBe(false);
        expect(S.match('palette.toggle', ev({ key: 'k' }))).toBe(false);
        expect(S.match('list.space', ev({ key: ' ' }))).toBe(true);
    });
    it('表示の字は Mac で ⌘・ほかは Ctrl', () => {
        expect(load('MacIntel').keyText(['Mod+K', 'Shift+Mod+H'])).toEqual(['⌘K', '⇧⌘H']);
        expect(S.keyText(['Mod+K', 'Alt+ArrowUp'])).toEqual(['Ctrl+K', 'Alt+↑']);
    });
    it('EasyMDE には Cmd の書き方で渡す (EasyMDE が Mac 以外で Ctrl に直す)', () => {
        const g = S.easymdeShortcuts();
        expect(g.toggleBold).toBe('Cmd-B');
        expect(g.toggleHeadingBigger).toBe('Shift-Cmd-H');
        expect(g.toggleOrderedList).toBe('Cmd-Alt-L');
    });
});
