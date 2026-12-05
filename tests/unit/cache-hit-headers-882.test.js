// @vitest-environment node
// イシュー#882: Cache API の写し (HIT) の Cache-Control を、入れた時の値に付け直す。
// zone の Browser Cache TTL (既定4時間=14400) が cache.match() の写しの max-age を書き換えるため、
// HIT のまま返すとブラウザが最長4時間問い合わせなくなる。Worker の fetch を経路どおり通して確かめる。
import { describe, it, expect, beforeEach } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import cdn from '../../cf-worker/bookshelf-cdn.js';
import hub from '../../cf-worker/asayake-hub.js';

const ctx = { waitUntil() {} };
const BODY = '<html>cached page</html>';

// 本番で見えた HIT の写しの形 (max-age=14400 に書き換わった後・Age と CF-Cache-Status 付き)
function rewrittenCopy() {
    return new Response(BODY, {
        headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'public, max-age=14400',
            'Age': '30',
            'CF-Cache-Status': 'HIT',
            'ETag': '"etag"',
            'X-Content-Type-Options': 'nosniff'
        }
    });
}

let matched;
beforeEach(() => {
    matched = [];
    globalThis.caches = {
        default: {
            async match(req) { matched.push(req.url); return rewrittenCopy(); },
            async put() {}
        }
    };
});

// 写しを返したら KV/R2 を読まないので、触ったら落ちる env を渡す
const untouchable = new Proxy({}, { get(_, k) { throw new Error(`HIT なのに env.${String(k)} を読んだ`); } });

async function expectRestamped(res, cacheControl, method) {
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe(cacheControl);
    expect(res.headers.get('Age')).toBe('30');
    expect(res.headers.get('CF-Cache-Status')).toBe('HIT');
    expect(res.headers.get('ETag')).toBe('"etag"');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    if (method === 'HEAD') expect(await res.text()).toBe('');
    else expect(await res.text()).toBe(BODY);
}

describe('#882 HIT の写しの Cache-Control を入れた時の値に付け直す', () => {
    for (const method of ['GET', 'HEAD']) {
        it(`bookshelf-cdn の利用者・記事のページ (${method}) は max-age=60`, async () => {
            for (const path of ['/hahero/', '/hahero/abc123/', '/hahero/abc123/og.png']) {
                const res = await cdn.fetch(new Request(`https://bookshelf.asayake.org${path}`, { method }), untouchable, ctx);
                await expectRestamped(res, 'public, max-age=60', method);
            }
            expect(matched.length).toBe(3);
        });

        it(`bookshelf-cdn の robots.txt / sitemap.xml (${method}) は max-age=3600`, async () => {
            for (const path of ['/robots.txt', '/sitemap.xml']) {
                const res = await cdn.fetch(new Request(`https://bookshelf.asayake.org${path}`, { method }), untouchable, ctx);
                await expectRestamped(res, 'public, max-age=3600', method);
            }
            expect(matched.length).toBe(2);
        });

        it(`hub の /public/<siteId>/ (${method}) は max-age=60`, async () => {
            const res = await hub.fetch(new Request('https://hub.asayake.org/public/site1/', { method }), untouchable, ctx);
            await expectRestamped(res, 'public, max-age=60', method);
            expect(matched.length).toBe(1);
        });
    }
});

// 後から cache.match を足した所で付け直しを通し忘れないための走査 (ファイルごとに数が一致すること)
describe('#882 cf-worker の cache.match( は全部 cachedResponse( を通す', () => {
    const dir = join(dirname(fileURLToPath(import.meta.url)), '../../cf-worker');
    const files = readdirSync(dir).filter((f) => f.endsWith('.js'));
    const count = (src, re) => (src.match(re) || []).length;
    const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

    it('走査の対象に cache.match を持つファイルが在る', () => {
        const withMatch = files.filter((f) => count(strip(readFileSync(join(dir, f), 'utf8')), /\bcache\.match\(/g) > 0);
        expect(withMatch.sort()).toEqual(['asayake-hub.js', 'bookshelf-cdn.js']);
    });

    for (const f of files) {
        it(`${f}: cache.match( の数 = cachedResponse( の使用数`, () => {
            const src = strip(readFileSync(join(dir, f), 'utf8'));
            const matches = count(src, /\b(?:cache|caches\.default)\.match\(/g);
            const uses = count(src, /\bcachedResponse\(/g) - count(src, /function\s+cachedResponse\(/g);
            expect(uses).toBe(matches);
        });
    }
});
