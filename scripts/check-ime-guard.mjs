// 日本語入力の変換中の判定の直書き・抜けの禁止 (イシュー#1041)。
// 変換中のキーかの判定は js/ui/surface.js の Surface.isComposing の1か所だけで行う。
// 入力欄の Enter で変換中を見ないと、変換を確定するつもりの Enter で保存やコマンドが動く (⌘K・本棚の名前など7か所の実例)。
// e.isComposing だけを直に見ると、Safari の確定の後の Enter (isComposing:false・keyCode 229) を素通しする。
//
// 検査: js/**/*.js (js/vendor/ と js/ui/surface.js を除く)
//   R1 直書き: イベントの .isComposing の読みと、keyCode / which と 229 の比較を禁止する
//   R2 抜け: Enter の判定 (key と 'Enter' の比較) の前後 NEAR 行以内に isComposing( が無ければ落とす。
//      行の近さで見る簡易な判定。ALLOW へ足すのは変換が起きない所だけ。遠いだけなら判定を近くへ寄せる
// 例外 (ALLOW_*): 理由のある所。増やす時は理由をここに書く。
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, extname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const JS_DIR = join(ROOT, 'js');
const SKIP = [join(JS_DIR, 'vendor'), join(JS_DIR, 'ui/surface.js')];
const NEAR = 6;
const ALLOW_LITERAL = {
    // タグの欄の input イベントの isComposing。キーの判定ではなく、変換中は候補を描き直さないために見る
    'js/screens/article-editor.js': 1,
};
const ALLOW_MISSING = {
    // 読了日の行。type=date の欄と丸だけで、日本語の変換が起きない
    'js/screens/book-detail.js': 1,
};

function walk(dir, files = []) {
    for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (SKIP.some((s) => full === s || full.startsWith(s + '/'))) continue;
        if (statSync(full).isDirectory()) walk(full, files);
        else if (extname(entry) === '.js') files.push(full);
    }
    return files;
}

const LITERAL = [
    /\.isComposing\b(?!\s*\()/,
    /\.(?:keyCode|which)\s*[!=]==?\s*229\b/,
    /\b229\s*[!=]==?\s*\w+\.(?:keyCode|which)\b/,
];
// k は key-nav.js の `const k = e.key` の形
const ENTER = [
    /(?:\.key|\bk|\bkey)\s*[!=]==?\s*['"]Enter['"]/,
    /['"]Enter['"]\s*[!=]==?\s*(?:\w+\.key|k|key)\b/,
    /\.(?:keyCode|which)\s*[!=]==?\s*13\b/,
];
const GUARD = /\bisComposing\s*\(/;

const violations = [];
for (const file of walk(JS_DIR)) {
    const rel = relative(ROOT, file);
    const lines = readFileSync(file, 'utf-8').split('\n');
    let literal = 0;
    let missing = 0;
    lines.forEach((line, i) => {
        if (LITERAL.some((re) => re.test(line)) && ++literal > (ALLOW_LITERAL[rel] || 0)) {
            violations.push(`${rel}:${i + 1}: 変換中の判定の直書き (Surface.isComposing を使うこと): ${line.trim()}`);
        }
        if (ENTER.some((re) => re.test(line))
            && !lines.slice(Math.max(0, i - NEAR), i + NEAR + 1).some((l) => GUARD.test(l))
            && ++missing > (ALLOW_MISSING[rel] || 0)) {
            violations.push(`${rel}:${i + 1}: Enter の判定の前後 ${NEAR} 行に Surface.isComposing が無い: ${line.trim()}`);
        }
    });
}

if (violations.length) {
    console.error(violations.join('\n'));
    console.error(`\nNG: 変換中の判定の直書き・抜け ${violations.length} 件 (js/ui/surface.js の Surface.isComposing を使う・docs/ui-standards/KB.md の KB-01)`);
    process.exit(1);
}
console.log('OK: js/ 配下に変換中の判定の直書き・抜けは無い (例外: ' + [...Object.keys(ALLOW_LITERAL), ...Object.keys(ALLOW_MISSING)].join(', ') + ')');
