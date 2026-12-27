// og.png (バイナリ) を公開先へ載せる経路 (S5・ADR-098): GitHub adapter / hub adapter の後方互換つき検証。
//  - encoding 未指定 = 従来どおり UTF-8 文字列 (旧アプリ ↔ 新 worker / 新アプリ ↔ 旧 worker の双方で壊さない)
//  - encoding='base64' = バイナリ (受ける側は PNG だけを通す。受ける側の検査はサーバの側に置く)。
// @vitest-environment node
import { describe, it, expect, beforeEach, vi } from 'vitest';

// ---- GitHub adapter ----
globalThis.window = globalThis.window || globalThis;
await import('../../js/storage-adapter.js');
await import('../../js/github-adapter.js');
const GitHubAdapter = globalThis.GitHubAdapter;
await import('../../js/hub-adapter.js');
const HubStorageAdapter = globalThis.HubStorageAdapter;

const PNG = new Uint8Array(3000); PNG.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); PNG[10] = 200; PNG[2999] = 7;
const PNG_B64 = Buffer.from(PNG).toString('base64');

describe('GitHubAdapter.commitBatch: バイナリ (encoding=base64) の透過', () => {
    let bodies;
    beforeEach(() => {
        bodies = [];
        const seq = [
            () => ({ object: { sha: 'r1' } }), () => ({ tree: { sha: 't1' } }),
            null,   // blob (下で本文を記録)
        ];
        globalThis.fetch = vi.fn(async (url, init = {}) => {
            const u = String(url);
            const j = (o) => new Response(JSON.stringify(o), { status: 200 });
            if (u.includes('/git/refs/heads/') && (init.method || 'GET') === 'GET') return j({ object: { sha: 'r1' } });
            if (u.includes('/git/commits/')) return j({ tree: { sha: 't1' } });
            if (u.endsWith('/git/blobs')) { bodies.push(JSON.parse(init.body)); return j({ sha: `blob${bodies.length}` }); }
            if (u.endsWith('/git/trees')) return j({ sha: 'nt' });
            if (u.endsWith('/git/commits')) return j({ sha: 'nc' });
            if (u.includes('/git/refs/heads/')) return j({ object: { sha: 'nc' } });
            throw new Error('unexpected ' + u);
        });
    });

    it('文字列は従来どおり UTF-8→base64、encoding=base64 はそのまま blob (二重エンコードしない)', async () => {
        const a = new GitHubAdapter({ owner: 'o', repo: 'r', branch: 'main', basePath: '', token: 't' });
        a.beginBatch();
        a.addBatchEntry('a/index.html', '<p>日本語</p>');
        a.addBatchEntry('a/og.png', PNG_B64, 'base64');
        await a.commitBatch('m');
        expect(bodies).toHaveLength(2);
        expect(Buffer.from(bodies[0].content, 'base64').toString('utf-8')).toBe('<p>日本語</p>');
        expect(bodies[1].encoding).toBe('base64');
        expect(bodies[1].content).toBe(PNG_B64);
        expect(Buffer.from(bodies[1].content, 'base64').equals(Buffer.from(PNG))).toBe(true);
    });
});

describe('HubStorageAdapter.publishSite: encoding を送る (未指定は従来の形のまま)', () => {
    it('文字列ファイルは { path, content } のまま・og.png だけ encoding=base64 が付く', async () => {
        let sent;
        globalThis.fetch = vi.fn(async (url, init) => { sent = JSON.parse(init.body); return new Response(JSON.stringify({ ok: true }), { status: 200 }); });
        const h = new HubStorageAdapter({ apiBase: 'https://hub.test', getKey: () => 'hk_x' });
        await h.publishSite([{ path: 'a/index.html', content: '<p>x</p>' }, { path: 'a/og.png', content: PNG_B64, encoding: 'base64' }], true, '');
        expect(sent.files[0]).toEqual({ path: 'a/index.html', content: '<p>x</p>' });
        expect(sent.files[1]).toEqual({ path: 'a/og.png', content: PNG_B64, encoding: 'base64' });
    });
});
