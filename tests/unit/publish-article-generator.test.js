// PublishArticleGenerator: Markdown変換 / 見出しシフト / テーマCSS / データ解決 / プライバシーガード の検証
// (S2 記事モデル生成器, ADR-058・09_公開システム設計 §11.3〜11.6)
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

await import('../../js/ui/escape.js');
await import('../../js/publish-article-store.js');
await import('../../js/vendor/marked.umd.js');
await import('../../js/publish-article-generator.js');
const { PublishArticleGenerator, PublishArticleStore, ARTICLE_HEADING_LEVEL, ARTICLE_COLOR_TOKENS } = globalThis;

function makeState() {
    return {
        library: { books: [
            { asin: 'M1', title: '漫画1', authors: '作者A', productImage: 'http://img/M1.jpg' },
            { asin: 'M2', title: '漫画2', authors: '作者B', productImage: 'http://img/M2.jpg' },
            { asin: 'N1', title: '小説1', authors: '作者C', productImage: '' }
        ]},
        bookshelvesMeta: { bookshelves: [
            { internalId: 'allid', slug: 'all', name: 'すべて', isSpecial: true },
            { internalId: 'mid', slug: 'manga', name: '漫画' }
        ]},
        allBookshelf: { books: ['M1', 'M2', 'N1'] },
        bookshelfFiles: { mid: { books: ['M1', 'M2'] } },
        notes: {
            M1: { memo: '短文メモM1', hasDetailMemo: true },
            M2: { memo: '短文メモM2' },
            N1: {}
        },
        privateSettings: { affiliateId: 'aff-xyz', obsidianVaultName: 'MySecretVault', obsidianSubPath: 'wip/bookshelf', publicDisplayName: 'hahero' }
    };
}

function makeApp(state, detailMemoText = '# なぜ手元に置くか\n\n本文。\n\n## 読み返す場所\n\n中盤。') {
    return {
        storage: {
            loadAll: async () => state,
            readBookMemo: async (asin) => asin === 'M1' ? detailMemoText : null
        }
    };
}

function makeArticle(partial = {}) {
    return {
        id: partial.id || 'art1', slug: partial.slug || 'my-article',
        publicId: partial.publicId !== undefined ? partial.publicId : 'pub-test01',
        title: partial.title || 'わたしを構成する10冊',
        tags: partial.tags || [], blocks: partial.blocks || [],
        theme: partial.theme || { layout: 'book-a-shelf-a', color: 'aqua-white' },
        published: partial.published !== undefined ? partial.published : true,
        createdAt: 1, updatedAt: 2, lastBuiltAt: null,
        ...(partial.adTag !== undefined ? { adTag: partial.adTag } : {})
    };
}

let gen;
beforeEach(() => { gen = new PublishArticleGenerator(makeApp(makeState())); });

describe('markdownToHtml (js/vendor/marked.umd.js 経由・CDN不使用)', () => {
    it('見出し・段落・強調・リストを変換する', () => {
        const html = PublishArticleGenerator.markdownToHtml('# H1\n\n本文**強調**。\n\n- a\n- b');
        expect(html).toContain('<h1>H1</h1>');
        expect(html).toContain('<strong>強調</strong>');
        expect(html).toContain('<li>a</li>');
    });

    it('生 HTML の混入 (<script> 等) はエスケープされ実行可能なマークアップにならない', () => {
        const html = PublishArticleGenerator.markdownToHtml('本文<script>alert(1)</script>');
        expect(html).not.toContain('<script>');
        expect(html).toContain('&lt;script&gt;');
    });

    it('javascript: スキームのリンク/画像は無効化し、http(s)/mailto は許可する', () => {
        const bad = PublishArticleGenerator.markdownToHtml('[click](javascript:alert(1))');
        expect(bad).not.toContain('javascript:');
        expect(bad).not.toContain('<a ');

        const ok = PublishArticleGenerator.markdownToHtml('[click](https://example.com)');
        expect(ok).toContain('href="https://example.com"');
        expect(ok).toContain('rel="nofollow noopener"');

        const badImg = PublishArticleGenerator.markdownToHtml('![x](javascript:alert(1))');
        expect(badImg).not.toContain('<img');
    });

    it('空/空白文字列は空 HTML を返す', () => {
        expect(PublishArticleGenerator.markdownToHtml('')).toBe('');
        expect(PublishArticleGenerator.markdownToHtml('   \n  ')).toBe('');
    });
});

describe('markdownToHtml: 閉じない強調記号のO(n^2)劣化ガード (回帰テスト・イシュー#153)', () => {
    // marked v18.0.9 の emStrong トークナイザーは、閉じない強調記号 (**/__/`) が連続する入力で
    // O(n^2) に劣化する (修正前実測: ローカルで1MB=11019ms)。_makeGuardedTokenizer の安全弁が
    // 効いていれば1MBでも十分高速に完了する。
    //
    // イシュー#520 (#490の続き): 時間の比を直接しきい値判定する方式は、#490(ウォームアップ+K=5回
    // 最小値化)で直した後もCIで再発した(実測3.052→3.3141)。小さいサイズほど1回の変換が数msで
    // 分母が揺れやすく、K回反復・最小値化でも収束しない揺れが残ったため。そこで時間に依存しない
    // 判定(主)と、時間を使うが揺れに強い判定(従)の2本立てに直す(しきい値を上げる・緩める方向の
    // 直しはしない)。
    function repeatToSize(unit, targetBytes) {
        const times = Math.ceil(targetBytes / Buffer.byteLength(unit, 'utf-8'));
        return unit.repeat(times).slice(0, targetBytes);
    }
    const UNCLOSED_MARKS_UNIT = '**閉じない強調 __閉じないアンダー `閉じないコード [閉じないリンク(';
    const SIZES = [131072, 262144, 524288, 1048576]; // 128KB, 256KB, 512KB, 1MB (従テスト用)
    // 主テスト用 (イシュー#731): 32KB, 64KB, 128KB, 256KB (8倍幅・合計480KB)。
    // 主テストは時間で判定しないが、本体は同期の変換なので所要は既定timeout(5000ms)の対象になる。
    // Vitest 2.1.9 は同期テストを何秒かかっても時間切れにできなかった (Promise.race と setTimeout だけ)。
    // Vitest 3.2 以降 (今の 5.1.1) は終了時に上限超えを見て落とす (vitest-dev/vitest#2920)。
    // そのため、旧サイズ (128KB〜1MB・合計約1.9MB・手元約1.5秒) で以前からCIで5秒前後かかっていたのが、
    // 版上げ (ec3bdf4) の後に TestTimeoutError として見えた (CI run #419〜#432 の14本中6本)。
    // 安全弁ONの回数は64KB以上で1400回に頭打ち (32KBは1224回)、OFFはサイズに比例
    // (32KB 1224・64KB 2443・128KB 4885・256KB 9764) するため、このサイズでも下の両方の判定で二乗劣化を検出できる。
    // 1MBの完走は従テスト(下)が見続ける。
    const MAIN_SIZES = [32768, 65536, 131072, 262144];

    it('(主・時間を使わない) 重い探索(emStrongの対応デリミタ探索)への実dispatch回数は、安全弁が効いて入力サイズに関わらず頭打ちになる', async ({ annotate }) => {
        // opts.onHeavyEmStrongCall (イシュー#520で追加・onDegradedと同型の省略可コールバック) は、
        // 安全弁がまだ効いていない間に「重い探索(originalEmStrong)」へ実際にdispatchした回数だけを
        // 数える。安全弁(_EM_STRONG_LDELIM_LIMIT=800)が効いていれば、この回数は入力サイズに関わらず
        // ほぼ一定になる(実測: 128KB〜1MBのいずれも1400回程度・入力が同じ単位の繰り返しのため安全弁
        // が効く位置が先頭付近の同じ場所に揃う)。安全弁を外す(わざと二乗にする)と、サイズにほぼ
        // 正比例して増え続ける(実測: 128KBで4885→1MBで39046)。時間を一切使わないため、CIランナーの
        // 負荷揺れの影響を原理的に受けない(ただし所要は既定timeoutの対象・イシュー#731)。
        const elapsedBySize = [];
        const heavyCallsBySize = MAIN_SIZES.map((size) => {
            const input = repeatToSize(UNCLOSED_MARKS_UNIT, size);
            let heavy = 0;
            const t0 = performance.now();
            const html = PublishArticleGenerator.markdownToHtml(input, { onHeavyEmStrongCall: () => { heavy++; } });
            elapsedBySize.push(Math.round(performance.now() - t0));
            expect(html.length).toBeGreaterThan(0); // 実際に完了すること(旧・1MB8秒未満テストの「動作完了」部分を継承)
            return heavy;
        });
        if (process.env.GITHUB_ACTIONS) {
            // CIでだけ所要を check-run の注記に出す (手元とCIの比を読むため・イシュー#731)
            const total = elapsedBySize.reduce((a, b) => a + b, 0);
            await annotate(`#731 主テストの変換の所要 ${total}ms (上限5000ms) / サイズ別 ${MAIN_SIZES.map((s, i) => `${s / 1024}KB=${elapsedBySize[i]}ms`).join(' ')} / 重い探索の回数 ${heavyCallsBySize.join(',')}`, 'notice');
        }
        for (const heavy of heavyCallsBySize) {
            // 実測(安全弁ON)は64KB以上で1400回・32KBで1224回。安全弁OFFは64KBで2443回・256KBで9764回に
            // 達するため、余裕を持たせた2000でも二乗劣化は確実に検出できる(#520 stepP2・#731実測)。
            expect(heavy).toBeLessThan(2000);
        }
        // サイズを8倍(32KB→256KB)にしても回数がほぼ変わらないこと(安全弁ONは実測1.14倍、
        // O(n^2)ならこの入力では比~8倍前後になる・安全弁OFFは実測7.98倍)。
        const growthRatio = heavyCallsBySize[heavyCallsBySize.length - 1] / Math.max(heavyCallsBySize[0], 1);
        expect(growthRatio).toBeLessThan(2);
    });

    it('(従・時間を使う一般見張り) log(時間)対log(サイズ)の傾きが1.5未満に収まる (O(n)線形なら~1、O(n^2)なら~2)', () => {
        // イシュー#520: 主テスト(heavyCalls)は安全弁という特定の仕組みが効いているかしか見ないため、
        // 「変換のどこかに別の二乗経路が入り込む」一般的な劣化は見張れない。そこで時間ベースの一般
        // 見張りを残すが、1点の比較ではなく4点(128KB/256KB/512KB/1MB)の傾き(最小二乗)で判定する。
        // 各点はK回の中央値を使う(1回の揺れに強い・最小値化よりロバスト)。
        // 実測(イシュー#520 step2・taskset -c 0-3・4プロセス競合下): 安全弁ON=15回で傾き0.953-1.246、
        // 安全弁OFF(わざと二乗)=5回で傾き1.883-2.064。両群の間に0.637の隙間があり重なりは無い。
        const K = 5;
        PublishArticleGenerator.markdownToHtml(repeatToSize(UNCLOSED_MARKS_UNIT, SIZES[0])); // ウォームアップ

        const medianTimes = SIZES.map((size) => {
            const input = repeatToSize(UNCLOSED_MARKS_UNIT, size);
            const times = [];
            for (let k = 0; k < K; k++) {
                const t0 = performance.now();
                PublishArticleGenerator.markdownToHtml(input);
                times.push(Math.max(performance.now() - t0, 0.001));
            }
            times.sort((a, b) => a - b);
            const mid = Math.floor(times.length / 2);
            return times.length % 2 ? times[mid] : (times[mid - 1] + times[mid]) / 2;
        });

        const xs = SIZES.map((s) => Math.log(s));
        const ys = medianTimes.map((t) => Math.log(t));
        const n = xs.length;
        const meanX = xs.reduce((a, b) => a + b, 0) / n;
        const meanY = ys.reduce((a, b) => a + b, 0) / n;
        let num = 0, den = 0;
        for (let i = 0; i < n; i++) { num += (xs[i] - meanX) * (ys[i] - meanY); den += (xs[i] - meanX) ** 2; }
        const slope = num / den;
        // 上限1.5は緩めていない: O(n)なら傾き~1、O(n^2)なら~2になるはずの理論値に対し、実測の
        // 分布間(0.953-1.246 と 1.883-2.064)の中間より線形側に寄せた値(#520 step2実測で根拠あり)。
        expect(slope).toBeLessThan(1.5);
    }, 60000); // K=5×4サイズの反復で所要が伸びるため明示タイムアウト(既定5s→60s)

    it('通常の文章 (強調記号を含まない/低密度) は誤ってフォールバックされず装飾が残る', () => {
        const normalText = '普通の読書メモです。'.repeat(2000); // 20000文字・記号密度0%
        const html = PublishArticleGenerator.markdownToHtml(normalText);
        expect(html).not.toBe(`<p>${PublishArticleGenerator.esc(normalText)}</p>`);

        const withEmphasis = '# 見出し\n\n**重要な部分**を*強調*しつつ`コード`も書く。\n\n'.repeat(50);
        const htmlEmphasis = PublishArticleGenerator.markdownToHtml(withEmphasis);
        expect(htmlEmphasis).toContain('<strong>重要な部分</strong>');
        expect(htmlEmphasis).toContain('<em>強調</em>');
    });

    // 差し戻し対応: 安全弁(_EM_STRONG_LDELIM_LIMIT)が「壊れていないこと」を明示的に固定する。
    // 実測(_local/issue153-step4-ldelim-count.mjs): 実運用相当の長文読書メモ(100章=17200文字、
    // 自然な強調密度)でもLDelimマッチは300回に留まり、上限800回まで2.7倍の余裕がある。
    it('上限(800回)未満まで閉じた強調を含む長文でもdegradedせず、強調が正しくHTML化される', () => {
        let degraded = false;
        const chapterUnit = `## 章

この章では**成長**が描かれる。読んでいて*心に残った*台詞があった。\`引用\`部分も記録する。

`;
        // 100章(実運用相当の長文メモの規模感)でLDelimマッチは実測300回程度(上限800の半分未満)
        const text = chapterUnit.repeat(100);
        const html = PublishArticleGenerator.markdownToHtml(text, { onDegraded: () => { degraded = true; } });
        expect(degraded).toBe(false);
        expect(html).toContain('<strong>成長</strong>');
        expect(html).toContain('<em>心に残った</em>');
        expect(html).toContain('<code>引用</code>');
    });

    it('上限(800回)を超える異常入力ではonDegradedが呼ばれ、console.warnで理由(文字数)を通知する', () => {
        let degraded = false;
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const input = repeatToSize('**閉じない強調 __閉じないアンダー `閉じないコード [閉じないリンク(', 65536);
        PublishArticleGenerator.markdownToHtml(input, { onDegraded: () => { degraded = true; } });
        expect(degraded).toBe(true);
        expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('イシュー#153'));
        warnSpy.mockRestore();
    });
});

