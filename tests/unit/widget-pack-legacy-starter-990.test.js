// イシュー#990: 前の字の初めの本文を新しい字へ (行ごとに照らす純関数) と、外したメモの一覧に出す本文の頭 (Markdown の記号を外す)
import { describe, it, expect } from 'vitest';
import {
    PINNED_MEMO_STARTER_TEXT, PINNED_MEMO_LEGACY_STARTER_TEXT,
    replaceLegacyPinnedMemoStarter, pinnedMemoPlainHead,
} from '../../plugins-sample/widget-pack/index.js';
import { PINNED_MEMO_STARTER_TEXT as V050_STARTER } from '../fixtures/widget-pack-0.5.0/index.js';

const [OLD1, , OLD3] = PINNED_MEMO_LEGACY_STARTER_TEXT.split('\n');
const [NEW1, , NEW3] = PINNED_MEMO_STARTER_TEXT.split('\n');

describe('replaceLegacyPinnedMemoStarter', () => {
    it('前の字は 0.5.0 の写しの定数と1字も違わない (手で打っていない)', () => {
        expect(PINNED_MEMO_LEGACY_STARTER_TEXT).toBe(V050_STARTER);
        expect(PINNED_MEMO_LEGACY_STARTER_TEXT).not.toBe(PINNED_MEMO_STARTER_TEXT);
    });
    it('全文が前の字 → 全文が新しい字', () => {
        expect(replaceLegacyPinnedMemoStarter(PINNED_MEMO_LEGACY_STARTER_TEXT)).toBe(PINNED_MEMO_STARTER_TEXT);
    });
    it('リンクの行だけ (1行目を本人が消した形) → その行だけ替わる', () => {
        expect(replaceLegacyPinnedMemoStarter(OLD3)).toBe(NEW3);
        expect(replaceLegacyPinnedMemoStarter(`\n\n${OLD3}`)).toBe(`\n\n${NEW3}`);
    });
    it('1行目だけ → 1行目だけ替わる', () => {
        expect(replaceLegacyPinnedMemoStarter(OLD1)).toBe(NEW1);
    });
    it('前後に本人の行 → 本人の行は1字も変わらない', () => {
        const before = `## 買う本\n- 本A  \n${OLD3}\n\n自分の字 ${OLD1}\n末尾`;
        const after = replaceLegacyPinnedMemoStarter(before);
        expect(after).toBe(`## 買う本\n- 本A  \n${NEW3}\n\n自分の字 ${OLD1}\n末尾`);
    });
    it('末尾の空白・全角半角・リンク先が違う行は替えない (元の文字列をそのまま返す)', () => {
        const cases = [
            `${OLD3} `,
            `${OLD1}　`,
            OLD3.replace('(', '（'),
            OLD1.replace('Asayake', 'Ａｓａｙａｋｅ'),
            OLD3.replace('/top', '/me'),
            ` ${OLD3}`,
        ];
        for (const c of cases) expect(replaceLegacyPinnedMemoStarter(c)).toBe(c);
    });
    it('CRLF の行も替え、改行の形は保つ', () => {
        const crlf = PINNED_MEMO_LEGACY_STARTER_TEXT.replace(/\n/g, '\r\n');
        expect(replaceLegacyPinnedMemoStarter(crlf)).toBe(PINNED_MEMO_STARTER_TEXT.replace(/\n/g, '\r\n'));
    });
    it('新しい字は再び替わらない・空や文字列でない値はそのまま', () => {
        expect(replaceLegacyPinnedMemoStarter(PINNED_MEMO_STARTER_TEXT)).toBe(PINNED_MEMO_STARTER_TEXT);
        const once = replaceLegacyPinnedMemoStarter(PINNED_MEMO_LEGACY_STARTER_TEXT);
        expect(replaceLegacyPinnedMemoStarter(once)).toBe(once);
        expect(replaceLegacyPinnedMemoStarter('')).toBe('');
        expect(replaceLegacyPinnedMemoStarter(null)).toBe(null);
    });
});

describe('pinnedMemoPlainHead', () => {
    it('見出しの#・箇条の-・太字の*・リンクは字だけにして1行で40字に切る', () => {
        expect(pinnedMemoPlainHead('## 買う本の候補\n- **本A** を読む\n- [本B](https://example.com/b) も')).toBe('買う本の候補 本A を読む 本B も');
        expect(pinnedMemoPlainHead('> 引用\n1. 一つ目\n* 斜め *字*\n`code` と ![絵](x.png)\n---')).toBe('引用 一つ目 斜め 字 code と 絵');
        const long = `# ${'あ'.repeat(50)}`;
        expect(pinnedMemoPlainHead(long)).toBe(`${'あ'.repeat(40)}…`);
    });
});
