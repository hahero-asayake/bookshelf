// lint:copy の確認のボタンの字の検査 (イシュー#837・npm run lint:copy の3つ目)。
// (1) js/ (vendor を除く) の confirmDialog({ ... }) の呼び出しに okLabel が無ければ違反。
//     ボタンが部品の既定の「OK」のままだと、何が起きるかがボタンから読めない (#835 で揃えた形＝ボタンに動作の字)。
//     括弧の対応で呼び出しを切り出す (文字列・テンプレートの中の括弧は数えない)。
//     対象外: コメント・文字列の中の出現・変数をそのまま渡す受け渡し (js/ui/confirm-guard.js の confirmDialog(dialogOpts))・定義。
// (2) 画面の文の抜き出し (_local/ui-strings.json・scripts/extract-ui-strings.mjs が書く) に「OK を押」を含む文が
//     在れば違反 (ボタンの字は「OK」ではないため、文と食い違う)。
// どちらも上限式にせず 0 件を保つ。
// 使い方: node scripts/check-confirm-label.mjs [--root=<js を探す根>] [--input=<ui-strings.json>]
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { resolve, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const argv = process.argv.slice(2);
const arg = (name, def) => {
    const pre = `--${name}=`;
    const found = argv.find((a) => a.startsWith(pre));
    return resolve(found ? found.slice(pre.length) : def);
};
const ROOT = arg('root', REPO);
const INPUT = arg('input', join(REPO, '_local/ui-strings.json'));

function walk(dir, out) {
    if (!existsSync(dir)) return out;
    for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) {
            if (name === 'vendor' || name === 'node_modules') continue;
            walk(p, out);
        } else if (/\.(js|mjs)$/.test(name)) out.push(p);
    }
    return out;
}

/**
 * 位置 idx がコメントか文字列の中か。その行の頭から idx までだけを読む
 * (ファイルの頭から読むと、正規表現のリテラルの中の引用符で文字列の始まりを読み違えるため)。
 * 行の頭が // ・ /* ・ * ならコメント (ブロックコメントの続きの行)。複数行にまたがる文字列の中の出現は見ない。
 */
function inCommentOrString(src, idx) {
    const start = src.lastIndexOf('\n', idx - 1) + 1;
    const line = src.slice(start, idx);
    if (/^\s*(\/\/|\/\*|\*)/.test(line)) return true;
    let q = null;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (q) {
            if (ch === '\\') { i++; continue; }
            if (ch === q) q = null;
            continue;
        }
        if (ch === '/' && line[i + 1] === '/') return true;
        if (ch === '/' && line[i + 1] === '*') {
            const end = line.indexOf('*/', i + 2);
            if (end === -1) return true;
            i = end + 1;
            continue;
        }
        if (ch === '"' || ch === "'" || ch === '`') q = ch;
    }
    return q !== null;
}

/** 開き括弧の直後 start から、対応する閉じ括弧の直後までの位置を返す */
function matchParen(src, start) {
    let i = start, depth = 1, q = null;
    for (; i < src.length && depth > 0; i++) {
        const ch = src[i];
        if (q) {
            if (ch === '\\') { i++; continue; }
            if (ch === q) q = null;
            continue;
        }
        if (ch === '"' || ch === "'" || ch === '`') { q = ch; continue; }
        if (ch === '(') depth++;
        else if (ch === ')') depth--;
    }
    return i;
}

const violations = [];
let calls = 0;
for (const f of walk(join(ROOT, 'js'), [])) {
    const src = readFileSync(f, 'utf-8');
    const re = /confirmDialog\s*\(/g;
    let m;
    while ((m = re.exec(src))) {
        if (inCommentOrString(src, m.index)) continue;
        if (/function\s+$/.test(src.slice(Math.max(0, m.index - 20), m.index))) continue;
        const open = m.index + m[0].length;
        const end = matchParen(src, open);
        const args = src.slice(open, end - 1).trimStart();
        if (!args.startsWith('{')) continue; // 変数の受け渡し・定義
        calls++;
        if (/\bokLabel\s*:/.test(args)) continue;
        const line = src.slice(0, m.index).split('\n').length;
        violations.push(`${relative(ROOT, f)}:${line} confirmDialog に okLabel (ボタンの動作の字) がありません`);
    }
}

let okPress = 0;
if (existsSync(INPUT)) {
    const list = JSON.parse(readFileSync(INPUT, 'utf-8'));
    for (const s of list) {
        if (typeof s.text === 'string' && /OK\s*を押/.test(s.text)) {
            okPress++;
            violations.push(`${s.src} 「${s.text.replace(/\s+/g, ' ').slice(0, 80)}」 文中に「OK を押」があります (ボタンの字と食い違う)`);
        }
    }
} else {
    console.error(`[check-confirm-label] 画面の文の抜き出しが無い: ${INPUT} (先に node scripts/extract-ui-strings.mjs)`);
    process.exit(1);
}

if (violations.length) {
    for (const v of violations) console.log(`  ${v}`);
    console.log(`NG: 確認のボタンの字 ${violations.length} 件 (confirmDialog ${calls} 件中 okLabel 無し ${violations.length - okPress}・「OK を押」${okPress})`);
    process.exit(1);
}
console.log(`OK: 確認のボタンの字 (confirmDialog ${calls} 件すべて okLabel あり・「OK を押」0 件)`);
