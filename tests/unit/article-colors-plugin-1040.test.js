// 公式のプラグイン article-colors (plugins-sample/article-colors) が足す色。
// 切り出す前の一覧 (tests/fixtures/article-colors-1040.json) と、鍵・名前・並びが同じ事を見る (イシュー#1040)。
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi } from 'vitest';
import { activate, COLORS } from '../../plugins-sample/article-colors/index.js';
import '../../js/publish-article-store.js';
import '../../js/publish-article-generator.js';
import '../../js/plugin-api.js';
import '../../js/plugin-loader.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const BEFORE = JSON.parse(read('../fixtures/article-colors-1040.json'));
const EXPECTED = BEFORE.list.filter((x) => x.id !== 'reads-white').map(({ id, label }) => ({ id, label }));
const manifest = JSON.parse(read('../../plugins-sample/article-colors/manifest.json'));

describe('article-colors (#1040)', () => {
    it('12色を、切り出す前と同じ鍵・名前・並びで登録する', () => {
        const reg = vi.fn();
        activate({ registerArticleColor: reg });
        expect(EXPECTED).toHaveLength(12);
        expect(reg.mock.calls.map(([c]) => ({ id: c.id, label: c.label }))).toEqual(EXPECTED);
    });

    it('色見本は、本体が持つ色の表の差し色と同じ', () => {
        expect(COLORS.map((c) => c.swatch)).toEqual(COLORS.map((c) => globalThis.ARTICLE_COLOR_TOKENS[c.id].acc));
    });

    it('口の無い古い版・12色を自分で持つ版 (null が返る) でも落ちない', () => {
        expect(() => activate({})).not.toThrow();
        expect(() => activate({ registerArticleColor: () => null })).not.toThrow();
    });

    it('公式のプラグインとして種まきされ、名前は見た目のシートの案内の字と同じ', () => {
        expect(globalThis.BookshelfPluginLoader.STANDARD_PLUGIN_IDS).toContain('article-colors');
        expect(manifest).toMatchObject({ id: 'article-colors', name: '記事の配色', version: '0.1.0', categories: ['article'] });
        expect(read('../../js/screens/article-editor.js')).toContain(`設定のプラグイン「${manifest.name}」で選べます`);
    });

    it('実物の口に登録すると、札の推定にも「記事」が付き、外すと一覧から消える', () => {
        const api = new globalThis.BookshelfPluginAPI({ books: [], userData: { settings: {}, notes: {} } });
        activate(api.forPlugin('article-colors'));
        expect(api.getArticleThemes('color').map(({ id, label }) => ({ id, label }))).toEqual(EXPECTED);
        expect(api.getPluginContributions('article-colors')).toEqual(['article']);
    });
});
