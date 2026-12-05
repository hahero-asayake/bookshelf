// @vitest-environment node
// lint:copy の確認のボタンの字の検査 (scripts/check-confirm-label.mjs・イシュー#837) を、子プロセスで実行して確かめる。
// 見本の js と画面の文の抜き出しを一時フォルダに置き、--root= と --input= で渡す。
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

function run(files, strings = []) {
    const dir = mkdtempSync(join(tmpdir(), 'confirm-label-'));
    for (const [name, body] of Object.entries(files)) {
        const p = join(dir, 'js', name);
        mkdirSync(join(p, '..'), { recursive: true });
        writeFileSync(p, body);
    }
    const input = join(dir, 'ui-strings.json');
    writeFileSync(input, JSON.stringify(strings.map((t, k) => ({ text: t, src: `js/sample.js:${k + 1}`, kind: 'app' }))));
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts/check-confirm-label.mjs'), `--root=${dir}`, `--input=${input}`], { encoding: 'utf-8' });
    return { status: r.status, out: r.stdout + r.stderr };
}

describe('lint:copy (確認のボタンの字)', () => {
    it('1行の confirmDialog に okLabel が無ければ、場所つきで exit 1', () => {
        const r = run({ 'a.js': "const ok = await confirmDialog({ message: '外しますか？', danger: true });\n" });
        expect(r.out).toContain('js/a.js:1 confirmDialog に okLabel');
        expect(r.status).toBe(1);
    });

    it('okLabel があれば exit 0 (複数行・文字列の中の括弧も括弧の対応で読む)', () => {
        const r = run({
            'b.js': [
                'async function f() {',
                '    return confirmDialog({',
                "        message: `「${name}」(見本) を外しますか？ ) (`,",
                "        okLabel: '外す',",
                '    });',
                '}',
            ].join('\n'),
        });
        expect(r.out).toContain('OK: 確認のボタンの字');
        expect(r.status).toBe(0);
    });

    it('複数行で、文字列の中の括弧の後ろにある okLabel が無いことを見逃さない', () => {
        const r = run({
            'c.js': [
                'x;',
                'await confirmDialog({',
                "    message: 'a) b (c',",
                '});',
                "const after = { okLabel: '別の物' };",
            ].join('\n'),
        });
        expect(r.out).toContain('js/c.js:2 confirmDialog に okLabel');
        expect(r.status).toBe(1);
    });

    it('変数を渡すだけの受け渡し・コメント・定義は数えない', () => {
        const r = run({
            'd.js': [
                '// confirmDialog({ message: "コメントの中" })',
                '/* confirmDialog({ message: "ブロックの中" }) */',
                'window.confirmDialog = function confirmDialog({ title = "", okLabel = "OK" } = {}) {};',
                'const r = await window.confirmDialog(dialogOpts);',
                "const s = 'confirmDialog({ message: 1 })';",
            ].join('\n'),
        });
        expect(r.out).toContain('OK: 確認のボタンの字');
        expect(r.status).toBe(0);
    });

    it('画面の文に「OK を押」があれば exit 1 (ボタンの字と食い違う)', () => {
        const r = run({ 'e.js': '' }, ['保存しました', 'ログアウトしますか？\nOK を押すとページを再読み込みします。']);
        expect(r.out).toContain('js/sample.js:2');
        expect(r.out).toContain('「OK を押」');
        expect(r.status).toBe(1);
    });
});