describe('shiftHtmlHeadings (§11.5・固定+1ではなく最浅レベルとの差分シフト)', () => {
    it('# 始まりのメモを targetLevel=4 にシフトすると相対関係を保って h4/h5 になる', () => {
        const html = '<h1>導入</h1><p>x</p><h2>詳細</h2>';
        const shifted = PublishArticleGenerator.shiftHtmlHeadings(html, 4);
        expect(shifted).toContain('<h4>導入</h4>');
        expect(shifted).not.toContain('<h2>詳細</h2>'); // h2 は残らない
        expect(shifted).toContain('<h5>詳細</h5>');
    });

    it('## 始まりのメモ (最浅レベル=2) を targetLevel=4 にシフトすると h4/h5 (固定+1なら誤って h3 になるところ)', () => {
        const html = '<h2>導入</h2><h3>詳細</h3>';
        const shifted = PublishArticleGenerator.shiftHtmlHeadings(html, 4);
        expect(shifted).toContain('<h4>導入</h4>');
        expect(shifted).toContain('<h5>詳細</h5>');
    });

    it('h6 を超える場合はクランプして打ち止める', () => {
        const html = '<h1>a</h1><h4>b</h4>'; // 差分 = target(6) - min(1) = +5 → h4+5=h9 → h6 にクランプ
        const shifted = PublishArticleGenerator.shiftHtmlHeadings(html, 6);
        expect(shifted).toContain('<h6>a</h6>');
        expect(shifted).toContain('<h6>b</h6>');
    });

    it('見出しが無ければそのまま返す', () => {
        expect(PublishArticleGenerator.shiftHtmlHeadings('<p>本文のみ</p>', 4)).toBe('<p>本文のみ</p>');
    });

    it('最浅レベルが既に targetLevel と一致するなら変更しない', () => {
        const html = '<h3>x</h3>';
        expect(PublishArticleGenerator.shiftHtmlHeadings(html, 3)).toBe(html);
    });

    it('終了タグも開始タグと同じ分だけシフトする (対応が崩れない)', () => {
        const html = '<h2>x</h2>';
        const shifted = PublishArticleGenerator.shiftHtmlHeadings(html, 4);
        expect(shifted).toBe('<h4>x</h4>');
    });
});

