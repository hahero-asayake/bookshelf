// scripts/verify/_env.mjs の受け取り口 (イシュー#852)。
// 道具は機械の絶対パス・鍵の置き場を書かず、環境変数か引数で受ける。
import { describe, it, expect } from 'vitest';
import { join } from 'node:path';
import { need, wranglerJs, cfToken, outPath, importFromEnv } from '../../scripts/verify/_env.mjs';

describe('scripts/verify/_env.mjs', () => {
    it('need: 未設定なら例外を投げ、文に変数名と説明が出る', () => {
        expect(() => need('BOOKSHELF_X_TEST', '説明の字', {})).toThrow(/BOOKSHELF_X_TEST/);
        expect(() => need('BOOKSHELF_X_TEST', '説明の字', {})).toThrow(/説明の字/);
        expect(() => need('BOOKSHELF_X_TEST', 'x', { BOOKSHELF_X_TEST: '' })).toThrow(/BOOKSHELF_X_TEST/);
    });

    it('need: 設定されていればその値を返す', () => {
        expect(need('BOOKSHELF_X_TEST', 'x', { BOOKSHELF_X_TEST: 'v' })).toBe('v');
    });

    it('wranglerJs: 環境変数 WRANGLER_JS が優先される', () => {
        expect(wranglerJs({ WRANGLER_JS: '/opt/w/wrangler.js' }, '/opt/node/bin/node')).toBe('/opt/w/wrangler.js');
    });

    it('wranglerJs: 既定は動かしている node の置き場からの相対', () => {
        expect(wranglerJs({}, '/opt/node/bin/node'))
            .toBe(join('/opt/node/bin', '../lib/node_modules/wrangler/bin/wrangler.js'));
    });

    it('cfToken: CLOUDFLARE_API_TOKEN が無ければ変数名つきで止まる', () => {
        expect(() => cfToken({})).toThrow(/CLOUDFLARE_API_TOKEN/);
        expect(cfToken({ CLOUDFLARE_API_TOKEN: ' t \n' })).toBe('t');
    });

    it('outPath: 引数が優先・無ければ BOOKSHELF_VERIFY_OUT・どちらも無ければ止まる', () => {
        expect(outPath('a.json', { BOOKSHELF_VERIFY_OUT: 'b.json' })).toBe('a.json');
        expect(outPath(undefined, { BOOKSHELF_VERIFY_OUT: 'b.json' })).toBe('b.json');
        expect(() => outPath(undefined, {})).toThrow(/BOOKSHELF_VERIFY_OUT/);
    });

    it('importFromEnv: 未設定なら読み込まずに変数名つきで止まる', async () => {
        await expect(importFromEnv('BOOKSHELF_WR_LIB', '補助', {})).rejects.toThrow(/BOOKSHELF_WR_LIB/);
    });
});
