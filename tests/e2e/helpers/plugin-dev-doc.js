// プラグイン開発者向けガイド (docs/plugin-dev.md) の本文から見本のコードを抜き、プラグインの形に組み立てる。
// 見本は本文へ直書きする決まり (教材専用のファイルを持たない)。本文のコードが古くならないよう、
// E2E (plugin-dev-examples.spec.js) と単体 (tests/unit/plugin-dev-docs.test.js) がここから同じ物を読む。
//
// 印 (直前の行): <!-- example: <id>/manifest.json -->・<!-- example: <id>/index.js --> … そのまま1本のプラグイン
//                <!-- example: <id>/activate -->                                   … activate の中身だけ (ここで包む)
// 印の無いコードの塊は「5行以下の呼び方の例」だけ (単体テストが見る)。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const PLUGIN_DEV_DOC = 'docs/plugin-dev.md';
const MARK = /^<!-- example: ([a-z0-9-]+)\/(manifest\.json|index\.js|activate) -->$/;

export function readDoc(rel = PLUGIN_DEV_DOC) {
    return readFileSync(join(REPO_ROOT, rel), 'utf8');
}

/** md をコードの塊に分ける。返り値 [{ lang, code, heading, line, mark: { id, part } | null }] (line は ``` の行・1始まり) */
export function codeBlocks(md) {
    const out = []; const lines = md.split('\n');
    let heading = ''; let cur = null; let pendingMark = null;
    lines.forEach((l, i) => {
        if (cur) {
            if (/^```\s*$/.test(l)) { out.push({ ...cur, code: cur.code.join('\n') }); cur = null; } else cur.code.push(l);
            return;
        }
        const h = l.match(/^(#{1,6})\s+(.*)$/); if (h) heading = h[2].trim();
        const m = l.match(MARK); if (m) { pendingMark = { id: m[1], part: m[2] }; return; }
        const f = l.match(/^```(\w*)\s*$/);
        if (f) { cur = { lang: f[1], code: [], heading, line: i + 1, mark: pendingMark }; pendingMark = null; return; }
        if (l.trim() !== '') pendingMark = null;
    });
    return out;
}

export const wrapActivate = (body) => `export function activate(api, manifest) {\n${body}\n}\n`;

/** 印の付いた見本を id ごとに組み立てる。返り値 [{ id, line, wrapped, plugin: { 'manifest.json', 'index.js' } }] */
export function docExamplePlugins(md = readDoc()) {
    const byId = new Map();
    for (const b of codeBlocks(md)) {
        if (!b.mark) continue;
        const e = byId.get(b.mark.id) || { id: b.mark.id, line: b.line, parts: {} };
        e.parts[b.mark.part] = b.code; byId.set(b.mark.id, e);
    }
    return [...byId.values()].map((e) => ({
        id: e.id,
        line: e.line,
        wrapped: e.parts['index.js'] == null,
        plugin: {
            'manifest.json': e.parts['manifest.json'] ?? JSON.stringify({ id: e.id, name: `手引きの見本 ${e.id}`, version: '0.0.1', files: ['index.js'], dependencies: [] }),
            'index.js': e.parts['index.js'] ?? wrapActivate(e.parts.activate ?? ''),
        },
    }));
}

/** 見出し「ホームのウィジェット」の呼び方の例 (印なし・5行以下) を1本のプラグインに包む */
export function docWidgetPlugin(md = readDoc()) {
    const b = codeBlocks(md).find((x) => x.heading === 'ホームのウィジェット' && x.lang === 'js');
    if (!b) return null;
    return { 'manifest.json': JSON.stringify({ id: 'doc-widget', name: '手引きのウィジェット', version: '0.0.1', files: ['index.js'] }), 'index.js': wrapActivate(b.code) };
}
