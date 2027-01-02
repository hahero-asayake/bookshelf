// 用語の表の写し (docs/ui-standards/terms-table.md) を、正本 docs/ui-terms.json から作る。写しは手で直さない。
// 食い違いは npm run lint:terms (scripts/check-ui-terms.mjs) が落とす。
// 使い方: node scripts/build-ui-terms-table.mjs [--terms=<json>] [--out=<md>]
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const arg = (name, def) => {
    const found = process.argv.slice(2).find((a) => a.startsWith(`--${name}=`));
    return found ? resolve(found.slice(name.length + 3)) : def;
};

export function renderTermsTable(terms) {
    const rows = terms.terms.map((t) => `| ${t.table.preferred} | ${t.table.avoid} | ${t.table.note || ''} |`);
    const jargon = terms.jargon.flatMap((j) => j.avoid).join('/');
    return `# 用語の表（台本が作る写し）

> 正本は [docs/ui-terms.json](../ui-terms.json)。直す時は json を直し、\`npm run terms:table\` でこのファイルを作り直す（手で直さない）。決まりは [CP-01・CP-02](CP.md)。

**用語表（正）**

| 正 | 使わない | 備考 |
|---|---|---|
${rows.join('\n')}

**専門用語を UI 表面に出さない**（ADR-048）: ${jargon} → 取り込み用のブックマーク/自動で届く/取り込みデータ 等。ファイルの形式を選ばせる所（「JSONで書き出す」）は可。
`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
    const out = arg('out', join(ROOT, 'docs/ui-standards/terms-table.md'));
    const terms = JSON.parse(readFileSync(arg('terms', join(ROOT, 'docs/ui-terms.json')), 'utf-8'));
    writeFileSync(out, renderTermsTable(terms));
    console.log(`用語の表を書いた: ${terms.terms.length} 行`);
}
