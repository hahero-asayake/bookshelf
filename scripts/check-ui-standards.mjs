// UI/UX の標準の形と、旧い番号の残りを見る (イシュー#1098 / npm run lint:standards)。
// 決まりの読み方は docs/ui-standards.md、量の上限は docs/ui-standards/OP.md の OP-05、検査の限りは docs/ui-standards/checks.md。
//
// 検査:
//   R1 旧い番号: js・css・tests・scripts (js/vendor と scripts/verify を除く) に、前の標準の節の番号が残っていない。
//      コメントだけでなくテストの題も見る。前の標準の番号と読むのは次の3つ。別の文書の節は、文書の名前が直前に在るので通る。
//        a 節の記号の直前に在る文書の名前が ui-standards
//        b 文書の名前が無く、前の標準にしか無い番号 (2節の10番から後・7節の a b c)
//        c ui-standards の後ろの「原則＋数字」「観点＋数字」
//   R2 空の欄: 決まりの8つの欄と、「確かめ方」の3つ (機械・AI が見る・ハヘロが見る) に空が無い。
//   R3 量: 件数・字数・行数が上限まで。値は OP-05 の「決まり」の文から読む (ここには書かない)。
//      1件の字数は、欄の中身の字数の合計 (欄の名・題・「元」は数えない)。
//
// 使い方: node scripts/check-ui-standards.mjs [--root <dir>]
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const argRoot = process.argv.indexOf('--root');
const ROOT = argRoot >= 0 ? process.argv[argRoot + 1] : fileURLToPath(new URL('..', import.meta.url));
const errors = [];

// --- R1 旧い番号 ---
const TARGETS = ['js', 'css', 'tests', 'scripts'];
const SKIP = ['js/vendor', 'scripts/verify'];
const EXTS = new Set(['.js', '.mjs', '.cjs', '.css', '.json', '.sh', '.md', '.yml', '.html']);

function walk(dir, files = []) {
    if (!existsSync(dir)) return files;
    for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (SKIP.includes(relative(ROOT, full).replaceAll('\\', '/')) || entry === 'node_modules') continue;
        if (statSync(full).isDirectory()) walk(full, files);
        else if (EXTS.has(extname(entry))) files.push(full);
    }
    return files;
}

