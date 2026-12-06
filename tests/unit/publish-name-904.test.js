// 公開名義の判定の1か所 (イシュー#904): PublicProfile.publishName と、生成器の発行者名 (publisherName) が
// ハブのメール等から名前を作らないこと。生成器は本物 (build) を通し、出力の全ファイルにメールの @ の前が無いことを見る。
import { describe, it, expect, beforeEach, afterEach } from 'vitest';

await import('../../js/ui/escape.js');
await import('../../js/publish-article-store.js');
await import('../../js/vendor/marked.umd.js');
await import('../../js/public-profile.js');
await import('../../js/publish-article-generator.js');
const { PublishArticleGenerator, PublicProfile } = globalThis;

describe('PublicProfile.publishName', () => {
    it('空・未設定・空白だけは空', () => {
        expect(PublicProfile.publishName(undefined)).toBe('');
        expect(PublicProfile.publishName({})).toBe('');
        expect(PublicProfile.publishName({ publicDisplayName: '' })).toBe('');
        expect(PublicProfile.publishName({ publicDisplayName: '   　 ' })).toBe('');
        expect(PublicProfile.publishName({ publicDisplayName: null })).toBe('');
    });
    it('31字以上は空 (保存しない長さ)・30字はそのまま', () => {
        expect(PublicProfile.publishName({ publicDisplayName: 'あ'.repeat(31) })).toBe('');
        expect(PublicProfile.publishName({ publicDisplayName: 'あ'.repeat(30) })).toBe('あ'.repeat(30));
    });
    it('制御文字と改行は落とし、空白はそろえる・制御文字だけなら空', () => {
        expect(PublicProfile.publishName({ publicDisplayName: ' 本\u0007の\n 虫 ' })).toBe('本の 虫');
        expect(PublicProfile.publishName({ publicDisplayName: '\u0000\u0007\r\n' })).toBe('');
    });
    it('文字列でない値は空', () => {
        expect(PublicProfile.publishName({ publicDisplayName: 123 })).toBe('');
    });
});

function makeState(publicDisplayName) {
    return {
        library: { books: [{ asin: 'M1', title: '漫画1', authors: '作者A', productImage: 'http://img/M1.jpg' }] },
        bookshelvesMeta: { bookshelves: [{ internalId: 'allid', slug: 'all', name: 'すべて', isSpecial: true }] },
        allBookshelf: { books: ['M1'] },
        bookshelfFiles: {},
        notes: { M1: { memo: '短文メモ' } },
        privateSettings: publicDisplayName == null ? {} : { publicDisplayName }
    };
}

function makeArticle() {
    return {
        id: 'art1', slug: 'my-article', publicId: 'pub-test01', title: 'わたしの10冊', tags: ['小説'],
        blocks: [{ id: 'b1', type: 'book', asin: 'M1', show: { shortMemo: true, longMemo: false } }],
        theme: { layout: 'book-a-shelf-a', color: 'aqua-white' },
        published: true, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z'
    };
}

async function buildAll(state, target) {
    const app = { storage: { loadAll: async () => state, readBookMemo: async () => null } };
    const gen = new PublishArticleGenerator(app);
    const r = await gen.build([makeArticle()], { target, siteBaseUrl: 'https://bookshelf.example/u/' });
    return r.files.filter(f => typeof f.content === 'string');
}

describe('発行者名はハブのメールから作らない (イシュー#904)', () => {
    const prev = globalThis.SyncConfigManager;
    beforeEach(() => {
        globalThis.SyncConfigManager = { load: () => ({ hub: { email: 'taro@example.com', username: 'taro', key: 'k', apiBase: 'https://hub.example' }, publish: { target: 'hub' } }) };
    });
    afterEach(() => { globalThis.SyncConfigManager = prev; });

    it('名前が空なら publisherName は「マイ本棚」', () => {
        expect(PublishArticleGenerator.publisherName({})).toBe('マイ本棚');
        expect(PublishArticleGenerator.publisherName({ publicDisplayName: '  ' })).toBe('マイ本棚');
        expect(PublishArticleGenerator.publisherName(undefined)).toBe('マイ本棚');
    });

    for (const target of ['hub', 'github']) {
        it(`名前が空の時、build (${target}) の出力の全ファイルにメールの @ の前が無い`, async () => {
            const files = await buildAll(makeState(''), target);
            expect(files.length).toBeGreaterThan(0);
            for (const f of files) {
                expect(f.content, f.path).not.toContain('taro');
                expect(f.content, f.path).not.toContain('example.com');
            }
        });
    }

    it('名前があれば、その名前が出る (メールの @ の前は出ない)', async () => {
        expect(PublishArticleGenerator.publisherName({ publicDisplayName: ' 本の虫 ' })).toBe('本の虫');
        const files = await buildAll(makeState('本の虫'), 'hub');
        const html = files.find(f => f.path === 'pub-test01/index.html').content;
        expect(html).toContain('本の虫');
        for (const f of files) expect(f.content, f.path).not.toContain('taro');
    });
});
