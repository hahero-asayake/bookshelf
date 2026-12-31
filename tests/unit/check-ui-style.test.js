// @vitest-environment node
// lint:copy の文言の型の検査 (scripts/check-ui-style.mjs・docs/ui-copy-rules.json・イシュー#948) を、子プロセスで流して確かめる。
// 規則ごとに当たる字・当たらない字を置き、上限を超えると場所つきで exit 1 になること。
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const RULES = JSON.parse(readFileSync(join(ROOT, 'docs/ui-copy-rules.json'), 'utf-8')).rules;
const RULE_IDS = RULES.map((r) => r.id);

// strings: [text, { via, kind }] の並び。limits: 上書きする上限 (ほかは 0)
function run(strings, limits = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'ui-style-'));
    const json = join(dir, 'ui-strings.json');
    const base = join(dir, 'baseline.json');
    writeFileSync(json, JSON.stringify(strings.map(([text, o = {}], k) => ({ text, src: `js/sample.js:${k + 1}`, kind: o.kind || 'app', via: o.via || 'literal' }))));
    const style = Object.fromEntries(RULE_IDS.map((id) => [id, limits[id] ?? 0]));
    writeFileSync(base, JSON.stringify({ copy: { textlint: 0, style } }));
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts/check-ui-style.mjs'), `--strings=${json}`, `--baseline=${base}`], { encoding: 'utf-8' });
    return { status: r.status, out: r.stdout + r.stderr };
}
const count = (out, id) => Number((out.match(new RegExp(`${id}: (\\d+) 件`)) || [])[1]);

// 規則ごと: [id, 当たる字, 当たらない字, 当たる字の via/kind]
const CASES = [
    ['status-sumi', '● 公開済み', '● 公開済'],
    ['status-sentence', 'どの本棚にも追加されていません', '本棚なし'],
    ['toast-two-sentences', '保存しました。次に公開すると反映されます。', '保存しました', { via: 'toast' }],
    ['long', 'あ'.repeat(41), 'あ'.repeat(40)],
    ['dekimasu', 'ドラッグして並べ替えできます。', 'ドラッグで並べ替えます。'],
    ['no-katachi', '最初の形に戻ります', '最初に戻す'],
    ['kudasai-placeholder', '本棚の名前を入力してください', '本棚の名前', { via: 'attr:placeholder' }],
    ['kudasai', '本を選択してください', '本が未選択'],
    ['dots', '取得中...', '取得中…'],
    ['bang', 'コピーしました！', 'コピーしました'],
    ['emoji', '🕐 履歴', '★ 4 以上'],
];

describe('lint:copy 文言の型 (check-ui-style)', () => {
    it('規則の正本の id がすべて表にある', () => {
        expect(CASES.map((c) => c[0]).sort()).toEqual([...RULE_IDS].sort());
    });

    for (const [id, hit, miss, opt] of CASES) {
        it(`${id}: 当たる字を数え、上限 0 を超えると場所つきで exit 1`, () => {
            const r = run([[hit, opt], [miss, opt]]);
            expect(count(r.out, id)).toBe(1);
            expect(r.out).toContain(`js/sample.js:1 「${hit}」`);
            expect(r.out).not.toContain(`js/sample.js:2 「${miss}」`);
            expect(r.out).toContain('上限を超えています');
            expect(r.status).toBe(1);
        });
    }

    it('決裁された文 (decided) は、その1文だけを数えない', () => {
        const [text] = RULES.find((r) => r.id === 'dekimasu').decided;
        expect(count(run([[text]]).out, 'dekimasu')).toBe(0);
        expect(count(run([[`${text}本も選択できます。`]]).out, 'dekimasu')).toBe(1);
    });

    it('エラーの次の手の「ください」は数えない', () => {
        const r = run([['接続を確認してください', { kind: 'error', via: 'error' }]]);
        expect(count(r.out, 'kudasai')).toBe(0);
        expect(r.status).toBe(0);
    });

    it('legal は数えず、同じ字は1件として数える', () => {
        const r = run([['公開済み'], ['公開済み'], ['掲載済み', { kind: 'legal' }]], { 'status-sumi': 1 });
        expect(count(r.out, 'status-sumi')).toBe(1);
        expect(r.status).toBe(0);
    });

    it('上限以内なら exit 0、下回れば下げられると出す', () => {
        const r = run([['公開済み']], { 'status-sumi': 3 });
        expect(r.out).toContain('上限を 1 へ下げられます');
        expect(r.out).toContain('OK: 文言の型はすべて上限以内');
        expect(r.status).toBe(0);
    });

    it('上限の無い規則があれば exit 2', () => {
        const dir = mkdtempSync(join(tmpdir(), 'ui-style-'));
        writeFileSync(join(dir, 's.json'), '[]');
        writeFileSync(join(dir, 'b.json'), JSON.stringify({ copy: { textlint: 0 } }));
        const r = spawnSync(process.execPath, [join(ROOT, 'scripts/check-ui-style.mjs'), `--strings=${join(dir, 's.json')}`, `--baseline=${join(dir, 'b.json')}`], { encoding: 'utf-8' });
        expect(r.status).toBe(2);
    });
});
