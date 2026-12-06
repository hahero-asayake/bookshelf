// イシュー#900: 自分のページの「まだ出ていない変更」を、端末の時刻ではなく内容の指紋で判定する。
// PublicProfile.pageKey({ pubProfile, avatar, themeColor }) は、自分のページに出る物 (名義・自己紹介・リンク・アイコンの版・配色) を
// 正規化して1つの文字列にする。保存先 private/publish/page.json に反映の時の値を置き、開いた時の値と比べる。
// ここでは正規化 (同じ物は同じ値・違う物は別の値) だけを見る。2台で開く経路は tests/e2e/publish-page-state-900.spec.js。
import { describe, it, expect } from 'vitest';

await import('../../js/publish-ogp-image.js');
await import('../../js/public-profile.js');
const { PublicProfile } = globalThis;

const base = () => ({
    name: 'ハヘロ',
    bio: '本を読む人',
    links: [{ kind: 'x', url: 'https://x.com/hahero' }, { kind: 'web', url: 'https://example.com/' }],
    avatarV: '0a1b2c3d',
    color: 'gold-dark'
});
// 入力の形は exporter の _prepare と同じ (pubProfile = _pubProfileForPublish() の形・avatar = { v }・themeColor = loadSiteTheme の値)
const input = (o) => ({
    pubProfile: { publicProfile: { bio: o.bio, links: o.links }, profile: { displayName: o.name } },
    avatar: o.avatarV == null ? o.avatarV : { v: o.avatarV, png: 'x' },
    themeColor: o.color
});
const key = (over = {}) => PublicProfile.pageKey(input({ ...base(), ...over }));

describe('PublicProfile.pageKey (イシュー#900)', () => {
    it('関数があり、文字列を返す', () => {
        expect(typeof PublicProfile.pageKey).toBe('function');
        expect(typeof key()).toBe('string');
        expect(key().length).toBeGreaterThan(0);
    });

    it('同じ入力は同じ値 (呼ぶたびに変わらない・物の作り直しでも同じ)', () => {
        expect(key()).toBe(key());
        expect(PublicProfile.pageKey(input(base()))).toBe(PublicProfile.pageKey(JSON.parse(JSON.stringify(input(base())))));
    });

    it('1字違えば別の値 (名義・自己紹介・リンクの URL・アイコンの版・配色)', () => {
        const k = key();
        expect(key({ name: 'ハヘロ2' })).not.toBe(k);
        expect(key({ bio: '本を読む人。' })).not.toBe(k);
        expect(key({ links: [{ kind: 'x', url: 'https://x.com/hahero2' }, { kind: 'web', url: 'https://example.com/' }] })).not.toBe(k);
        expect(key({ avatarV: '0a1b2c3e' })).not.toBe(k);
        expect(key({ color: 'lime-dark' })).not.toBe(k);
    });

    it('リンクは kind と url だけを見る (他の欄・欄の順は数えない)・並びの順は数える', () => {
        const k = key();
        const extra = base().links.map(l => ({ url: l.url, kind: l.kind, label: 'おまけ', id: 123 }));
        expect(key({ links: extra })).toBe(k);
        expect(key({ links: base().links.slice().reverse() })).not.toBe(k);
        expect(key({ links: base().links.slice(0, 1) })).not.toBe(k);
    });

    it('名義: 空・未設定・null は同じ (どれも名義なし)・空と名義ありは別', () => {
        const a = key({ name: '' });
        expect(key({ name: undefined })).toBe(a);
        expect(key({ name: null })).toBe(a);
        expect(a).not.toBe(key());
    });

    it('アイコン: 無し (空・未設定・null) は同じ・有りとは別・版が違えば別', () => {
        const none = key({ avatarV: '' });
        expect(key({ avatarV: undefined })).toBe(none);
        expect(key({ avatarV: null })).toBe(none);
        expect(none).not.toBe(key());
    });

    it('配色: 空・未設定は同じ・既定でない色の指定とは別', () => {
        const none = key({ color: '' });
        expect(key({ color: undefined })).toBe(none);
        expect(none).not.toBe(key());
    });

    it('自己紹介・リンク: 空と未設定は同じ', () => {
        expect(key({ bio: undefined })).toBe(key({ bio: '' }));
        expect(key({ links: undefined })).toBe(key({ links: [] }));
    });

    it('欄の区切りで別の欄へずれた入力は別の値 (名義と自己紹介の境目)', () => {
        expect(key({ name: 'ab', bio: 'c' })).not.toBe(key({ name: 'a', bio: 'bc' }));
    });

    it('アイコンは版 v だけを見る (画像の中身の文字列は数えない)・版の文字列で渡しても同じ', () => {
        const o = input(base());
        expect(PublicProfile.pageKey({ ...o, avatar: { v: '0a1b2c3d', png: 'yy' } })).toBe(key());
        expect(PublicProfile.pageKey({ ...o, avatar: '0a1b2c3d' })).toBe(key());
    });

    it('pubProfile が null (切り替えで欄が無い) は、名義・自己紹介・リンクが空と同じ', () => {
        const empty = key({ name: '', bio: '', links: [] });
        expect(PublicProfile.pageKey({ pubProfile: null, avatar: { v: '0a1b2c3d' }, themeColor: 'gold-dark' })).toBe(empty);
    });

    it('自己紹介の平文は値に出ない', () => {
        expect(key()).not.toContain('本を読む人');
    });
});
