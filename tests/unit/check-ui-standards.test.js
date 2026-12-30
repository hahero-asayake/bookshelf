// @vitest-environment node
// 標準の形と旧い番号の検査 (scripts/check-ui-standards.mjs・npm run lint:standards・イシュー#1098)。
// 今の木で通る事と、旧い番号・空の欄・件数や字数の超えを1つずつ入れると落ちる事 (変異検査)。
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const S = '\u00a7'; // 節の記号。旧い番号の字をここにそのまま書くと、この検査のファイルが lint で落ちる
const FIELDS = ['決まり', '強さ', '理由', '出どころ', '確かめ方', '使わない時', '見直す時', '元'];
let dir;

function run(root) {
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts/check-ui-standards.mjs'), '--root', root], { encoding: 'utf-8' });
    return { status: r.status, out: r.stdout + r.stderr };
}
function put(file, text) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
}
const read = (file) => readFileSync(join(dir, file), 'utf-8');
// 決まり1件の、欄1つの中身を替える
function setField(file, id, field, value) {
    const text = read(file);
    const at = text.indexOf(`${id} `);
    const from = text.indexOf(`- ${field}：`, at);
    const to = text.indexOf('\n', from);
    expect(at).toBeGreaterThan(0);
    expect(from).toBeGreaterThan(at);
    put(file, `${text.slice(0, from)}- ${field}：${value}${text.slice(to)}`);
}
const rule = (id, body = 'あ') => `\n## ${id} 見本\n${FIELDS.map((f) => `- ${f}：${f === '確かめ方' ? '機械＝無し／AI が見る＝見る／ハヘロが見る＝無し' : body}`).join('\n')}\n`;
const rulesOf = (group, n, from = 1) => Array.from({ length: n }, (_, i) => rule(`${group}-${String(from + i).padStart(2, '0')}`)).join('');

beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ui-standards-'));
    mkdirSync(join(dir, 'docs'));
    cpSync(join(ROOT, 'docs/ui-standards.md'), join(dir, 'docs/ui-standards.md'));
    cpSync(join(ROOT, 'docs/ui-standards'), join(dir, 'docs/ui-standards'), { recursive: true });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function expectNg(text) {
    const r = run(dir);
    expect(r.out).toContain(text);
    expect(r.status).toBe(1);
}

describe('lint:standards (イシュー#1098)', () => {
    it('今の木と、標準だけの写しは通る', () => {
        const now = run(ROOT);
        expect(now.out).toContain('OK: 旧い番号 0 件');
        expect(now.status).toBe(0);
        expect(run(dir).status).toBe(0);
    });

    it.each([
        ['js の行のコメント', 'js/a.js', `// 失敗の文 (ui-standards ${S}2-11)。\n`],
        ['css のコメント', 'css/a.css', `/* 戻り先の名前 (docs/ui-standards.md ${S}7c${S}3) */\n`],
        ['テストの題', 'tests/unit/a.test.js', `it('閉じ方 (docs/ui-standards.md ${S}1)', () => {});\n`],
        ['名前と番号が2行に分かれた所', 'js/b.js', `// 決まりは ui-standards の\n// ${S}2-6 の二度押し\n`],
        ['前の標準の写しを指す所', 'js/c.js', `// docs/archive/ui-standards-20261230.md ${S}4-1\n`],
        ['名前の無い、前の標準にしか無い番号', 'css/b.css', `/* (${S}2-15 の nowrap) */\n`],
        ['項目の番号', 'tests/e2e/a.spec.js', `// 台本 (ui-standards ${'観点'}2)\n`],
    ])('旧い番号を入れると落ちる: %s', (_, file, text) => {
        put(file, text);
        expectNg(`${file}:`);
        expect(run(dir).out).toContain('旧い番号');
    });

    it('別の文書の節と、今の ID は落とさない', () => {
        put('js/a.js', [
            `// docs/char/x1-exits.md ${S}4-2・設計案 19 ${S}6-4・ADR-058 ${S}11・docs/audit/machine-checks.md ${S}5-1`,
            `// 公開前最終テスト設計.md ${S}2-12`,
            `// ui-standards NV-02・09 ${S}11.7・docs/ui-standards/implementation.md・677-results.md ${S}1`,
            `// 面の段 (ui-standards NV-02)。履歴に積む (${S}2-3)`,
        ].join('\n'));
        const r = run(dir);
        expect(r.out).toContain('OK: 旧い番号 0 件');
        expect(r.status).toBe(0);
    });

    it.each(FIELDS)('決まりの欄「%s」が空だと落ちる', (field) => {
        setField('docs/ui-standards/OP.md', 'OP-03', field, '');
        expectNg(`OP-03: 欄が空 (${field})`);
    });

    it('方針の決まり (入口の1枚) の欄も見る。「確かめ方」の3つのどれかが空でも落ちる', () => {
        setField('docs/ui-standards.md', 'PL-01', '理由', '');
        expectNg('PL-01: 欄が空 (理由)');
        setField('docs/ui-standards/OP.md', 'OP-03', '確かめ方', '機械＝無し／AI が見る＝／ハヘロが見る＝無し');
        expectNg('OP-03: 欄が空 (確かめ方の「AI が見る」)');
    });

    it('1区分の件数・全部の件数が上限を超えると落ちる', () => {
        put('docs/ui-standards/YA.md', `# YA 見本\n${rulesOf('YA', 17)}`);
        expectNg('区分 YA の件数: 17 (上限 16');
        put('docs/ui-standards/YA.md', `# YA 見本\n${rulesOf('YA', 16)}`);
        put('docs/ui-standards/YB.md', `# YB 見本\n${rulesOf('YB', 16)}`);
        expectNg('決まりの件数: ');
        expect(run(dir).out).not.toContain('区分 Y');
    });

    it('1件の字数が、出どころを除いて・入れて、上限を超えると落ちる', () => {
        setField('docs/ui-standards/OP.md', 'OP-03', '理由', 'あ'.repeat(501));
        expectNg('OP-03 の字数 (出どころを除く)');
        setField('docs/ui-standards/OP.md', 'OP-03', '理由', 'あ');
        setField('docs/ui-standards/OP.md', 'OP-03', '出どころ', 'あ'.repeat(800));
        expectNg('OP-03 の字数 (出どころを入れて)');
        expect(run(dir).out).not.toContain('OP-03 の字数 (出どころを除く)');
    });

    it('毎回読む入口の行数・字数が上限を超えると落ちる', () => {
        const entry = read('docs/ui-standards.md');
        put('docs/ui-standards.md', entry + '\n'.repeat(200));
        expectNg('docs/ui-standards.md の行数');
        put('docs/ui-standards.md', entry + 'あ'.repeat(7000));
        expectNg('docs/ui-standards.md の字数');
    });

    it('上限の値は OP-05 の文から読む。文から読めない時は落ちる', () => {
        const op = read('docs/ui-standards/OP.md');
        expect(op).toContain('1区分16件');
        put('docs/ui-standards/OP.md', op.replace('1区分16件', '1区分3件'));
        expectNg('(上限 3・OP-05)');
        put('docs/ui-standards/OP.md', op.replace('1区分16件', '1区分は少なめ'));
        expectNg('上限を読めない (1区分の件数)');
    });
});