const NEAR = 80; // 節の記号から前へ、文書の名前を探す字数
const DOC_NAME = /ui-standards(?:\.md)? [A-Z]{2}-\d{2}|[^\s(（「・、。]+\.(?:md|tsv)|ui-standards|UI ?標準|ADR-\d+|設計[書案]|[\w-]+-(?:results|scope|design|plan|findings)\b|(?<![\d.])\d{2}(?=_|表| ?§)/g;
const OLD_NAME = /(?:^|\/)ui-standards(?:-\d{8})?(?:\.md)?$|^UI ?標準$/; // 写し (docs/archive) も前の標準と読む
const OLD_ONLY = /^§(?:2-(?:1\d|2\d)|7[abc])/;
const NAMED_ITEM = /ui-standards(?:\.md)?[^\n§]{0,12}?(?:原則|観点) ?\d/g;

// コメントの改行と行頭の飾り (// と *) を1つの空白にし、元の行の番号を引けるようにする
function flatten(text) {
    const at = [];
    let out = '';
    let line = 1;
    for (let i = 0; i < text.length; i++) {
        if (text[i] === '\n') {
            line++;
            const deco = /^[ \t]*(?:\/\/+|\*(?!\/)|#)?[ \t]*/.exec(text.slice(i + 1, i + 200))[0];
            i += deco.length;
            out += ' ';
            at.push(line);
            continue;
        }
        out += text[i];
        at.push(line);
    }
    return { out, at };
}

for (const target of TARGETS) {
    for (const file of walk(join(ROOT, target))) {
        const raw = readFileSync(file, 'utf-8');
        if (!raw.includes('§') && !raw.includes('ui-standards')) continue;
        const { out, at } = flatten(raw);
        const rel = relative(ROOT, file);
        const hit = (index, why) => errors.push(`${rel}:${at[index]}: 旧い番号 (${why}): ${out.slice(Math.max(0, index - 30), index + 20).trim()}`);
        for (const m of out.matchAll(/§[^\s§、。)）」』]*/g)) {
            const names = [...out.slice(Math.max(0, m.index - NEAR), m.index).matchAll(DOC_NAME)];
            const name = names.at(-1)?.[0];
            if (name && OLD_NAME.test(name)) hit(m.index, '名前が前の標準');
            else if (!name && OLD_ONLY.test(m[0])) hit(m.index, '前の標準にしか無い番号');
        }
        for (const m of out.matchAll(NAMED_ITEM)) hit(m.index, '項目の番号');
    }
}

// --- R2 空の欄 / R3 量 ---
const FIELDS = ['決まり', '強さ', '理由', '出どころ', '確かめ方', '使わない時', '見直す時', '元'];
const CHECK_PARTS = ['機械', 'AI が見る', 'ハヘロが見る'];
const ENTRY = 'docs/ui-standards.md';
const DIR = 'docs/ui-standards';
const len = (s) => [...s].length;

function readRules(file) {
    const rules = [];
    let rule = null;
    let field = null;
    for (const line of readFileSync(join(ROOT, file), 'utf-8').split(/\r?\n/)) {
        const head = line.match(/^#{2,3} ([A-Z]{2})-(\d{2})(?:\s+(.*))?$/);
        if (head) {
            rule = { id: `${head[1]}-${head[2]}`, group: head[1], title: head[3] || '', file, f: {} };
            rules.push(rule);
            field = null;
            continue;
        }
        if (/^#/.test(line)) { rule = null; continue; }
        if (!rule) continue;
        const m = line.match(new RegExp(`^- (${FIELDS.join('|')})[：:]\\s*(.*)$`));
        if (m) { field = m[1]; rule.f[field] = m[2].trim(); } else if (field && line.trim()) rule.f[field] += ` ${line.trim()}`;
    }
    return rules;
}

const groupFiles = readdirSync(join(ROOT, DIR)).filter((f) => /^[A-Z]{2}\.md$/.test(f)).sort().map((f) => `${DIR}/${f}`);
const rules = [ENTRY, ...groupFiles].flatMap(readRules);

for (const r of rules) {
    if (!r.title.trim()) errors.push(`${r.file} ${r.id}: 題が空`);
    for (const k of FIELDS) if (!r.f[k]) errors.push(`${r.file} ${r.id}: 欄が空 (${k})`);
    for (const p of CHECK_PARTS) {
        if (r.f['確かめ方'] && !new RegExp(`${p}＝\\s*[^\\s／]`).test(r.f['確かめ方'])) errors.push(`${r.file} ${r.id}: 欄が空 (確かめ方の「${p}」)`);
    }
}

const op05 = rules.find((r) => r.id === 'OP-05')?.f['決まり'] || '';
const num = (re, what) => {
    const m = op05.match(re);
    if (!m) { errors.push(`OP-05 の「決まり」の文から上限を読めない (${what})。文の形を変えた時は、この検査の読み方も直す`); return null; }
    return m.slice(1).map((s) => Number(s.replaceAll(',', '')));
};
const over = (what, n, max) => { if (n > max) errors.push(`${what}: ${n} (上限 ${max}・OP-05)`); };
const entry = num(/合わせて([\d,]+)行・([\d,]+)字まで/, '毎回読む物');
const one = num(/1件([\d,]+)字（出どころの欄を除く。出どころを入れて([\d,]+)字）/, '1件の字数');
const group = num(/1区分([\d,]+)件/, '1区分の件数');
const all = num(/全部で([\d,]+)件まで/, '全部の件数');

const entryText = readFileSync(join(ROOT, ENTRY), 'utf-8');
const stat = { lines: entryText.replace(/\n$/, '').split('\n').length, chars: len(entryText), body: 0, whole: 0, group: 0 };
if (entry) { over(`${ENTRY} の行数`, stat.lines, entry[0]); over(`${ENTRY} の字数`, stat.chars, entry[1]); }
for (const r of rules) {
    const sum = (skip) => FIELDS.filter((k) => !skip.includes(k)).reduce((n, k) => n + len(r.f[k] || ''), 0);
    const body = sum(['出どころ', '元']);
    const whole = sum(['元']);
    stat.body = Math.max(stat.body, body);
    stat.whole = Math.max(stat.whole, whole);
    if (one) { over(`${r.file} ${r.id} の字数 (出どころを除く)`, body, one[0]); over(`${r.file} ${r.id} の字数 (出どころを入れて)`, whole, one[1]); }
}
for (const g of new Set(rules.map((r) => r.group))) {
    const n = rules.filter((r) => r.group === g).length;
    stat.group = Math.max(stat.group, n);
    if (group) over(`区分 ${g} の件数`, n, group[0]);
}
if (all) over('決まりの件数', rules.length, all[0]);

if (errors.length) {
    console.error(errors.join('\n'));
    console.error(`\nNG: ${errors.length} 件。旧い番号は docs/ui-standards/map.tsv で今の決まりを引いて ID で書く。量の上限と欄の決まりは docs/ui-standards/OP.md。`);
    process.exit(1);
}
console.log(`OK: 旧い番号 0 件・決まり ${rules.length} 件 (上限 ${all[0]})・1区分の最大 ${stat.group} 件 (上限 ${group[0]})・1件の最大 ${stat.body} 字 (上限 ${one[0]})・出どころを入れて ${stat.whole} 字 (上限 ${one[1]})・入口 ${stat.lines} 行 ${stat.chars} 字 (上限 ${entry[0]} 行 ${entry[1]} 字)`);