describe('テーマ CSS (レイアウト3テンプレ × 配色12案の直交, §11.3・イシュー#257で確定12案(金/水色/ライム/ローズ×ダーク/白地/補色地)に総入れ替え)', () => {
    const TEMPLATE_LAYOUTS = ['book-a-shelf-a', 'book-c-shelf-c', 'book-c-shelf-d'];
    const ALL_COLORS = [
        'gold-dark', 'gold-white', 'gold-comp',
        'aqua-dark', 'aqua-white', 'aqua-comp',
        'lime-dark', 'lime-white', 'lime-comp',
        'rose-dark', 'rose-white', 'rose-comp'
    ];

    it('配色12案すべてにトークンが定義され、--elev を含む', () => {
        for (const c of ALL_COLORS) {
            expect(ARTICLE_COLOR_TOKENS[c]).toBeTruthy();
            const css = PublishArticleGenerator.colorTokensCss(c);
            expect(css).toContain('--bg:');
            expect(css).toContain('--elev:');
        }
    });

    it('ダーク4案は --elev:none (影が見えないので境界線で分ける)、白地・補色地8案は影つき', () => {
        for (const c of ALL_COLORS) {
            const css = PublishArticleGenerator.colorTokensCss(c);
            if (c.endsWith('-dark')) expect(css, c).toContain('--elev:none');
            else expect(css, c).toContain('--elev:0 2px');
        }
    });

    it('未知の配色値は前からの既定色(ARTICLE_FALLBACK_COLOR=aqua-white)のCSSにフォールバックする (イシュー#1022: 新しい記事の既定とは別)', () => {
        const defaultKey = globalThis.ARTICLE_FALLBACK_COLOR;
        expect(PublishArticleGenerator.colorTokensCss('nope')).toBe(PublishArticleGenerator.colorTokensCss(defaultKey));
    });

    it('未知のレイアウト値は book-a-shelf-a (「書影を大きく」) のCSSにフォールバックする', () => {
        expect(PublishArticleGenerator.layoutCss('nope')).toBe(PublishArticleGenerator.layoutCss('book-a-shelf-a'));
    });

    it('棚C・棚D(book-c-shelf-c/book-c-shelf-d)は grid-template-areas で名前付き配置し、棚A(book-a-shelf-a)はCSS subgridで行内整列する', () => {
        // .bk-cover-link (書影を包む<a>、#233の知見) 単体セレクタではなく .bk .bk-cover-link にスコープ
        // すること (.blk-book 本ブロック内の同名クラスへ配置指定が漏れないよう分離する)。
        for (const layout of ['book-c-shelf-c', 'book-c-shelf-d']) {
            const css = PublishArticleGenerator.layoutCss(layout);
            expect(css).toContain('grid-template-areas');
            expect(css).toMatch(/\.bk \.bk-cover-link\{grid-area:cov/);
        }
        const shelfA = PublishArticleGenerator.layoutCss('book-a-shelf-a');
        expect(shelfA).not.toContain('grid-template-areas');
        expect(shelfA).toContain('grid-template-rows:subgrid');
        expect(shelfA).toMatch(/\.bk \.bk-cover-link\{grid-row:1/);
    });

    it('表紙 (.bk-cover) は配色トークンに従わない (Amazon画像は本ごとに色がバラバラなため配色は表紙以外にのみ効く)', () => {
        // ARTICLE_BASE_CSS 側で .bk-cover の背景は --cov (書影プレースホルダ用の単色固定トークン、
        // イシュー#257でグラデーション廃止・surface値を流用。line流用は②指摘によりsurfaceへ差し戻し
        // =プレースホルダー文字(--sub)とのコントラストAA確保のため) を使い、--bg 等の配色本体トークンには
        // 依存しない。
        for (const c of ALL_COLORS) {
            expect(ARTICLE_COLOR_TOKENS[c].cov, c).not.toBe(ARTICLE_COLOR_TOKENS[c].bg);
            expect(ARTICLE_COLOR_TOKENS[c].cov, c).toBe(ARTICLE_COLOR_TOKENS[c].surface);
        }
    });

    it('書影プレースホルダ (.bk-cover) はグラデーションを使わない (イシュー#257・単色化)', async () => {
        const article = makeArticle({ theme: { layout: 'book-a-shelf-a', color: 'gold-dark' } });
        const r = await gen.build([article]);
        const html = r.files.find(f => f.path === 'pub-test01/index.html').content;
        expect(html).not.toMatch(/linear-gradient/);
        expect(html).toMatch(/\.bk-cover\{[^}]*background:var\(--cov\)/);
    });

    it('本棚グリッド用の grid-area/grid-row は .bk 配下にスコープされ、本ブロック(.blk-book)には漏れない', () => {
        // 完了条件検証で発見したバグ (旧wall/count/cardの頃): セレクタが ".bk-cover"/".bk-title" 単体だと、
        // 本棚グリッド用の grid-area:cov が .blk-book 内の同名クラスにも誤爆し、本ブロックの表紙が
        // 意図しない位置に飛ぶ・タイトル/著者が消えるという壊れ方をしていた。新3テンプレでも同じ不変条件を守る。
        for (const layout of TEMPLATE_LAYOUTS) {
            const css = PublishArticleGenerator.layoutCss(layout);
            for (const cls of ['bk-cover-link', 'bk-title', 'bk-author', 'bk-rating', 'bk-memo', 'bk-detail']) {
                const bare = new RegExp(`[^ .]\\.${cls}\\{`); // ".bk " 抜きの直書きセレクタが残っていないこと
                expect(css, `${layout}: .${cls} が .bk 抜きの単体セレクタで指定されていないこと`).not.toMatch(bare);
            }
        }
    });
});

describe('build(): 文章/本/本棚ブロックの解決とレンダリング', () => {
    it('文章ブロックは Markdown→HTML に変換され、見出しは h2 から始まる (targetLevel=textBlock)', async () => {
        const article = makeArticle({ blocks: [{ id: 'b1', type: 'text', markdown: '# はじめに\n\n本文。' }] });
        const r = await gen.build([article]);
        const html = r.files.find(f => f.path === 'pub-test01/index.html').content;
        expect(html).toContain('<h2>はじめに</h2>');
        expect(ARTICLE_HEADING_LEVEL.textBlock).toBe(2);
    });

    it('本ブロックは表紙/タイトル/著者/短文メモを安定クラス名で出力し、Amazonリンクは書影と書名に付く(ボタン無し、イシュー#251)', async () => {
        const article = makeArticle({ blocks: [{ id: 'b1', type: 'book', asin: 'M1', show: { shortMemo: true, longMemo: false } }] });
        const r = await gen.build([article]);
        const html = r.files.find(f => f.path === 'pub-test01/index.html').content;
        expect(html).toContain('class="bk-cover"');
        expect(html).toContain('class="bk-title"');
        expect(html).toContain('漫画1');
        expect(html).toContain('class="bk-author"');
        expect(html).toContain('作者A');
        expect(html).toContain('class="bk-memo"');
        expect(html).toContain('短文メモM1');
        // Amazonリンクは書影(<a class="bk-cover-link">)と書名(<p class="bk-title"><a>)をクリック。
        // ボタン(.amz)は撤去済み (#233の知見: grid-area/grid-rowは<a>側に移す)。
        expect(html).not.toContain('class="amz"');
        expect(html).toMatch(/<a class="bk-cover-link" href="[^"]*"[^>]*><img class="bk-cover"/);
        expect(html).toMatch(/<p class="bk-title"><a href="[^"]*"[^>]*>漫画1<\/a><\/p>/);
        expect(r.errors).toEqual([]);
    });

    it('本ブロックの長文メモは h4 から始まる見出しシフトが適用される (targetLevel=detailMemo=4)', async () => {
        const article = makeArticle({ blocks: [{ id: 'b1', type: 'book', asin: 'M1', show: { shortMemo: false, longMemo: true } }] });
        const r = await gen.build([article]);
        const html = r.files.find(f => f.path === 'pub-test01/index.html').content;
        expect(html).toContain('<h4>なぜ手元に置くか</h4>');
        expect(html).toContain('<h5>読み返す場所</h5>');
        expect(html).toContain('class="bk-detail"');
        expect(ARTICLE_HEADING_LEVEL.detailMemo).toBe(4);
    });

    it('show.shortMemo=false のときは短文メモを出さない (表示設定の持ち主は本ではなく配置)', async () => {
        const article = makeArticle({ blocks: [{ id: 'b1', type: 'book', asin: 'M1', show: { shortMemo: false, longMemo: false } }] });
        const r = await gen.build([article]);
        const html = r.files.find(f => f.path === 'pub-test01/index.html').content;
        expect(html).not.toContain('短文メモM1');
    });

    // イシュー#238: 本棚ブロックでは長文メモを選べない。ストア側は配置(Placement)の show から
    // longMemo キー自体を落とす (publish-article-store.test.js) が、生成器側も独立に「配置の
    // show.longMemo は無視する」ことを保証する (旧データや直接構築されたブロックで longMemo:true が
    // 混入していても .bk-detail を出さない、という多重の防御)。
    it('本棚配置で show.longMemo=true・長文メモあり(_hasDetail)でも .bk-detail は出ない／本ブロックでは出る', async () => {
        const article = makeArticle({ blocks: [
            { id: 'b1', type: 'shelf', shelfId: 'mid', items: [
                { id: 'p1', blockId: 'b1', asin: 'M1', order: 0, show: { shortMemo: false, rating: false, longMemo: true } }
            ] },
            { id: 'b2', type: 'book', asin: 'M1', show: { shortMemo: false, rating: false, longMemo: true } }
        ] });
        const r = await gen.build([article]);
        const html = r.files.find(f => f.path === 'pub-test01/index.html').content;
        // 本棚タイル・本ブロックの両方に「なぜ手元に置くか」(M1 の長文メモ見出し) が出るのは
        // 本ブロック側だけであること、.bk-detail の出現数が1(本ブロック分のみ)であることの両輪で確認する。
        expect((html.match(/class="bk-detail"/g) || []).length).toBe(1);
        expect((html.match(/なぜ手元に置くか/g) || []).length).toBe(1);
    });

    it('本棚ブロックは複数冊を .shelf > .bk のグリッドで並べる', async () => {
        const article = makeArticle({
            blocks: [{
                id: 'b1', type: 'shelf', shelfId: 'mid',
                items: [
                    { id: 'p1', blockId: 'b1', asin: 'M1', order: 0, show: { shortMemo: false, longMemo: false } },
                    { id: 'p2', blockId: 'b1', asin: 'M2', order: 1, show: { shortMemo: false, longMemo: false } }
                ]
            }]
        });
        const r = await gen.build([article]);
        const html = r.files.find(f => f.path === 'pub-test01/index.html').content;
        expect(html).toContain('class="blk blk-shelf"');
        expect(html).toContain('class="shelf"');
        expect(html).toContain('漫画1');
        expect(html).toContain('漫画2');
    });

    it('shelfId:null (本棚未選択のまま保存された旧データ) でも例外を投げず空の本棚として完走する (回帰テスト・イシュー#155)', async () => {
        const article = makeArticle({
            blocks: [
                { id: 'b1', type: 'shelf', shelfId: null, items: [] },
                { id: 'b2', type: 'text', markdown: 'aa' }
            ]
        });
        const r = await gen.build([article]);
        expect(r.errors).toEqual([]);
        const html = r.files.find(f => f.path === 'pub-test01/index.html').content;
        expect(html).toContain('class="blk blk-shelf"><div class="shelf"></div>');
        expect(html).toContain('<p>aa</p>');
    });

    it('同じ本を1記事内に何度でも配置でき、配置ごとに独立した表示設定が反映される (多重集合・追補1)', async () => {
        const article = makeArticle({
            blocks: [{
                id: 'b1', type: 'shelf', shelfId: 'mid',
                items: [
                    { id: 'p1', blockId: 'b1', asin: 'M1', order: 0, show: { shortMemo: false, longMemo: false } },
                    { id: 'p2', blockId: 'b1', asin: 'M1', order: 1, show: { shortMemo: true, longMemo: false } }
                ]
            }]
        });
        const r = await gen.build([article]);
        const html = r.files.find(f => f.path === 'pub-test01/index.html').content;
        // M1 のタイトルが2回出現し (2つの配置)、片方だけ短文メモが出る
        expect((html.match(/漫画1/g) || []).length).toBeGreaterThanOrEqual(2);
        expect(html).toContain('短文メモM1');
    });

    it('書影が無い本はタイトル入りのプレースホルダを出す (穴あきにしない)', async () => {
        const article = makeArticle({ blocks: [{ id: 'b1', type: 'book', asin: 'N1', show: { shortMemo: false, longMemo: false } }] });
        const r = await gen.build([article]);
        const html = r.files.find(f => f.path === 'pub-test01/index.html').content;
        expect(html).toContain('class="bk-cover cover-ph"');
        expect(html).toContain('小説1');
    });

    it('存在しない asin は静かにスキップする (エラーで全体を落とさない)', async () => {
        const article = makeArticle({ blocks: [{ id: 'b1', type: 'book', asin: 'NOPE', show: { shortMemo: false, longMemo: false } }] });
        const r = await gen.build([article]);
        expect(r.errors).toEqual([]);
        const html = r.files.find(f => f.path === 'pub-test01/index.html').content;
        expect(html).not.toContain('class="blk-book"');
    });
});

describe('長文メモ読込失敗時の扱い (イシュー#134・HubStorageAdapter._fetch にタイムアウトが無く build() が無限に待っていた不具合の修正)', () => {
    function makeAppWithFailingMemo(state) {
        return { storage: { loadAll: async () => state, readBookMemo: async () => { throw new Error('通信がタイムアウトしました (10000ms): https://example.test/data/private/books/x.md'); } } };
    }

    it('既定 (プレビュー相当・haltOnReadFailure 未指定) では読込失敗があっても生成を継続し、その本のメモは空のまま完了する', async () => {
        const localGen = new PublishArticleGenerator(makeAppWithFailingMemo(makeState()));
        const article = makeArticle({ blocks: [{ id: 'b1', type: 'book', asin: 'M1', show: { shortMemo: false, longMemo: true } }] });
        const r = await localGen.build([article]);
        // 生成が完了する (await が返ってくる) こと自体が、無限待ちが解消されたことの検証。
        expect(r.files.find(f => f.path === 'pub-test01/index.html')).toBeTruthy();
        expect(r.articles).toHaveLength(1);
        expect(r.articles[0].memoReadFailed).toBe(true);
        const html = r.files.find(f => f.path === 'pub-test01/index.html').content;
        expect(html).not.toContain('class="bk-detail"');
    });

    it('haltOnReadFailure:true (実publish) では読込失敗した記事を生成対象から外し、理由付きで errors に積む', async () => {
        const localGen = new PublishArticleGenerator(makeAppWithFailingMemo(makeState()));
        const article = makeArticle({ blocks: [{ id: 'b1', type: 'book', asin: 'M1', show: { shortMemo: false, longMemo: true } }] });
        const r = await localGen.build([article], { haltOnReadFailure: true });
        expect(r.articles).toHaveLength(0);
        expect(r.files.find(f => f.path === 'pub-test01/index.html')).toBeUndefined();
        expect(r.errors.some(e => e.includes('長文メモを読めず、pushを止めました'))).toBe(true);
    });

    it('show.longMemo=false の本では読込失敗の影響を受けない (そもそも readBookMemo を呼ばない)', async () => {
        const localGen = new PublishArticleGenerator(makeAppWithFailingMemo(makeState()));
        const article = makeArticle({ blocks: [{ id: 'b1', type: 'book', asin: 'M1', show: { shortMemo: false, longMemo: false } }] });
        const r = await localGen.build([article], { haltOnReadFailure: true });
        expect(r.articles).toHaveLength(1);
        expect(r.articles[0].memoReadFailed).toBe(false);
    });
});

describe('星(評価)描画 (show.rating・イシュー#135・短文/長文メモと同じ配置単位の仕組み)', () => {
    function makeGenWithRating(rating) {
        const state = makeState();
        state.notes.M1 = { ...state.notes.M1, rating };
        return new PublishArticleGenerator(makeApp(state));
    }

    it('show.rating=true かつ評価ありの本は ★★★☆☆ 形式で塗り分けて出す (評価3なら★3+☆2)', async () => {
        const g = makeGenWithRating(3);
        const article = makeArticle({ blocks: [{ id: 'b1', type: 'book', asin: 'M1', show: { shortMemo: false, longMemo: false, rating: true } }] });
        const r = await g.build([article]);
        const html = r.files.find(f => f.path === 'pub-test01/index.html').content;
        expect(html).toContain('class="bk-rating"');
        expect(html).toContain('aria-label="評価 3/5"');
        expect(html).toContain('<span class="bk-star-filled">★︎★︎★︎</span>');
        expect(html).toContain('<span class="bk-star-empty">☆︎☆︎</span>');
        expect(r.errors).toEqual([]);
    });

    it('星文字自体は aria-hidden で隠し、数値は aria-label でだけ伝える (5個読み上げさせない)', async () => {
        const g = makeGenWithRating(4);
        const article = makeArticle({ blocks: [{ id: 'b1', type: 'book', asin: 'M1', show: { shortMemo: false, longMemo: false, rating: true } }] });
        const r = await g.build([article]);
        const html = r.files.find(f => f.path === 'pub-test01/index.html').content;
        expect(html).toMatch(/<p class="bk-rating" aria-label="評価 4\/5"><span aria-hidden="true">/);
    });

    it('show.rating=false のときは評価があっても星を出さない (表示設定の持ち主は配置)', async () => {
        const g = makeGenWithRating(5);
        const article = makeArticle({ blocks: [{ id: 'b1', type: 'book', asin: 'M1', show: { shortMemo: false, longMemo: false, rating: false } }] });
        const r = await g.build([article]);
        const html = r.files.find(f => f.path === 'pub-test01/index.html').content;
        expect(html).not.toContain('class="bk-rating"');
    });

    it('未評価本 (rating 未設定) は show.rating=true でも何も描画しない (評価0と未評価を区別・②承認済み)', async () => {
        const article = makeArticle({ blocks: [{ id: 'b1', type: 'book', asin: 'N1', show: { shortMemo: false, longMemo: false, rating: true } }] });
        const r = await gen.build([article]);
        const html = r.files.find(f => f.path === 'pub-test01/index.html').content;
        expect(html).not.toContain('class="bk-rating"');
    });

    it('本棚ブロックの配置単位でも同じ経路で星が出る (多重集合でも配置ごとに独立)', async () => {
        const g = makeGenWithRating(2);
        const article = makeArticle({
            blocks: [{
                id: 'b1', type: 'shelf', shelfId: 'mid',
                items: [
                    { id: 'p1', blockId: 'b1', asin: 'M1', order: 0, show: { shortMemo: false, longMemo: false, rating: true } },
                    { id: 'p2', blockId: 'b1', asin: 'M1', order: 1, show: { shortMemo: false, longMemo: false, rating: false } }
                ]
            }]
        });
        const r = await g.build([article]);
        const html = r.files.find(f => f.path === 'pub-test01/index.html').content;
        expect((html.match(/class="bk-rating"/g) || []).length).toBe(1);
        expect(html).toContain('aria-label="評価 2/5"');
    });

    it('色は配色トークンのみ (塗り var(--acc)・空 var(--sub))。直書きの16進色を含まない', async () => {
        const article = makeArticle({ blocks: [] });
        const r = await gen.build([article]);
        const html = r.files.find(f => f.path === 'pub-test01/index.html').content;
        expect(html).toMatch(/\.bk-star-filled\{color:var\(--acc\)\}/);
        expect(html).toMatch(/\.bk-star-empty\{color:var\(--sub\)\}/);
    });
});

describe('公開URLは publicId (S6・ADR-076・09 §11.7: タイトル/slug 変更で URL が変わらないことの担保)', () => {
    it('出力パス・canonical・og:url・index リンクはすべて publicId ベース (slug は使わない)', async () => {
        const article = makeArticle({ slug: 'この-slug-は-url-に出ない', publicId: 'stableid01' });
        const r = await gen.build([article], { siteBaseUrl: 'https://bookshelf.asayake.org/hahero' });
        expect(r.files.some(f => f.path === 'stableid01/index.html')).toBe(true);
        expect(r.files.some(f => f.path.includes('この-slug-は-url-に出ない'))).toBe(false);
        const html = r.files.find(f => f.path === 'stableid01/index.html').content;
        expect(html).toContain('<link rel="canonical" href="https://bookshelf.asayake.org/hahero/stableid01/">');
        expect(html).toContain('<meta property="og:url" content="https://bookshelf.asayake.org/hahero/stableid01/">');
        const idx = r.files.find(f => f.path === 'index.html').content;
        expect(idx).toContain('href="./stableid01/"');
    });

    it('publicId が未発番 (null) の記事はビルド対象から除外され、errors に積まれる (URL 未確定のまま出力しない)', async () => {
        const article = makeArticle({ publicId: null });
        const r = await gen.build([article]);
        expect(r.files.some(f => f.path.endsWith('/index.html') && f.path !== 'index.html')).toBe(false);
        expect(r.articles).toEqual([]);
        expect(r.errors.length).toBe(1);
        expect(r.errors[0]).toMatch(/公開ID/);
    });
});

describe('HTML シェル: テーマ属性 / CSP / タグ / フッター', () => {
    it('ルート要素に data-layout / data-color が記事テーマ通りに設定される', async () => {
        const article = makeArticle({ theme: { layout: 'book-c-shelf-d', color: 'gold-dark' } });
        const r = await gen.build([article]);
        const html = r.files.find(f => f.path === 'pub-test01/index.html').content;
        expect(html).toContain('data-layout="book-c-shelf-d"');
        expect(html).toContain('data-color="gold-dark"');
    });

    it('本棚トップ(index.html)はopts.siteThemeColorで配色を選べる(ADR-144・イシュー#408案A)。記事個別のdata-colorには影響しない', async () => {
        const r = await gen.build([makeArticle({ theme: { color: 'gold-dark' } })], { siteThemeColor: 'rose-comp' });
        const index = r.files.find(f => f.path === 'index.html').content;
        const article = r.files.find(f => f.path === 'pub-test01/index.html').content;
        expect(index).toContain('data-color="rose-comp"');
        expect(article).toContain('data-color="gold-dark"');
    });

    it('siteThemeColor未指定(未設定・プレビュー等)の本棚トップは既定配色になる', async () => {
        const r = await gen.build([makeArticle()], {});
        const index = r.files.find(f => f.path === 'index.html').content;
        expect(index).toContain('data-color="aqua-white"');
    });

    it('CSP は script-src を許可しない (default-src \'none\' で包括的にブロック・§10.7/11.10)', async () => {
        const article = makeArticle();
        const r = await gen.build([article]);
        const html = r.files.find(f => f.path === 'pub-test01/index.html').content;
        expect(html).toContain("default-src 'none'");
        expect(html).not.toMatch(/script-src\s+'unsafe/);
    });

    it('記事の h1 はタイトルのみ (本文中に別の h1 を作らない)', async () => {
        const article = makeArticle({ blocks: [{ id: 'b1', type: 'text', markdown: '# 本文中の見出し' }] });
        const r = await gen.build([article]);
        const html = r.files.find(f => f.path === 'pub-test01/index.html').content;
        const h1Count = (html.match(/<h1>/g) || []).length;
        expect(h1Count).toBe(1);
        expect(html).toContain('<h1>わたしを構成する10冊</h1>');
    });

    it('タグは一覧として出力される', async () => {
        const article = makeArticle({ tags: ['SF', '私を構成する10冊'] });
        const r = await gen.build([article]);
        const html = r.files.find(f => f.path === 'pub-test01/index.html').content;
        expect(html).toContain('class="tags"');
        expect(html).toContain('SF');
        expect(html).toContain('私を構成する10冊');
    });

    // 法務・通報導線 (11_ローンチ実行計画 完了定義#8・WP-B5・イシュー#195)。公開v2 の生成器へ移行した後の
    // 出力そのもの (build().files) を検証する。記事ページも一覧 index.html も同じ _wrapDoc を通るため両方を見る。
    // 2026-09-29 イシュー#232 step3: フッタの旧ドメイン(hahero-asayake.github.io、301でasayake.orgへ
    // 転送される)を現行ドメインへ直した(#225 P12)ため、期待値もPublishArticleGenerator.APP_URLに合わせる。
    const LEGAL_BASE = PublishArticleGenerator.APP_URL;
    const legalHtmls = async (opts) => {
        const r = await gen.build([makeArticle()], opts);
        return [
            ['記事ページ', r.files.find(f => f.path === 'pub-test01/index.html').content],
            ['一覧 index.html', r.files.find(f => f.path === 'index.html').content]
        ];
    };

    it('記事ページと一覧 index.html の両方のフッターに 利用規約 / プライバシーポリシー / このページを通報 が出る', async () => {
        for (const [label, html] of await legalHtmls({})) {
            const legal = html.match(/<p class="pub-legal">([\s\S]*?)<\/p>/);
            expect(legal, `${label}: フッターに .pub-legal がある`).not.toBeNull();
            expect(html.indexOf('<footer class="pub-footer">'), `${label}: .pub-legal は footer 内`).toBeLessThan(html.indexOf('<p class="pub-legal">'));
            expect(legal[1], `${label}: 利用規約`).toContain(`<a href="${LEGAL_BASE}legal/terms.html" target="_blank" rel="noopener">利用規約</a>`);
            expect(legal[1], `${label}: プライバシーポリシー`).toContain(`<a href="${LEGAL_BASE}legal/privacy.html" target="_blank" rel="noopener">プライバシーポリシー</a>`);
            expect(legal[1], `${label}: 通報 (運営宛て mailto)`).toMatch(/<a href="mailto:asayake\.hahero@gmail\.com\?subject=[^"]+">このページを通報<\/a>/);
        }
    });

    it('フッターの法務リンク先 (asayake.org/bookshelf/legal/…) は repo の legal/ に実在する (Pages が main を直配信・301転送先の現行ドメイン)', async () => {
        for (const [label, html] of await legalHtmls({})) {
            const hrefs = [...html.matchAll(/<a href="(https:\/\/asayake\.org\/bookshelf\/legal\/[^"]+)"/g)].map(m => m[1]);
            expect(hrefs.length, `${label}: 法務リンクが2本ある`).toBe(2);
            for (const href of hrefs) {
                const rel = href.slice(LEGAL_BASE.length);
                expect(existsSync(resolve(import.meta.dirname, '../..', rel)), `${label}: ${rel} が repo に実在する`).toBe(true);
            }
        }
    });

    it('ハブ公開の記事ページ・本棚トップ (索引に載る・ADR-099) は「通報」=ハブの通報専用ページ (/report?target=<対象URL>・アプリ(bookshelf側)には遷移しない・イシュー#408) と「連絡先」(mailto) に分かれる。自前公開は従来の mailto のみ', async () => {
        const base = 'https://bookshelf.asayake.org/taro';
        const [[, article], [, index]] = await legalHtmls({ target: 'hub', siteId: 'site1', siteBaseUrl: base });
        const legal = article.match(/<p class="pub-legal">([\s\S]*?)<\/p>/)[1];
        const expectedArticle = `https://bookshelf.asayake.org/report?target=${encodeURIComponent(`${base}/pub-test01/`)}`;
        expect(legal).toContain(`<a href="${expectedArticle}" target="_blank" rel="noopener">通報</a>`);
        expect(legal).toMatch(/<a href="mailto:asayake\.hahero@gmail\.com\?subject=[^"]+">連絡先<\/a>/);
        expect(legal).not.toContain('このページを通報');
        // 本棚トップも同じ通報専用ページへ (対象URLは本棚トップ自身) (#408)
        const indexLegal = index.match(/<p class="pub-legal">([\s\S]*?)<\/p>/)[1];
        const expectedIndex = `https://bookshelf.asayake.org/report?target=${encodeURIComponent(`${base}/`)}`;
        expect(indexLegal).toContain(`<a href="${expectedIndex}" target="_blank" rel="noopener">通報</a>`);
        expect(indexLegal).not.toContain('このページを通報');
        // 自前公開 (GitHub) はハブの審査対象外・通報専用ページが存在しない = 従来どおり mailto のみ
        const [[, ghArticle]] = await legalHtmls({ target: 'github', siteBaseUrl: 'https://example.github.io/my-books/' });
        expect(ghArticle).not.toContain('/report?target=');
        expect(ghArticle).toMatch(/">このページを通報<\/a>/);
    });

    it('通報メールの件名に公開先の識別子 (hub=siteId・GitHub=公開URL) が入り、通報された記事の特定に使える', async () => {
        const subjectOf = (html) => decodeURIComponent(html.match(/mailto:[^?"]+\?subject=([^"]+)"/)[1]);
        for (const [label, html] of await legalHtmls({ target: 'hub', siteId: 'site1' })) {
            expect(subjectOf(html), `hub ${label}`).toBe('[通報] Asayake Reads 公開記事 siteId=site1');
        }
        for (const [label, html] of await legalHtmls({ target: 'github', siteBaseUrl: 'https://example.github.io/my-books/' })) {
            expect(subjectOf(html), `github ${label}`).toBe('[通報] Asayake Reads 公開記事 https://example.github.io/my-books');
        }
    });
});

// 読者→本棚/ハブ/アプリの導線 (イシュー#345 A案→#408「記事全部にリンク不要」で記事側を撤去)。
// 宣伝文言は #344 未決のため仮置き (CTA_TO_* 定数1箇所に集約)。本棚トップは1ユーザー1枚で記事とは役割が
// 違うため、ハブ/topへの導線のみ引き続き残す(②推奨・ハヘロ決裁2026-11-01)。
describe('読者→本棚/ハブ/アプリの導線 (イシュー#345 A案→#408で記事側は撤去)', () => {
    const footerOf = (html) => html.match(/<footer class="pub-footer">([\s\S]*?)<\/footer>/)[1];

    it('記事ページ: siteBaseUrl指定時でもCTA(本棚/アプリへの導線)は出ない(#408)。Powered byは残る', async () => {
        const r = await gen.build([makeArticle()], { target: 'hub', siteId: 'site1', siteBaseUrl: 'https://bookshelf.asayake.org/hahero' });
        const footer = footerOf(r.files.find(f => f.path === 'pub-test01/index.html').content);
        expect(footer).not.toContain('class="pub-cta"');
        expect(footer).not.toContain('さんの本棚をもっと見る');
        expect(footer).toContain('Powered by');
    });

    it('絵文字を使わない (ui-standards: アプリ内の絵文字は全廃)', async () => {
        const r = await gen.build([makeArticle()], { target: 'hub', siteId: 'site1', siteBaseUrl: 'https://bookshelf.asayake.org/hahero' });
        const html = r.files.find(f => f.path === 'pub-test01/index.html').content;
        expect(html).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
    });

    it('本棚トップ(index.html)自身へは「もっと見る」を出さない(自己参照回避)。ハブ公開時のみ /top へのリンクを出す', async () => {
        const r = await gen.build([makeArticle()], { target: 'hub', siteId: 'site1', siteBaseUrl: 'https://bookshelf.asayake.org/hahero' });
        const footer = footerOf(r.files.find(f => f.path === 'index.html').content);
        expect(footer).not.toContain('さんの本棚をもっと見る');
        expect(footer).toContain('<a class="pub-cta-primary" href="https://bookshelf.asayake.org/top" target="_blank" rel="noopener">Asayake Reads で他のユーザーの記事も見る</a>');
        expect(footer).toContain('AsayakeBookshelf で自分の本棚を作る');
    });

    it('自前公開(GitHub)は本棚トップ・記事ページともにCTAを出さない(/topが存在しない・#408で記事側は元々出さない)', async () => {
        const r = await gen.build([makeArticle()], { target: 'github', siteBaseUrl: 'https://example.github.io/my-books' });
        const indexFooter = footerOf(r.files.find(f => f.path === 'index.html').content);
        expect(indexFooter).not.toContain('class="pub-cta"');

        const articleFooter = footerOf(r.files.find(f => f.path === 'pub-test01/index.html').content);
        expect(articleFooter).not.toContain('class="pub-cta"');
    });

    it('siteBaseUrl未指定(プレビュー等)ではCTAを出さずPowered byのみ', async () => {
        const r = await gen.build([makeArticle()], {});
        const footer = footerOf(r.files.find(f => f.path === 'pub-test01/index.html').content);
        expect(footer).not.toContain('class="pub-cta"');
        expect(footer).toContain('Powered by');
    });
});

describe('プラグインの公開スナップショット (opts.publishData, サイト単位の加算スロット・ADR-042)', () => {
    it('footerNote が全記事 + index の所定スロットへ esc 済みで出力される', async () => {
        const article = makeArticle();
        const r = await gen.build([article], { publishData: [{ id: 'publish-credit', footerNote: '<script>x</script> & 手作りの一言' }] });
        const html = r.files.find(f => f.path === 'pub-test01/index.html').content;
        const index = r.files.find(f => f.path === 'index.html').content;
        for (const doc of [html, index]) {
            expect(doc).toContain('class="pub-plugin-note"');
            expect(doc).toContain('&lt;script&gt;x&lt;/script&gt; &amp; 手作りの一言');
            expect(doc).not.toContain('<script>x</script>');
        }
    });

    it('footerNote が無い/空の publishData は何も出力しない', async () => {
        const article = makeArticle();
        const r = await gen.build([article], { publishData: [{ id: 'a' }, { id: 'b', footerNote: '   ' }] });
        const html = r.files.find(f => f.path === 'pub-test01/index.html').content;
        expect(html).not.toContain('pub-plugin-note');
    });

    it('publishData 未指定でも壊れない (空スロット)', async () => {
        const article = makeArticle();
        const r = await gen.build([article]);
        const html = r.files.find(f => f.path === 'pub-test01/index.html').content;
        expect(html).not.toContain('pub-plugin-note');
    });
});

describe('Amazon リンク方式 (旧 PublishGenerator と同じ規約を踏襲, ADR-033/034追補)', () => {
    it('GitHub 公開は自分のタグを焼き込み、広告ラベルが出る', async () => {
        const article = makeArticle({ blocks: [{ id: 'b1', type: 'book', asin: 'M1', show: { shortMemo: false, longMemo: false } }] });
        const r = await gen.build([article], { target: 'github' });
        const html = r.files.find(f => f.path === 'pub-test01/index.html').content;
        expect(html).toContain('tag=aff-xyz');
        expect(html).toContain('class="pub-ad-top"');
    });

    it('ハブ公開は /go リダイレクタ経由でタグを焼き込まない', async () => {
        const article = makeArticle({ blocks: [{ id: 'b1', type: 'book', asin: 'M1', show: { shortMemo: false, longMemo: false } }] });
        const r = await gen.build([article], { target: 'hub', siteId: 'site1' });
        const html = r.files.find(f => f.path === 'pub-test01/index.html').content;
        expect(html).toContain('/go/site1/');
        expect(html).not.toContain('tag=aff-xyz');
        expect(r.ownTag).toBe('aff-xyz');
    });

    it('記事ごとの adTag=none は allowAdTagNone のときだけ効き、タグ無しリンク・広告ラベル無しになる (イシュー#230)', async () => {
        const blocks = [{ id: 'b1', type: 'book', asin: 'M1', show: { shortMemo: false, longMemo: false } }];
        const page = (r) => r.files.find(f => f.path === 'pub-test01/index.html').content;
        // GitHub / Plus (exporter が allowAdTagNone=true を渡す): 付けない
        const gh = page(await gen.build([makeArticle({ blocks, adTag: 'none' })], { target: 'github', allowAdTagNone: true }));
        expect(gh).not.toContain('tag=aff-xyz');
        expect(gh).not.toContain('class="pub-ad-top"');
        const hubPlus = page(await gen.build([makeArticle({ blocks, adTag: 'none' })], { target: 'hub', siteId: 'site1', allowAdTagNone: true }));
        expect(hubPlus).not.toContain('/go/site1/');
        expect(hubPlus).not.toContain('class="pub-ad-top"');
        // ハブ×Free (allowAdTagNone=false): 記事に none が残っていても運営タグ経路 (/go) のまま
        const hubFree = page(await gen.build([makeArticle({ blocks, adTag: 'none' })], { target: 'hub', siteId: 'site1' }));
        expect(hubFree).toContain('/go/site1/');
        expect(hubFree).toContain('class="pub-ad-top"');
        // own は従来どおり
        const own = page(await gen.build([makeArticle({ blocks, adTag: 'own' })], { target: 'github', allowAdTagNone: true }));
        expect(own).toContain('tag=aff-xyz');
    });

    it('本が0件の記事には広告ラベルを出さない', async () => {
        const article = makeArticle({ blocks: [{ id: 'b1', type: 'text', markdown: '本文のみ' }] });
        const r = await gen.build([article], { target: 'github' });
        const html = r.files.find(f => f.path === 'pub-test01/index.html').content;
        expect(html).not.toContain('class="pub-ad-top"');
    });
});

describe('プライバシーガード (_detectLeak, 旧 PublishGenerator と同ロジック)', () => {
    it('obsidianSubPath 等の私的パスが出力に混入していれば検出する', async () => {
        const article = makeArticle();
        const r = await gen.build([article]);
        expect(r.leak).toEqual([]); // 通常は混入しない

        // 意図的に private path を本文へ紛れ込ませて検出できることを確認
        const leaked = gen._detectLeak(
            [{ path: 'x/index.html', content: '<p>wip/bookshelf の話</p>' }],
            makeState()
        );
        expect(leaked.length).toBeGreaterThan(0);
    });
});

describe('公開出力に Kindle 取込のステータス系フィールドが載らない (イシュー#41)', () => {
    it('originType/statusFromPlatformSearch/lendingType/lendingStatus は _resolveBookData の whitelist に無い', () => {
        const state = makeState();
        state.library.books[0].originType = 'Ku';
        state.library.books[0].statusFromPlatformSearch = 'Revoked';
        state.library.books[0].lendingType = 'KU';
        state.library.books[0].lendingStatus = 'Terminated';
        const resolved = gen._resolveBookData('M1', new Map(state.library.books.map(b => [b.asin, b])), state, {});
        expect(resolved).not.toHaveProperty('originType');
        expect(resolved).not.toHaveProperty('statusFromPlatformSearch');
        expect(resolved).not.toHaveProperty('lendingType');
        expect(resolved).not.toHaveProperty('lendingStatus');
    });

    it('本ブロックの HTML 出力にも Amazon の生値文字列が混入しない', async () => {
        const state = makeState();
        state.library.books[0].originType = 'Ku';
        state.library.books[0].statusFromPlatformSearch = 'Revoked';
        state.library.books[0].lendingStatus = 'Terminated';
        const localGen = new PublishArticleGenerator(makeApp(state));
        const article = makeArticle({ blocks: [{ id: 'b1', type: 'book', asin: 'M1', show: { shortMemo: false, longMemo: false } }] });
        const r = await localGen.build([article]);
        const html = r.files.find(f => f.path === 'pub-test01/index.html').content;
        expect(html).not.toContain('Revoked');
        expect(html).not.toContain('Terminated');
    });
});

describe('index.html (記事一覧)', () => {
    it('公開記事へのリンク一覧を生成する (URL は publicId・slug はタイトル変更に追従するのでURLに使わない)', async () => {
        const a1 = makeArticle({ id: 'a1', slug: 'aaa', publicId: 'pubaaa001', title: '記事A' });
        const a2 = makeArticle({ id: 'a2', slug: 'bbb', publicId: 'pubbbb002', title: '記事B' });
        const r = await gen.build([a1, a2]);
        const idx = r.files.find(f => f.path === 'index.html').content;
        expect(idx).toContain('href="./pubaaa001/"');
        expect(idx).toContain('記事A');
        expect(idx).toContain('href="./pubbbb002/"');
        expect(idx).toContain('記事B');
        expect(idx).not.toContain('href="./aaa/"');
    });
});

describe('opts.onProgress (長文メモ読込の進捗通知, イシュー#143・段階通知はイシュー#153・fetch3分割/ブロック単位はイシュー#156)', () => {
    it('長文メモ表示ブロックが1件なら reading(report0) → reading(fetch-start) → reading(report1) → rendering(report→helpers→block-start/done→yield) → assembling の順に呼ばれる (イシュー#161: helpers-start/ready・yield-start/doneを新設)', async () => {
        const article = makeArticle({ blocks: [
            { type: 'book', asin: 'M1', show: { longMemo: true, shortMemo: false, rating: false } }
        ] });
        const calls = [];
        await gen.build([article], { onProgress: (p) => calls.push({ ...p }) });
        expect(calls).toEqual([
            { stage: 'reading', done: 0, total: 1 },
            { stage: 'reading', done: 0, total: 1, phase: 'fetch-start', asin: 'M1', adapterKind: '不明' },
            { stage: 'reading', done: 1, total: 1 },
            { stage: 'rendering', done: 0, total: 0 },
            { stage: 'rendering', done: 0, total: 0, phase: 'helpers-start' },
            { stage: 'rendering', done: 0, total: 0, phase: 'helpers-ready' },
            { stage: 'rendering', done: 0, total: 0, phase: 'block-start', blockIndex: 0, blockType: 'book' },
            { stage: 'rendering', done: 0, total: 0, phase: 'block-done', blockIndex: 0, blockType: 'book' },
            { stage: 'rendering', done: 0, total: 0, phase: 'yield-start', blockIndex: 0, blockType: 'book' },
            // イシュー#405: resumedByはtimeout/messageChannelのPromise.raceの結果であり、どちらが先に
            // 解決するかは環境依存で当てにならない(js/publish-article-generator.js #163のコメント参照。
            // Node.js/vitestでは常にmessageChannelが優勢だが実ブラウザでは逆転することを実測済み)。
            // 他のyield-done検証(922行目付近)と同じく、値そのものではなく記録されることだけを見る。
            { stage: 'rendering', done: 0, total: 0, phase: 'yield-done', blockIndex: 0, blockType: 'book', resumedBy: expect.stringMatching(/^(timeout|messageChannel)$/) },
            { stage: 'assembling', done: 0, total: 0 }
        ]);
    });

    it('長文メモ表示ブロックが無くても rendering/assembling は通知される (読込対象が無いだけ)', async () => {
        const article = makeArticle({ blocks: [
            { type: 'text', markdown: '本文のみ' }
        ] });
        const calls = [];
        await gen.build([article], { onProgress: (p) => calls.push({ ...p }) });
        expect(calls).toEqual([
            { stage: 'rendering', done: 0, total: 0 },
            { stage: 'rendering', done: 0, total: 0, phase: 'helpers-start' },
            { stage: 'rendering', done: 0, total: 0, phase: 'helpers-ready' },
            { stage: 'rendering', done: 0, total: 0, phase: 'block-start', blockIndex: 0, blockType: 'text' },
            { stage: 'rendering', done: 0, total: 0, phase: 'block-done', blockIndex: 0, blockType: 'text' },
            { stage: 'rendering', done: 0, total: 0, phase: 'yield-start', blockIndex: 0, blockType: 'text' },
            // イシュー#405: 上の注記と同じ理由でresumedByの値は環境依存(timeout/messageChannelいずれでもよい)。
            { stage: 'rendering', done: 0, total: 0, phase: 'yield-done', blockIndex: 0, blockType: 'text', resumedBy: expect.stringMatching(/^(timeout|messageChannel)$/) },
            { stage: 'assembling', done: 0, total: 0 }
        ]);
    });

    it('複数冊 (shelf内訳含む) なら reading段階の done(report分)が単調増加し、fetch-startがasin付きで冊ごとに挟まる', async () => {
        // 本棚ブロックの配置は長文メモを選べない (イシュー#238) ため reading (長文メモ読込) の対象には
        // 決してならない。shelf ブロックはここでは shelf-item-done 等の rendering sub-phase 検証用に残し
        // (itemsTotal=2)、reading の複数冊 (done 0→1→2) は本ブロック2つ (M1・M2) で作る。
        const article = makeArticle({ blocks: [
            { type: 'shelf', items: [
                { asin: 'M1', show: { shortMemo: false, rating: false } },
                { asin: 'N1', show: { shortMemo: false, rating: false } }
            ] },
            { type: 'book', asin: 'M1', show: { longMemo: true, shortMemo: false, rating: false } },
            { type: 'book', asin: 'M2', show: { longMemo: true, shortMemo: false, rating: false } }
        ] });
        // M2 は state.notes に hasDetailMemo が無いため対象外、M1 のみ対象 (total=1) になる想定を
        // 崩さないよう、M2 にも hasDetailMemo を立てた state を明示的に使う。
        const state = makeState();
        state.notes.M2 = { hasDetailMemo: true };
        const app = makeApp(state);
        const g2 = new PublishArticleGenerator(app);
        const calls = [];
        await g2.build([article], { state, onProgress: (p) => calls.push({ ...p }) });
        const readingCalls = calls.filter(c => c.stage === 'reading');
        // report(done)呼び出し (phase無し) だけを抜き出すと、既存どおり done は 0→1→2 と単調増加する。
        const reportCalls = readingCalls.filter(c => !c.phase);
        expect(reportCalls.map(c => c.done)).toEqual([0, 1, 2]);
        expect(reportCalls[0]).toEqual({ stage: 'reading', done: 0, total: 2 });
        expect(reportCalls[reportCalls.length - 1]).toEqual({ stage: 'reading', done: 2, total: 2 });
        // fetch-start は冊ごとに asin つきで1回ずつ挟まる (イシュー#156: 容疑者②の切り分け用)。
        const fetchStartCalls = readingCalls.filter(c => c.phase === 'fetch-start');
        expect(fetchStartCalls.map(c => c.asin)).toEqual(['M1', 'M2']);
        // stageの大枠遷移順序 (reading全部→rendering全部→assembling) が保たれることを確認する。
        // イシュー#161でrendering内のphase種別(helpers-*/shelf-*/yield-*)が増えたため、個数の
        // 完全一致ではなく「reading→rendering→assemblingの並びが崩れていないか」を見る形にする
        // (詳細なphase個数はこのテストの意図ではない・shelf内部のphaseは別途下で検証する)。
        const stages = calls.map(c => c.stage);
        expect(stages[0]).toBe('reading');
        expect(stages[stages.length - 1]).toBe('assembling');
        expect(stages.every((s, i) => i === 0 || s === stages[i - 1] || ['reading', 'rendering', 'assembling'].indexOf(s) >= ['reading', 'rendering', 'assembling'].indexOf(stages[i - 1]))).toBe(true);
        expect(readingCalls.length).toBe(5);
        // イシュー#161: shelfブロック(items 2件)内部のsub-phaseが item 単位で発火することを確認する。
        const shelfItemsStart = calls.find(c => c.phase === 'shelf-items-start');
        const shelfItemDones = calls.filter(c => c.phase === 'shelf-item-done');
        const shelfAssembleDone = calls.find(c => c.phase === 'shelf-assemble-done');
        expect(shelfItemsStart).toEqual({ stage: 'rendering', done: 0, total: 0, phase: 'shelf-items-start', blockIndex: 0, blockType: 'shelf', itemsTotal: 2 });
        expect(shelfItemDones.map(c => c.itemIndex)).toEqual([0, 1]);
        expect(shelfAssembleDone).toEqual({ stage: 'rendering', done: 0, total: 0, phase: 'shelf-assemble-done', blockIndex: 0, blockType: 'shelf', itemsTotal: 2 });
    });

    it('readBookMemo の hooks (onHeaders/onBody) が呼ばれると、reading段階に phase:headers/body-done がasin・adapterKind・elapsedMs付きで追加される (容疑者②=fetchハングの3分割計測, イシュー#156)', async () => {
        const state = makeState();
        const app = {
            storage: {
                loadAll: async () => state,
                // 実アダプタの readText 契約 (path, hooks) を模す: hooks.onHeaders/onBody を実際に呼ぶ。
                adapter: { constructor: { name: 'GitHubAdapter' } },
                readBookMemo: async (asin, title, hooks) => {
                    if (hooks && hooks.onHeaders) hooks.onHeaders();
                    if (hooks && hooks.onBody) hooks.onBody();
                    return asin === 'M1' ? '# メモ' : null;
                }
            }
        };
        const g = new PublishArticleGenerator(app);
        const article = makeArticle({ blocks: [
            { type: 'book', asin: 'M1', show: { longMemo: true, shortMemo: false, rating: false } }
        ] });
        const calls = [];
        await g.build([article], { state, onProgress: (p) => calls.push({ ...p }) });
        const readingCalls = calls.filter(c => c.stage === 'reading');
        expect(readingCalls.map(c => c.phase)).toEqual([undefined, 'fetch-start', 'headers', 'body-done', undefined]);
        const headers = readingCalls.find(c => c.phase === 'headers');
        const bodyDone = readingCalls.find(c => c.phase === 'body-done');
        expect(headers.asin).toBe('M1');
        expect(headers.adapterKind).toBe('GitHub（fetch経由）');
        expect(typeof headers.elapsedMs).toBe('number');
        expect(bodyDone.adapterKind).toBe('GitHub（fetch経由）');
        expect(typeof bodyDone.elapsedMs).toBe('number');
    });

    it('app.storage.adapter が LocalFSAdapter なら adapterKind が「fetchなし」であることを示す (容疑者②の前提=fetch経路かどうかの切り分け, イシュー#156)', async () => {
        const state = makeState();
        const app = {
            storage: {
                loadAll: async () => state,
                adapter: { constructor: { name: 'LocalFSAdapter' } },
                readBookMemo: async (asin) => asin === 'M1' ? '# メモ' : null
            }
        };
        const g = new PublishArticleGenerator(app);
        const article = makeArticle({ blocks: [
            { type: 'book', asin: 'M1', show: { longMemo: true, shortMemo: false, rating: false } }
        ] });
        const calls = [];
        await g.build([article], { state, onProgress: (p) => calls.push({ ...p }) });
        const fetchStart = calls.find(c => c.phase === 'fetch-start');
        expect(fetchStart.adapterKind).toBe('この端末のフォルダ（fetchなし）');
    });

    it('onProgress を渡しても渡さなくても、公開HTML出力は完全一致する (可観測性のための変更が公開物に影響しない)', async () => {
        const article = makeArticle({ blocks: [
            { type: 'book', asin: 'M1', show: { longMemo: true, shortMemo: true, rating: false } }
        ] });
        const without = await gen.build([{ ...article }], { state: makeState() });
        const with_ = await gen.build([{ ...article }], { state: makeState(), onProgress: () => {} });
        expect(JSON.stringify(with_.files)).toBe(JSON.stringify(without.files));
        expect(JSON.stringify(with_.articles)).toBe(JSON.stringify(without.articles));
    });

    it('_renderBlocks はブロックごとにマクロタスクへ yield する (イシュー#160: 保険実装。イシュー#161で _yieldToEventLoop を setTimeout+MessageChannel の Promise.race に二重化したため、外部setTimeoutとの相対順序ではなく(1)マイクロタスク境界を必ず超えること(2)resumedByがtimeout/messageChannelのいずれかで記録される=マクロタスクを経由した直接証拠、の2点で検証する。実測: MessageChannelはNode/jsdom双方でsetTimeout(0)より先に解決するため通常はresumedBy=messageChannelになる)', async () => {
        const article = makeArticle({ blocks: [
            { type: 'text', markdown: 'A' },
            { type: 'text', markdown: 'B' }
        ] });
        const order = [];
        await gen.build([article], { onProgress: (p) => {
            if (p.stage === 'rendering' && p.phase === 'block-done' && p.blockIndex === 0) {
                // block0完了の直後にマイクロタスクを1つ積む。マイクロタスクは常にマクロタスクより
                // 先に処理されるため、_renderBlocksが同期的に次ブロックへ進んでいなければ
                // (=何らかの形でイベントループへ戻っていれば)、これは必ずblock1-startより先に実行される。
                Promise.resolve().then(() => order.push('microtask-after-block0-done'));
            }
            if (p.stage === 'rendering' && p.phase === 'yield-done' && p.blockIndex === 0) {
                order.push(`yield-done:${p.resumedBy}`);
            }
            if (p.stage === 'rendering' && p.phase === 'block-start' && p.blockIndex === 1) {
                order.push('block1-start');
            }
        } });
        expect(order[0]).toBe('microtask-after-block0-done');
        expect(order[1]).toMatch(/^yield-done:(timeout|messageChannel)$/);
        expect(order[2]).toBe('block1-start');
    });
});

describe('opts.onTimerLag (イシュー#163: Promise.raceに負けたsetTimeoutの解決を捨てずに観測し、resumedBy単独では区別できない「タイマー健全」と「タイマー凍結だがMessageChannelに救われた」を遅延値で埋める)', () => {
    it('onTimerLag は onProgress とは別経路で呼ばれ、onProgress 側には timer-lag 系の phase が一切現れない (②指摘: pushTrace/lastProgress を汚さないための設計。timer-lag系がラベル経路に入らないことの一次的な保証はここ)', async () => {
        const article = makeArticle({ blocks: [
            { type: 'text', markdown: 'A' },
            { type: 'text', markdown: 'B' }
        ] });
        const progressCalls = [];
        const timerLagCalls = [];
        const result = await gen.build([article], {
            onProgress: (p) => progressCalls.push({ ...p }),
            onTimerLag: (info) => timerLagCalls.push({ ...info })
        });
        expect(progressCalls.some(c => String(c.phase || '').startsWith('timer-lag'))).toBe(false);
        const summary = timerLagCalls.find(c => c.phase === 'timer-lag-summary');
        expect(summary).toBeTruthy();
        expect(summary.yields).toBe(2);
        expect(typeof summary.buildId).toBe('number');
        // 可観測性のための配線追加が公開HTML出力に影響しないことを既存の同種テスト(onProgress版)と
        // 同じ作法で確認する。
        const without = await gen.build([{ ...article }], { state: makeState() });
        expect(JSON.stringify(result.files)).toBe(JSON.stringify(without.files));
    });

    it('健全時(実タイマー)は timer-lag-summary の overCount が0でmaxLagMsが小さく収まり、閾値超えの個別timer-lagイベントも出ない(「止まっていない」と読める)', async () => {
        const article = makeArticle({ blocks: [
            { type: 'text', markdown: 'A' },
            { type: 'text', markdown: 'B' },
            { type: 'text', markdown: 'C' }
        ] });
        const timerLagCalls = [];
        await gen.build([article], { onTimerLag: (info) => timerLagCalls.push({ ...info }) });
        // summary はループ完了直後の同期スナップショット(末尾ブロック分のsetTimeoutがまだ発火して
        // いないことがある)。実タイマーで少し待ち、遅延発火分の個別イベント有無も含めて確認する。
        await new Promise((resolve) => setTimeout(resolve, 50));
        const summary = timerLagCalls.find(c => c.phase === 'timer-lag-summary');
        expect(summary).toBeTruthy();
        expect(summary.yields).toBe(3);
        expect(summary.overCount).toBe(0);
        expect(summary.maxLagMs).toBeLessThan(1000);
        expect(timerLagCalls.filter(c => c.phase === 'timer-lag').length).toBe(0);
    });

    it('タイマー凍結を人工再現すると timer-lag-summary が fired=0/pending>0 で読み取れる (setTimeoutだけ止め、MessageChannelは実物のままbuildを完走させる=#161の凍結再現と同じ考え方)', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout'] });
        try {
            const article = makeArticle({ blocks: [
                { type: 'text', markdown: 'A' },
                { type: 'text', markdown: 'B' }
            ] });
            const timerLagCalls = [];
            const result = await gen.build([article], { onTimerLag: (info) => timerLagCalls.push({ ...info }) });
            // setTimeoutが一切発火していなくても MessageChannel 側で build 自体は完走すること
            // (#161で二重化した「治る」側の効果・本イシューでは壊さない)。
            expect(result.files.length).toBeGreaterThan(0);
            const summary = timerLagCalls.find(c => c.phase === 'timer-lag-summary');
            expect(summary).toBeTruthy();
            expect(summary.yields).toBe(2);
            expect(summary.fired).toBe(0);
            expect(summary.pending).toBe(2);
            expect(timerLagCalls.filter(c => c.phase === 'timer-lag').length).toBe(0); // 未発火なので個別イベントもまだ無い
        } finally {
            vi.useRealTimers();
        }
    });

    it('buildId は build() 呼び出し(記事1件のレンダリング)ごとに異なる値になる (②指摘3: 集計オブジェクトの混入防止の識別子)', async () => {
        const articleA = makeArticle({ id: 'artA', publicId: 'pubA', blocks: [{ type: 'text', markdown: 'A' }] });
        const articleB = makeArticle({ id: 'artB', publicId: 'pubB', blocks: [{ type: 'text', markdown: 'B' }] });
        const events = [];
        const onTimerLag = (info) => events.push({ ...info });
        await gen.build([articleA], { onTimerLag });
        await gen.build([articleB], { onTimerLag });
        const summaries = events.filter(e => e.phase === 'timer-lag-summary');
        expect(summaries.length).toBe(2);
        expect(summaries[0].buildId).not.toBe(summaries[1].buildId);
    });

    it('build完了後に遅延発火した個別timer-lagイベントも発生元のbuildIdを保ったまま記録され、既にemit済みのsummaryや他buildの集計に混ざらない (②指摘3: 集計オブジェクトの混入防止をbuildをまたいだ遅延発火で固定する)', async () => {
        // fakeTimersでのDate同時フェイクは「setTimeout(0)がスケジュールされた仮想時刻」で発火する
        // sinon準拠の挙動のため、advanceTimersByTimeで進めても発火時点のDate.nowは進まない(実測済み・
        // 60000ms進めてもlagMs=0だった)。実ブラウザのタイマー凍結は「実時間で遅れて発火する」ため、
        // ここは実時間で負け側setTimeoutだけを遅延させ、実際に大きなlagMsを発生させる。
        const realSetTimeout = globalThis.setTimeout;
        globalThis.setTimeout = (fn, ms, ...args) => realSetTimeout(fn, (ms || 0) + 300, ...args);
        try {
            const articleA = makeArticle({ id: 'artA', publicId: 'pubA', blocks: [{ type: 'text', markdown: 'A' }] });
            const articleB = makeArticle({ id: 'artB', publicId: 'pubB', blocks: [{ type: 'text', markdown: 'B' }] });
            const events = [];
            const onTimerLag = (info) => events.push({ ...info });

            // 2つのbuildを完走させる(MessageChannelは変更していないので、setTimeoutが未発火でも
            // build自体はすぐ完走する=#161の「治る」側の効果そのもの)。
            await gen.build([articleA], { onTimerLag });
            await gen.build([articleB], { onTimerLag });

            const summaries = events.filter(e => e.phase === 'timer-lag-summary');
            expect(summaries.length).toBe(2);
            const [summaryA, summaryB] = summaries;
            expect(summaryA.buildId).not.toBe(summaryB.buildId);
            // この時点ではどちらのbuildの負け側setTimeoutも実時間で遅延中のため未発火(pending)。
            expect(summaryA.pending).toBe(1);
            expect(summaryB.pending).toBe(1);

            events.length = 0; // ここから先に発火する個別イベントだけを見る
            await new Promise((resolve) => realSetTimeout(resolve, 400)); // 遅延分(300ms)+余裕を実時間で待つ
            const individuals = events.filter(e => e.phase === 'timer-lag');
            expect(individuals.length).toBe(2); // build A・B それぞれ1件ずつ、混ざらず2件
            const buildIdsOfIndividuals = new Set(individuals.map(e => e.buildId));
            expect(buildIdsOfIndividuals.size).toBe(2);
            expect(buildIdsOfIndividuals.has(summaryA.buildId)).toBe(true);
            expect(buildIdsOfIndividuals.has(summaryB.buildId)).toBe(true);
            // 既にemit済みのsummaryオブジェクト自体は不変(スナップショット)のまま=summaryだけ見れば
            // 判定が付く設計(②指摘3)が、遅延発火後も壊れていないことを確認する。
            expect(summaryA.pending).toBe(1);
            expect(summaryB.pending).toBe(1);
        } finally {
            globalThis.setTimeout = realSetTimeout;
        }
    });
});

describe('一気通貫: 旧 pages.json → 記事モデル移行 → 生成 (完了条件)', () => {
    it('旧公開ページを PublishArticleStore.migrateFromPages で変換し、PublishArticleGenerator.build がそのまま通る', async () => {
        // 実運用に近い形: 旧 pages.json 形式のページ (旧 PublishPageStore.create() が返す形と同じ構造の
        // プレーンオブジェクト。旧ストア自体は公開v2 S3 で撤去済みのためクラスは使わずリテラルで再現する)
        // → 移行関数へ渡す → 新生成器でビルドする、を通しで確認する
        const legacyPage = {
            id: 'legacy1', slug: 'manga-shelf', title: '漫画の本棚', intro: 'よろしくお願いします',
            styleId: 'shelf-sections', styleParams: {}, select: { shelves: ['mid'], books: ['M1'] },
            published: true, createdAt: 1, updatedAt: 1, lastBuiltAt: null
        };
        const legacyStorage = {
            _data: { pages: [legacyPage] },
            async readJSON(path) { return path === 'private/publish/pages.json' ? this._data : null; },
            async writeJSON(path, data) { if (path === 'private/publish/pages.json') this._data = data; }
        };

        // 移行時点の本棚の中身を解決する関数 (呼び出し側=蔵書 state を知っている側が注入する契約)
        const state = makeState();
        const resolveShelfBooks = (shelfKey) => {
            const meta = state.bookshelvesMeta.bookshelves.find(m => m.slug === shelfKey || m.internalId === shelfKey);
            if (!meta) return [];
            const file = state.bookshelfFiles[meta.internalId];
            return (file && file.books) || [];
        };
        const rawPages = (await legacyStorage.readJSON('private/publish/pages.json')).pages;
        const articles = PublishArticleStore.migrateFromPages(rawPages, resolveShelfBooks);
        expect(articles).toHaveLength(1);
        expect(articles[0].slug).toBe(legacyPage.slug);
        expect(articles[0].published).toBe(true);
        expect(articles[0].publicId).toBeNull(); // 移行直後は未発番 (公開の入口 ensurePublicId() で発番する契約)

        // 公開の入口 (PublishArticleStore.ensurePublicId 相当) で発番される publicId を、
        // ここではストア無しでテストしているため直接セットしてから渡す
        articles[0].publicId = 'migrated01';

        // 移行した記事をそのまま生成器へ渡してビルドが通ることを確認する (記事モデルでの生成が通る、が完了条件)
        const r = await gen.build(articles);
        expect(r.errors).toEqual([]);
        const html = r.files.find(f => f.path === `${articles[0].publicId}/index.html`).content;
        expect(html).toContain(legacyPage.title);
        expect(html).toContain('よろしくお願いします'); // intro → 文章ブロックとして引き継がれる
        expect(html).toContain('漫画1'); // select.shelves → 本棚ブロックのスナップショットとして引き継がれる
        expect(html).toContain('漫画2');

        // 非破壊: 旧 pages.json 自体 (legacyStorage 経由) は変更されていない
        const legacyStillThere = await legacyStorage.readJSON('private/publish/pages.json');
        expect(legacyStillThere.pages).toHaveLength(1);
        expect(legacyStillThere.pages[0].id).toBe(legacyPage.id);
    });
});

// イシュー#669: 除外した本は、記事に置いたままでも記事に出さない (library − exclusions・06 の all.json と同じ式)。
// 公開 (exporter) と同じく opts.state を渡さず storage.loadAll() を通す経路で確かめる。
describe('build(): 除外した本は記事に置いたままでも出さない (イシュー#669)', () => {
    function articleWithM1() {
        return makeArticle({ blocks: [
            { id: 'b1', type: 'book', asin: 'M1', show: { shortMemo: true, longMemo: false } },
            { id: 'b2', type: 'shelf', shelfId: 'mid', items: [
                { id: 'p1', blockId: 'b2', asin: 'M1', order: 0, show: { shortMemo: false, rating: false } },
                { id: 'p2', blockId: 'b2', asin: 'M2', order: 1, show: { shortMemo: false, rating: false } }
            ] }
        ] });
    }

    it('loadAll の exclusions にある本は、本ブロックにも本棚ブロックの中にも出さず、冊数にも数えない。記事のデータは書き換えない', async () => {
        const g = new PublishArticleGenerator(makeApp({ ...makeState(), exclusions: { excludedASINs: ['M1'] } }));
        const article = articleWithM1();
        const before = JSON.stringify(article);
        const r = await g.build([article]);
        const html = r.files.find(f => f.path === 'pub-test01/index.html').content;
        expect(html).not.toContain('漫画1');
        expect(html).not.toContain('短文メモM1');
        expect(html).not.toContain('/dp/M1');
        expect(html).toContain('漫画2');
        expect(r.articles[0].books).toBe(1);
        expect(JSON.stringify(article)).toBe(before);
        expect(r.errors).toEqual([]);
    });

    it('exclusions が無い (空の) 時は、今までどおり全部出す', async () => {
        const r = await gen.build([articleWithM1()]);
        const html = r.files.find(f => f.path === 'pub-test01/index.html').content;
        expect(html).toContain('漫画1');
        expect(html).toContain('漫画2');
        expect(r.articles[0].books).toBe(3);
    });
});
