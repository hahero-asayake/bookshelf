// イシュー#784 step2: OGP の絵 版2 (題 68px・タグ 25px で必ず1行) を chromium と webkit の実フォントで描き、
// 見本ごとにタグの右端・使った字の大きさ・落ちたタグの数・PNG の大きさを表にする。本物の PublishOgpImage.render を呼ぶ。
// 実行: /home/sei/.nvm/versions/node/v24.18.0/bin/node scripts/verify/shot-784-ogp-v2.mjs [出力先]
import { chromium, webkit } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = process.argv[2] || join(ROOT, 'tmp/verify-shots/784');
mkdirSync(OUT, { recursive: true });

const z = (n, c) => c.repeat(n);
const SAMPLES = [
    { name: 'full-10-10-4-3-3', title: 'わたしを構成する10冊', tags: [z(10, '漫'), z(10, '小'), z(4, '本'), z(3, '読'), z(3, '棚')] },
    { name: 'full-6x5', title: 'わたしを構成する10冊', tags: ['エッセイ漫画', '海外長編小説', '児童書と絵本', '料理とくらし', '旅行記ノート'] },
    { name: 'full-10-5-5-5-5', title: 'わたしを構成する10冊', tags: ['ノンフィクション作品', '歴史小説', '科学の読本', '詩と短歌', '思想と哲学'] },
    { name: 'half-60', title: 'Reading list 2026', tags: ['javascript12', 'typescript12', 'webdesign123', 'kindlebooks1', 'programming1'] },
    { name: 'upper-W', title: 'WWWWWWWWWWWWWWWW', tags: Array(5).fill('WWWWWWWWWWWW') },
    { name: 'normal-3', title: '整列を座標で確かめる', tags: ['エッセイ', '漫画', 'kindle'] },
    { name: 'no-tags', title: 'タグのない記事', tags: [] },
    { name: 'title-3lines', title: '2026年に読み返したい、人生を変えた小説・エッセイ・漫画のベスト50冊と、その選び方のすべて〜初心者から上級者まで', tags: ['漫画', '小説'] },
];
const THEME = { layout: 'card', color: 'aqua-white' };
const OPTS = { publisher: 'hahero', siteName: 'AsayakeBookshelf' };

const rows = [];
for (const [bname, type] of [['chromium', chromium], ['webkit', webkit]]) {
    let browser;
    try { browser = await type.launch(); } catch (e) { rows.push({ browser: bname, error: String(e.message || e).split('\n')[0] }); continue; }
    const page = await browser.newPage();
    for (const rel of ['js/ui/escape.js', 'js/publish-article-store.js', 'js/vendor/marked.umd.js', 'js/publish-article-generator.js', 'js/publish-ogp-image.js']) {
        await page.addScriptTag({ path: join(ROOT, rel) });
    }
    for (const s of SAMPLES) {
        const r = await page.evaluate(async ({ s, theme, opts }) => {
            const res = await PublishOgpImage.render({ title: s.title, tags: s.tags }, theme, opts);
            if (!res.ok) return { ok: false, reason: res.reason };
            const pills = res.plan.items.filter(i => i.kind === 'pill');
            return {
                ok: true, base64: res.base64, bytes: res.bytes.length, hash: res.hash,
                tagPx: res.plan.tagPx, shown: res.plan.tags.length, dropped: res.plan.tagsDropped,
                right: pills.length ? Math.max(...pills.map(p => p.x + p.w)) : null,
                rows: new Set(pills.map(p => p.y)).size, titleLines: res.plan.title.lines.length, truncated: res.plan.title.truncated,
            };
        }, { s, theme: THEME, opts: OPTS });
        if (r.ok) {
            const file = join(OUT, `${bname}-${s.name}.png`);
            writeFileSync(file, Buffer.from(r.base64, 'base64'));
            delete r.base64;
        }
        rows.push({ browser: bname, sample: s.name, ...r });
    }
    await browser.close();
}
writeFileSync(join(OUT, 'results.json'), JSON.stringify(rows, null, 2));
const head = '| 端末 | 見本 | 字(px) | 出たタグ | 落ちた | タグの右端 | 段 | 題の行 | PNG(KB) | 200KB未満 |';
const lines = [head, '|---|---|---|---|---|---|---|---|---|---|'];
for (const r of rows) {
    if (r.error) { lines.push(`| ${r.browser} | (起動せず) ${r.error} |||||||||`); continue; }
    if (!r.ok) { lines.push(`| ${r.browser} | ${r.sample} | NG ${r.reason} ||||||||`); continue; }
    lines.push(`| ${r.browser} | ${r.sample} | ${r.tagPx} | ${r.shown} | ${r.dropped} | ${r.right ?? '-'} | ${r.rows} | ${r.titleLines}${r.truncated ? '…' : ''} | ${(r.bytes / 1024).toFixed(1)} | ${r.bytes < 200 * 1024 ? 'はい' : 'いいえ'} |`);
}
writeFileSync(join(OUT, 'results.md'), lines.join('\n') + '\n');
console.log(lines.join('\n'));
