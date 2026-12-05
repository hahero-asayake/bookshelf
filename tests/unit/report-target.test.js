// @vitest-environment node
// 通報の頁の対象の名前を引く口 (cf-worker/report-target.js・イシュー#862)。読むだけ・引けなければ null。
import { describe, it, expect } from 'vitest';
import { lookupReportTarget, REPORT_TITLE_MAX } from '../../cf-worker/report-target.js';

const kv = (m = {}) => ({ async get(k, t) { const v = m[k]; return v == null ? null : (t === 'json' ? v : JSON.stringify(v)); }, async put() { throw new Error('書かない'); } });
// sql と bind の値を控えつつ、決めた行を返す D1 の見本
const db = (rows, log = []) => ({
    prepare(sql) { return { bind(...b) { log.push({ sql, b }); return { async first() { if (rows instanceof Error) throw rows; return /FROM sites/.test(sql) ? rows.site ?? null : rows.profile ?? null; } }; } }; }
});
const PROFILE = 'https://bookshelf.asayake.org/taro/';
const ARTICLE = 'https://bookshelf.asayake.org/taro/6h8aVAy0YP/';

describe('lookupReportTarget', () => {
    it('利用者の頁: KV uname → profiles の active な表示名。uid は返さない', async () => {
        const log = [];
        const r = await lookupReportTarget({ KV: kv({ 'uname:taro': { uid: 'u1' } }), DB: db({ profile: { display_name: ' ハヘロ ' } }, log) }, PROFILE, 'profile');
        expect(r).toEqual({ owner: 'ハヘロ' });
        expect(log[0].sql).toMatch(/FROM profiles WHERE uid = \?1 AND status = 'active'/);
        expect(log[0].b).toEqual(['u1']);
    });
    it('利用者の頁: 隠した人 (active の行なし)・表示名が空は URL の名前。DB が無くても URL の名前', async () => {
        const K = kv({ 'uname:taro': { uid: 'u1' } });
        expect(await lookupReportTarget({ KV: K, DB: db({ profile: null }) }, PROFILE, 'profile')).toEqual({ owner: 'taro' });
        expect(await lookupReportTarget({ KV: K, DB: db({ profile: { display_name: '' } }) }, PROFILE, 'profile')).toEqual({ owner: 'taro' });
        expect(await lookupReportTarget({ KV: K }, PROFILE, 'profile')).toEqual({ owner: 'taro' });
    });
    it('利用者の頁: KV に無い・墓標・uid 無しは null', async () => {
        expect(await lookupReportTarget({ KV: kv(), DB: db({}) }, PROFILE, 'profile')).toBeNull();
        expect(await lookupReportTarget({ KV: kv({ 'uname:taro': { tombstone: true } }), DB: db({}) }, PROFILE, 'profile')).toBeNull();
        expect(await lookupReportTarget({ KV: kv({ 'uname:taro': { movedTo: 'jiro' } }), DB: db({}) }, PROFILE, 'profile')).toBeNull();
    });
    it('記事: sites (url 一致・active) の題と、active な profiles の表示名を1回で引く', async () => {
        const log = [];
        expect(await lookupReportTarget({ DB: db({ site: { title: '冬に読む本', author_name: 'ハヘロ' } }, log) }, ARTICLE, 'article')).toEqual({ title: '冬に読む本', owner: 'ハヘロ' });
        expect(log).toHaveLength(1);
        expect(log[0].sql).toMatch(/LEFT JOIN profiles p ON p\.uid = s\.uid AND p\.status = 'active' WHERE s\.url = \?1 AND s\.status = 'active'/);
        expect(log[0].b).toEqual([ARTICLE]);
    });
    it('記事: 隠した人 (author_name null) は URL の名前・題が空は title null・長い題は80字で切る・索引に無ければ null', async () => {
        expect(await lookupReportTarget({ DB: db({ site: { title: 'T', author_name: null } }) }, ARTICLE, 'article')).toEqual({ title: 'T', owner: 'taro' });
        expect(await lookupReportTarget({ DB: db({ site: { title: '', author_name: 'A' } }) }, ARTICLE, 'article')).toEqual({ title: null, owner: 'A' });
        const long = 'あ'.repeat(REPORT_TITLE_MAX + 5);
        expect((await lookupReportTarget({ DB: db({ site: { title: long, author_name: 'A' } }) }, ARTICLE, 'article')).title).toBe('あ'.repeat(REPORT_TITLE_MAX) + '…');
        expect(await lookupReportTarget({ DB: db({ site: null }) }, ARTICLE, 'article')).toBeNull();
    });
    it('形の分からない対象は何も読まない・例外は握って null', async () => {
        const log = [];
        expect(await lookupReportTarget({ KV: kv(), DB: db({}, log) }, 'https://example.com/a/', 'other')).toBeNull();
        expect(log).toHaveLength(0);
        expect(await lookupReportTarget({ DB: db(new Error('down')) }, ARTICLE, 'article')).toBeNull();
        expect(await lookupReportTarget({ KV: { async get() { throw new Error('kv'); } } }, PROFILE, 'profile')).toBeNull();
    });
});
