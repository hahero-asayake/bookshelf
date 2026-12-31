// 画面の文言の型の件数上限 (イシュー#948・docs/ui-standards/CP.md・docs/audit/machine-checks.md §5-3 / npm run lint:copy)。
// scripts/extract-ui-strings.mjs が書いた _local/ui-strings.json に、規則の正本 docs/ui-copy-rules.json を当てる。
// legal を除き、同じ字は1件として数える。規則ごとの件数が tests/audit/baseline.json の copy.style.<id> を超えたら exit 1
// (下回っても落とさない。直したら上限を下げる)。
// 使い方: node scripts/check-ui-style.mjs [--strings=<json>] [--rules=<json>] [--baseline=<json>] [--verbose]
import { readFileSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const argv = process.argv.slice(2);
const arg = (name, def) => {
    const pre = `--${name}=`;
    const found = argv.find((a) => a.startsWith(pre));
    return resolve(found ? found.slice(pre.length) : def);
};
const STRINGS = arg('strings', join(ROOT, '_local/ui-strings.json'));
const RULES = arg('rules', join(ROOT, 'docs/ui-copy-rules.json'));
const BASELINE = arg('baseline', join(ROOT, 'tests/audit/baseline.json'));
const VERBOSE = argv.includes('--verbose');

for (const f of [STRINGS, RULES, BASELINE]) {
    if (!existsSync(f)) { console.error(`ファイルが無い: ${f}`); process.exit(2); }
}
const strings = JSON.parse(readFileSync(STRINGS, 'utf-8')).filter((x) => x.kind !== 'legal');
const { rules } = JSON.parse(readFileSync(RULES, 'utf-8'));
const limits = ((JSON.parse(readFileSync(BASELINE, 'utf-8')).copy || {}).style) || {};

function matches(rule, x) {
    if (rule.decided?.includes(x.text)) return false; // 決裁された文そのもの (CP-05 の「使わない時」)
    if (rule.via && !rule.via.includes(x.via)) return false;
    if (rule.notVia && rule.notVia.includes(x.via)) return false;
    if (rule.notKind && rule.notKind.includes(x.kind)) return false;
    if (rule.minLength && [...x.text].length < rule.minLength) return false;
    if (rule.pattern) {
        let t = x.text;
        for (const ch of rule.allow || []) t = t.split(ch).join('');
        if (!new RegExp(rule.pattern, rule.flags || '').test(t)) return false;
    }
    return true;
}

let failed = 0;
let missing = 0;
console.log(`lint:copy (文言の型・docs/ui-copy-rules.json): 字 ${new Set(strings.map((x) => x.text)).size} 件 (legal を除き、同じ字は1件)`);
for (const rule of rules) {
    const hits = new Map();   // text -> 最初の src
    for (const x of strings) if (!hits.has(x.text) && matches(rule, x)) hits.set(x.text, x.src);
    const n = hits.size;
    const limit = limits[rule.id];
    let mark = 'OK';
    if (typeof limit !== 'number') { mark = '上限なし'; missing++; }
    else if (n > limit) { mark = '超過'; failed++; }
    console.log(`  規則${rule.rule} ${rule.id}: ${n} 件 (上限 ${typeof limit === 'number' ? limit : '—'}) ${mark}  ${rule.label}`);
    if (mark !== 'OK' || VERBOSE) for (const [text, src] of hits) console.log(`    ${src} 「${text}」`);
    if (typeof limit === 'number' && n < limit) console.log(`    上限を ${n} へ下げられます。`);
}
if (missing) {
    console.error(`\n基準値に copy.style の上限が無い規則が ${missing} 件ある: ${BASELINE}`);
    process.exit(2);
}
if (failed) {
    console.error(`\n違反: ${failed} 件の規則で、文言の型が上限を超えています。docs/ui-standards/CP.md に沿って直してください。`);
    process.exit(1);
}
console.log('\nOK: 文言の型はすべて上限以内');
