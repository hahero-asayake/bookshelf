// PublishOgpImage: 公開記事の OGP 画像 (og.png) をブラウザ内 Canvas で生成する (S5・ADR-098・09 §11.9)。
//
// 方針:
//  - 自前生成のみ。Amazon の表紙画像は使わない (加工・合成不可, §11.10)。画像は読まない・影なし。
//  - 色はどの記事でも同じ COLORS (イシュー#1067)。記事の配色 (theme.color) は絵に使わない。
//  - 要素はタイトル・タグと、下の段の印だけ。Asayake Reads に置く記事 (opts.logo='reads') は右下にロゴ、
//    それ以外 (自前の GitHub) は左の帯・区切り線・右下のサイト名。色の移り (グラデーション) はロゴの朝日だけ。
//  - ロゴは形 (path) を持って Canvas で描く＝端末の書体に頼らない。記事エディタのテンプレ 3 型 (#211) には依存しない。
//    #211 の結論が出たら layout() だけ差し替える (paint() は描画指示を塗るだけで型を知らない)。
//  - layout(article, theme, opts) → 描画指示 (純データ。Canvas 不要・unit で検証可)
//    paint(ctx2d, plan)          → 描画指示を Canvas へ塗る
//    render(article, theme, opts) → PNG を作って { ok, base64, hash, bytes } か { ok:false, reason } を返す。
//    Canvas が無い環境・日本語グリフが描けない端末・容量超過では ok:false (呼び出し側は画像なしで公開を続ける)。
class PublishOgpImage {
    static get WIDTH() { return 1200; }
    static get HEIGHT() { return 630; }
    static get MAX_BYTES() { return 200 * 1024; }   // og.png は保存容量 (quota) に計上されるため 1 枚の上限を持つ
    static get MAX_TITLE_LINES() { return 3; }
    // タグの上限 (イシュー#784・ハヘロ決裁 2026-11-29)。絵の1行に必ず入る数＝数を書くのはここ1か所。
    // 付ける画面 (書く画面のタグの行・タグを選ぶ画面・公開パネル・まとめて付ける) と layout が同じ数え方 (tagUnits 等) を呼ぶ。
    // store (create・update・2台の合わせ) では弾かない＝上限を超えた今までの記事のタグを消さない。
    static get TAG_LIMITS() { return Object.freeze({ count: 5, each: 10, total: 30 }); }
    static get MAX_TAGS() { return PublishOgpImage.TAG_LIMITS.count; }
    static get LAYOUT_VERSION() { return 5; }        // layout・COLORS・LOGO・LOGO_BOX を変えたら上げる (入力ハッシュが変わり再生成される)
    // 端末ごとに入っている日本語フォントが違う。存在するものが先に当たり、無ければ sans-serif (ブラウザの字形フォールバック)。
    static get FONT_STACK() {
        return '"Hiragino Sans","Hiragino Kaku Gothic ProN","Yu Gothic","Meiryo","Noto Sans CJK JP","Noto Sans JP",sans-serif';
    }
    // 絵の色 (イシュー#1067: 全部の記事で同じ)。sub はサイト名の字だけが使う。
    static get COLORS() { return Object.freeze({ bg: '#f6f5f1', txt: '#1c1c1a', acc: '#0b5c47', sub: '#5f5e58' }); }
    // ロゴの置き場: 右端 right (題とタグの右端と同じ)・下端 bottom・高さ height。幅と左端は形の縦横の比で決まる
    static get LOGO_BOX() { return Object.freeze({ right: 1120, bottom: 598, height: 144 }); }
    // Asayake Reads のロゴ (小さく出す版)。w×h の座標で、墨の端が 0 と w・h に接する。parts は描く順。
    // fill 'sun' = 縦の色の移り (sun の y0→y1)。
    static get LOGO() {
        return {
            w: 408.5, h: 245.87,
            sun: { y0: 0, y1: 135.72, from: '#ef8439', to: '#e0602c' },
            parts: [
                // 朝日 (半円は四分円2つで書く＝弧1つだと計算の誤差で上端がずれる)
                { fill: 'sun', d: 'M137.06 135.72A135.72 135.72 0 0 1 272.78 0A135.72 135.72 0 0 1 408.5 135.72Z' },
                // Asayake
                { fill: '#fff', d: 'M169.52 77.68L176.17 98.29L163.05 98.29ZM174.51 114.61L193.75 114.61L193.75 112.66L189.11 112.18L174.92 70.38L169.7 70.38L155.86 112L150.81 112.66L150.81 114.61L164.29 114.61L164.29 112.66L158.71 112L162.39 100.3L176.76 100.3L180.56 112L174.51 112.66ZM208.12 115.57C216.84 115.57 221.83 111.53 221.83 105.23C221.83 100.6 219.28 97.51 213.1 95.55L209.78 94.49C205.21 93.06 203.84 91.34 203.84 88.96C203.84 85.93 206.22 83.98 210.19 83.98C211.98 83.98 213.34 84.33 214.83 85.04L216.67 91.58L219.69 91.58L220.05 84.51C216.73 82.79 213.88 81.84 210.02 81.84C201.82 81.84 197.25 86.11 197.25 91.93C197.25 96.74 200.4 99.71 205.56 101.31L208.89 102.44C213.64 103.87 214.89 105.65 214.89 108.26C214.89 111.59 212.33 113.43 207.58 113.43C205.5 113.43 203.9 113.07 202.3 112.42L200.69 105.11L197.31 105.11L197.01 112.83C200.4 114.61 203.78 115.57 208.12 115.57ZM251.4 115.51C254.73 115.51 256.87 114.32 258.29 111.47L257.28 110.64C256.21 112.18 255.5 112.6 254.61 112.6C253.3 112.6 252.59 111.76 252.59 108.97L252.59 93.48C252.59 85.28 249.15 81.84 241.25 81.84C232.88 81.84 228.01 85.16 227.24 90.51C227.71 92.29 229.02 93.24 230.86 93.24C232.88 93.24 234.54 91.93 234.78 88.55L235.31 84.21C236.5 83.98 237.51 83.86 238.58 83.86C243.15 83.86 244.81 85.64 244.81 91.99L244.81 95.2L238.28 96.92C229.25 99.47 226.29 102.5 226.29 107.61C226.29 112.6 229.85 115.57 234.84 115.57C239.35 115.57 241.78 113.66 244.99 110.22C245.76 113.55 247.78 115.51 251.4 115.51ZM244.81 108.44C241.9 111.23 240.18 111.94 238.58 111.94C235.67 111.94 233.77 110.16 233.77 106.54C233.77 102.56 235.96 99.89 240.18 98.17C241.37 97.75 243.03 97.22 244.81 96.74ZM279.91 84.51L285.67 85.1L281.63 97.4L277.65 108.44L269.16 85.04L274.09 84.51L274.09 82.79L257.16 82.79L257.16 84.51L260.49 84.87L274.03 117.64C272.19 122.22 270.29 125.3 267.85 127.2L266.96 126.13C265.48 124.41 263.87 123.17 261.79 123.17C259.72 123.17 257.64 124.23 257.28 126.55C257.46 129.16 260.37 130.71 263.46 130.71C268.39 130.71 272.3 127.2 276.11 117.17L288.04 85.04L292.02 84.51L292.02 82.79L279.91 82.79ZM318.44 115.51C321.77 115.51 323.91 114.32 325.33 111.47L324.32 110.64C323.25 112.18 322.54 112.6 321.65 112.6C320.34 112.6 319.63 111.76 319.63 108.97L319.63 93.48C319.63 85.28 316.19 81.84 308.29 81.84C299.92 81.84 295.05 85.16 294.28 90.51C294.75 92.29 296.06 93.24 297.9 93.24C299.92 93.24 301.58 91.93 301.82 88.55L302.35 84.21C303.54 83.98 304.55 83.86 305.62 83.86C310.19 83.86 311.85 85.64 311.85 91.99L311.85 95.2L305.32 96.92C296.29 99.47 293.33 102.5 293.33 107.61C293.33 112.6 296.89 115.57 301.88 115.57C306.39 115.57 308.82 113.66 312.03 110.22C312.8 113.55 314.82 115.51 318.44 115.51ZM311.85 108.44C308.94 111.23 307.22 111.94 305.62 111.94C302.71 111.94 300.81 110.16 300.81 106.54C300.81 102.56 303 99.89 307.22 98.17C308.41 97.75 310.07 97.22 311.85 96.74ZM347.18 84.57L353 85.28L345.94 92.17L340.18 97.87L340.18 75.96L340.41 66.52L339.52 65.98L327.53 68.3L327.53 69.9L332.16 70.2L332.16 100.66L332.04 112.42L327.71 112.83L327.71 114.61L344.39 114.61L344.39 112.83L340.29 112.48C340.23 109.09 340.18 103.81 340.18 100.36L343.44 97.28L352.41 114.61L363.99 114.61L363.99 112.83L359.89 112.48L349.02 92.11L356.5 85.1L362.32 84.57L362.32 82.79L347.18 82.79ZM381.74 115.57C387.62 115.57 392.07 112.89 394.57 108.08L393.5 107.31C391.42 110.1 388.63 111.76 384.41 111.76C378.47 111.76 374.02 107.91 373.78 98.58L394.39 98.58C394.63 97.51 394.74 96.44 394.74 94.96C394.74 87.6 390.05 81.84 381.33 81.84C372.89 81.84 365.35 87.95 365.35 98.64C365.35 109.63 372.12 115.57 381.74 115.57ZM373.78 96.5C374.08 87.78 377.23 83.86 381.03 83.86C384.83 83.86 387.2 86.83 387.2 92.05C387.2 95.26 386.49 96.5 383.94 96.5Z' },
                // R (縁は角丸)
                { fill: '#0b5c47', stroke: 1.5, d: 'M0.75 99.45L21.97 101.1C22.18 121.5 22.18 142.1 22.18 162.71L22.18 173.83C22.18 194.64 22.18 215.04 21.97 235.23L0.75 237.09L0.75 243.27L62.36 243.27L62.36 237.09L40.72 235.23C40.31 215.25 40.31 194.85 40.31 173.01L55.97 173.01C74.31 173.01 79.66 179.19 84.4 196.29L94.71 231.53C96.97 241.21 102.54 245.12 116.34 245.12C123.96 245.12 129.32 244.3 134.06 243.27L134.06 237.09L114.07 235.65L102.54 197.32C98.21 181.46 92.44 173.42 76.57 170.33C102.54 166 115.52 150.55 115.52 132.01C115.52 107.07 96.77 93.27 63.8 93.27L0.75 93.27ZM40.72 100.07L61.12 100.07C86.26 100.07 98 112.23 98 132.21C98 151.37 84.61 166.42 61.53 166.42L40.31 166.42C40.31 141.07 40.31 120.26 40.72 100.07Z' },
                // R の中の目
                { cx: 67.41, cy: 131.27, r: 12.5, fill: '#0b5c47' },
                // eads
                { fill: '#0b5c47', d: 'M169.88 245.23C181.51 245.23 190.2 239.84 195.47 230.66L193.39 228.94C188.73 234.82 182.86 238.13 174.16 238.13C161.31 238.13 152 229.8 151.63 210.58L194.86 210.58C195.35 208.49 195.59 206.17 195.59 203.11C195.59 188.29 186.04 176.78 168.9 176.78C152 176.78 137.06 189.51 137.06 210.94C137.06 233.35 150.65 245.23 169.88 245.23ZM151.75 206.54C152.37 189.39 159.59 180.82 168.41 180.82C177.1 180.82 182.49 187.56 182.49 198.09C182.49 204.09 181.14 206.54 176.37 206.54ZM257.95 245.11C263.95 245.11 267.99 242.78 270.81 237.64L268.85 235.8C266.64 238.62 265.3 239.47 263.34 239.47C260.27 239.47 258.68 237.51 258.68 231.03L258.68 199.68C258.68 183.51 251.7 176.78 236.27 176.78C220.48 176.78 210.81 183.27 208.97 193.8C209.7 197.23 212.15 198.94 215.58 198.94C219.13 198.94 222.07 196.74 222.68 190.86L224.03 182.05C226.85 181.19 229.42 180.82 231.99 180.82C241.54 180.82 245.34 184.49 245.34 197.72L245.34 203.6C240.32 204.94 235.05 206.29 230.64 207.64C213.01 212.66 207.13 218.9 207.13 228.94C207.13 239.23 214.36 245.23 224.4 245.23C233.58 245.23 238.72 241.31 245.58 233.84C246.93 240.94 250.85 245.11 257.95 245.11ZM245.34 229.92C238.6 236.54 234.68 238.25 230.64 238.25C224.4 238.25 220.11 234.58 220.11 226.98C220.11 219.51 224.4 214.13 233.83 210.45C236.89 209.23 241.05 208 245.34 206.9ZM325.94 244.62L348.84 243.27L348.84 239.72L338.8 238.98L338.8 163.8L339.16 144.82L337.33 143.72L314.8 148L314.8 151.31L325.45 151.92L325.45 185.72C320.18 179.47 314.31 176.78 307.57 176.78C291.41 176.78 278.31 190.13 278.31 211.68C278.31 232.13 290.06 245.23 305.86 245.23C313.45 245.23 320.06 242.05 325.33 236.17ZM325.08 232.13C320.8 236.54 316.63 238.25 311.49 238.25C300.96 238.25 293 230.29 293 211.19C293 190.98 301.69 183.51 312.22 183.51C316.75 183.51 320.8 185.23 325.08 189.27ZM381.56 245.23C398.83 245.23 408.5 236.9 408.5 224.9C408.5 215.72 403.36 209.72 390.87 205.56L384.25 203.35C375.07 200.41 371.89 196.98 371.89 191.6C371.89 185.35 376.78 181.07 385.36 181.07C389.15 181.07 392.34 181.8 395.64 183.51L398.83 196.25L404.46 196.25L405.07 182.29C398.46 178.62 392.83 176.78 385.23 176.78C369.19 176.78 360.38 185.23 360.38 196.49C360.38 206.17 366.62 211.8 377.03 215.23L383.64 217.56C393.56 220.62 396.38 224.17 396.38 229.8C396.38 236.78 390.99 240.94 380.7 240.94C376.05 240.94 372.5 240.21 369.19 238.62L366.25 224.54L360.01 224.54L359.64 239.84C366.5 243.27 372.99 245.23 381.56 245.23Z' }
            ]
        };
    }

    // ---- 描画指示 (純関数) ----
    static layout(article, theme, opts = {}) {
        const W = PublishOgpImage.WIDTH, H = PublishOgpImage.HEIGHT;
        const stack = PublishOgpImage.FONT_STACK;
        const colors = PublishOgpImage.COLORS;   // theme・opts.tokens は受けるが絵には使わない (イシュー#1067)
        const measure = typeof opts.measure === 'function' ? opts.measure : PublishOgpImage._estimateWidth;
        // opts.publisher は受けるが絵には使わない (イシュー#896)
        const siteName = PublishOgpImage._oneLine(opts.siteName) || 'AsayakeBookshelf';
        const hasLogo = opts.logo === 'reads';
        const title = PublishOgpImage._oneLine(article && article.title) || '（無題）';
        const rawTags = ((article && article.tags) || []).map(t => PublishOgpImage._oneLine(t)).filter(Boolean);

        const padL = 96, padR = 80, textW = W - padL - padR;
        // 題 (版2・イシュー#784): bold 68px・行送り 90・3 行まで。1 行に全角 15 字。
        const titleFont = `bold 68px ${stack}`;
        const titleLines = PublishOgpImage._wrap(title, titleFont, textW, PublishOgpImage.MAX_TITLE_LINES, measure);

        const items = [];
        items.push({ kind: 'rect', x: 0, y: 0, w: W, h: H, fill: colors.bg });
        if (!hasLogo) items.push({ kind: 'rect', x: 0, y: 0, w: 24, h: H, fill: colors.acc });   // 左の帯 (ロゴの在る絵には付けない)
        // タイトルブロックは「上端〜タグ行の手前」(y=72..360) の縦中央に置く (3 行は y=81・2 行 126・1 行 171)
        const lineH = 90;
        const titleTop = 72 + Math.round((288 - titleLines.lines.length * lineH) / 2);
        titleLines.lines.forEach((line, i) => {
            items.push({ kind: 'text', text: line, x: padL, y: titleTop + i * lineH, font: titleFont, fill: colors.txt });
        });

        // タグ (版2・イシュー#784): 上限 (TAG_LIMITS) の内で先頭から入る分 (tagFit) を「必ず 1 行」に並べる。
        // 字の基準は 25px (全角 30 字・5 個で 1020px ≦ textW 1024)。枠の左右・間・高さは字の大きさに比例 (20/24・14/24・46/24)。
        // 保険: 実際の幅 (measure) が textW を超えたら字を 1px ずつ下げ (下限 20px)、それでも入らなければ末尾から落とす。
        const fitTags = PublishOgpImage.tagFit(rawTags).shown;
        const geom = (px) => ({ padX: Math.round(px * 20 / 24), gap: Math.round(px * 14 / 24), h: Math.round(px * 46 / 24), font: `${px}px ${stack}` });
        // 幅は切り上げ。ただし実フォントの測りの小数のずれ (全角 25px が 25.00009 等) で 1px 増えないよう 0.01 を引いてから切り上げる
        const widths = (px, list) => { const g = geom(px); return list.map(l => Math.ceil(measure(l, g.font) - 0.01) + g.padX * 2); };
        const rowW = (px, list) => { const g = geom(px); return widths(px, list).reduce((a, w) => a + w, 0) + g.gap * Math.max(0, list.length - 1); };
        const TAG_PX = 25, TAG_PX_MIN = 20, TAG_CY = 403;
        let tagPx = TAG_PX;
        let tags = fitTags.slice();
        while (tagPx > TAG_PX_MIN && tags.length && rowW(tagPx, tags) > textW) tagPx--;
        while (tags.length && rowW(tagPx, tags) > textW) tags.pop();
        {
            const g = geom(tagPx);
            const ws = widths(tagPx, tags);
            const y = TAG_CY - g.h / 2;
            let x = padL;
            tags.forEach((label, i) => {
                items.push({ kind: 'pill', x, y, w: ws[i], h: g.h, r: g.h / 2, stroke: colors.acc, lineWidth: 2 });
                // タグ内の文字はピルの縦中央 (フォントの em 箱の中央＝グリフの形に依存しない) に置く
                items.push({ kind: 'text', text: label, x: x + g.padX, y: TAG_CY, font: g.font, fill: colors.txt, baseline: 'middle' });
                x += ws[i] + g.gap;
            });
        }

        // 下の段。名前は描かない (イシュー#896 Q2=外す: 名前は記事と別の部品＝反映で変わるため、絵に焼き込まない)
        if (hasLogo) {
            items.push(...PublishOgpImage._logoItems());
        } else {
            // 区切り線 (acc) + サイト名 (sub)。右端 1120 (=W-padR) に揃う
            items.push({ kind: 'rect', x: padL, y: 500, w: textW, h: 2, fill: colors.acc });
            // 名前は利用者が決められる (イシュー#1065)。線の幅 (textW) を超える時は、タグと同じく字を 1px ずつ下げ (下限 20px)、
            // それでも入らなければ題と同じく末尾を「…」で省略する。入る名前の絵は変わらない＝LAYOUT_VERSION は上げない
            let sitePx = 26;
            while (sitePx > 20 && measure(siteName, `${sitePx}px ${stack}`) > textW) sitePx--;
            const siteFont = `${sitePx}px ${stack}`;
            const siteText = measure(siteName, siteFont) > textW ? PublishOgpImage._wrap(siteName, siteFont, textW, 1, measure).lines[0] : siteName;
            items.push({ kind: 'text', text: siteText, x: padL + textW, y: 572, font: siteFont, fill: colors.sub, align: 'right', baseline: 'alphabetic' });
        }

        // 入力キー = 見た目を決める入力だけ (measure の結果は含めない＝端末が変わっても同じキー)。色は全部の記事で同じなので入れない
        const inputKey = JSON.stringify([PublishOgpImage.LAYOUT_VERSION, title, fitTags, hasLogo ? 'logo:reads' : siteName]);
        return { version: PublishOgpImage.LAYOUT_VERSION, width: W, height: H, colors, items, title: titleLines, tags, tagPx, tagsDropped: fitTags.length - tags.length, inputKey };
    }

    // ロゴの描画指示。x・y は左上、scale は形の座標から絵の px への倍率 (path の stroke も形の座標の太さ)。
    static _logoItems() {
        const { w, h, sun, parts } = PublishOgpImage.LOGO;
        const box = PublishOgpImage.LOGO_BOX;
        const scale = box.height / h;
        const at = { x: box.right - w * scale, y: box.bottom - box.height, scale };   // x は丸めない (右端が題とタグの右端からずれる)
        return parts.map(p => ({ kind: 'path', ...at, ...p, fill: p.fill === 'sun' ? sun : p.fill }));
    }

    // ---- タグの数え方 (純関数・イシュー#784。引数は書き換えない) ----
    // 字数。空白を _oneLine で整えてから、コードポイントごとに U+0020〜U+007E (半角英数・記号・空白) は 0.5 字、
    // それ以外 (全角・半角カナ・絵文字・結合文字も) は 1 字。
    static tagUnits(str) {
        let n = 0;
        for (const ch of PublishOgpImage._oneLine(str)) {
            const cp = ch.codePointAt(0);
            n += (cp >= 0x20 && cp <= 0x7e) ? 0.5 : 1;
        }
        return n;
    }

    // max 字 (既定 = 1個の上限) に収まる一番長い頭。入力欄の切り詰め用＝打っている途中の空白は残す (整えない)。
    static tagClip(str, max = PublishOgpImage.TAG_LIMITS.each) {
        const s = String(str == null ? '' : str);
        let out = '';
        for (const ch of s) {
            if (PublishOgpImage.tagUnits(out + ch) > max) break;
            out += ch;
        }
        return out;
    }

    static _tagList(tags) {
        return (Array.isArray(tags) ? tags : []).map(t => PublishOgpImage._oneLine(t)).filter(Boolean);
    }

    // 表示用 (切る前の値)。count = 個数・total = 合計字数・over = 3つの上限のどれかを超えている。
    static tagRoom(tags) {
        const L = PublishOgpImage.TAG_LIMITS;
        const list = PublishOgpImage._tagList(tags);
        let total = 0, eachOver = false;
        for (const t of list) {
            const u = PublishOgpImage.tagUnits(t);
            total += u;
            if (u > L.each) eachOver = true;
        }
        return { count: list.length, total, over: list.length > L.count || total > L.total || eachOver };
    }

    // 絵に出す分。先頭から順に、1個が上限を超える物は「(上限-1)字ぶん＋…」に切り、個数か合計の上限を
    // 超える所で止める (飛ばして後ろの短いタグを拾わない)。over は tagRoom と同じ。
    static tagFit(tags) {
        const L = PublishOgpImage.TAG_LIMITS;
        const list = PublishOgpImage._tagList(tags);
        const shown = [];
        let total = 0;
        for (const t of list) {
            if (shown.length >= L.count) break;
            const label = PublishOgpImage.tagUnits(t) > L.each ? PublishOgpImage.tagClip(t, L.each - 1).trimEnd() + '…' : t;
            const u = PublishOgpImage.tagUnits(label);
            if (total + u > L.total) break;
            shown.push(label);
            total += u;
        }
        return { shown, over: PublishOgpImage.tagRoom(list).over };
    }

    // 1個足せるか。同じタグかどうかは呼ぶ側が PublishArticleStore.normalizeTagKey で先に見る。
    // reason: 'empty' (空) | 'each' (1個の上限) | 'count' (個数) | 'total' (合計)
    static tagCanAdd(tags, label) {
        const L = PublishOgpImage.TAG_LIMITS;
        const l = PublishOgpImage._oneLine(label);
        if (!l) return { ok: false, reason: 'empty' };
        const u = PublishOgpImage.tagUnits(l);
        if (u > L.each) return { ok: false, reason: 'each' };
        const room = PublishOgpImage.tagRoom(tags);
        if (room.count + 1 > L.count) return { ok: false, reason: 'count' };
        if (room.total + u > L.total) return { ok: false, reason: 'total' };
        return { ok: true, reason: null };
    }

    // イシュー#784: 一覧でまとめて付ける時の判定 (純関数・引数を書き換えない)。
    // articles=[{id, tags}]・labels=選んだタグ・keyOf=同じタグかの鍵 (PublishArticleStore.normalizeTagKey を渡す)。
    // 記事ごとに「選んだタグから既に付いている物を除いた残り」が全部入る時だけ付ける (一部だけは付けない)。
    // 返り値 { add:[{id, tags:付けた後の全部}], skip:[入りきらない id], same:[全部付いていて足す物が無い id] }
    static tagBulkPlan(articles, labels, keyOf) {
        const key = typeof keyOf === 'function' ? keyOf : (t) => PublishOgpImage._oneLine(t).toLowerCase();
        const want = [];
        const seen = new Set();
        for (const raw of Array.isArray(labels) ? labels : []) {
            const l = PublishOgpImage._oneLine(raw);
            const k = l && key(l);
            if (!k || seen.has(k)) continue;
            seen.add(k);
            want.push(l);
        }
        const out = { add: [], skip: [], same: [] };
        for (const a of Array.isArray(articles) ? articles : []) {
            if (!a) continue;
            const cur = Array.isArray(a.tags) ? a.tags.slice() : [];
            const has = new Set(cur.map((t) => key(t)));
            const missing = want.filter((l) => !has.has(key(l)));
            if (!missing.length) { out.same.push(a.id); continue; }
            const next = cur.slice();
            let ok = true;
            for (const l of missing) {
                if (!PublishOgpImage.tagCanAdd(next, l).ok) { ok = false; break; }
                next.push(l);
            }
            if (ok) out.add.push({ id: a.id, tags: next });
            else out.skip.push(a.id);
        }
        return out;
    }

    // ---- 描画 (描画指示を塗るだけ) ----
    static paint(ctx, plan) {
        for (const it of plan.items) {
            if (it.kind === 'rect') {
                ctx.fillStyle = it.fill;
                ctx.fillRect(it.x, it.y, it.w, it.h);
            } else if (it.kind === 'pill') {
                ctx.strokeStyle = it.stroke;
                ctx.lineWidth = it.lineWidth;
                ctx.beginPath();
                if (typeof ctx.roundRect === 'function') ctx.roundRect(it.x, it.y, it.w, it.h, it.r);
                else ctx.rect(it.x, it.y, it.w, it.h);
                ctx.stroke();
            } else if (it.kind === 'text') {
                ctx.font = it.font;
                ctx.fillStyle = it.fill;
                ctx.textAlign = it.align || 'left';
                ctx.textBaseline = it.baseline || 'top';
                ctx.fillText(it.text, it.x, it.y);
            } else if (it.kind === 'path') {
                const shape = it.d ? new Path2D(it.d) : new Path2D();
                if (!it.d) shape.arc(it.cx, it.cy, it.r, 0, Math.PI * 2);
                ctx.save();
                ctx.translate(it.x, it.y);
                ctx.scale(it.scale, it.scale);
                let fill = it.fill;
                if (typeof fill !== 'string') {   // 縦の色の移り { y0, y1, from, to }
                    fill = ctx.createLinearGradient(0, it.fill.y0, 0, it.fill.y1);
                    fill.addColorStop(0, it.fill.from);
                    fill.addColorStop(1, it.fill.to);
                }
                ctx.fillStyle = fill;
                ctx.fill(shape);
                if (it.stroke) {
                    ctx.strokeStyle = fill;
                    ctx.lineWidth = it.stroke;
                    ctx.lineJoin = 'round';
                    ctx.stroke(shape);
                }
                ctx.restore();
            }
        }
    }

    // 入力ハッシュ (再公開で同じ入力なら再アップロードを省く判定と og:image の ?v= に使う)。暗号用途ではない。
    static hash(plan) { return PublishOgpImage._cyrb53(plan.inputKey).toString(36).padStart(10, '0'); }

    // ---- 生成 ----
    // opts: { publisher, logo ('reads' = 右下にロゴ), siteName (ロゴが無い時の右下の字), createCanvas(w,h) (テスト/検査用の差し替え) }
    // 戻り値: { ok:true, base64, bytes, hash, plan } | { ok:false, reason }
    //   reason: 'no-canvas' | 'no-path2d' (ロゴを描けない環境) | 'glyph' (日本語が描けない端末) | 'blank' | 'too-large' | 'encode'
    static async render(article, theme, opts = {}) {
        const make = opts.createCanvas || PublishOgpImage._createCanvas;
        const canvas = make(PublishOgpImage.WIDTH, PublishOgpImage.HEIGHT);
        if (!canvas) return { ok: false, reason: 'no-canvas' };
        const ctx = canvas.getContext('2d');
        if (!ctx) return { ok: false, reason: 'no-canvas' };

        const measure = (text, font) => { ctx.font = font; return ctx.measureText(text).width; };
        const plan = PublishOgpImage.layout(article, theme, { ...opts, measure });
        if (typeof Path2D === 'undefined' && plan.items.some(i => i.kind === 'path')) return { ok: false, reason: 'no-path2d' };

        // 描くテキストに CJK が含まれる時だけ、この端末で日本語グリフが描けるかを実測する (豆腐の画像を公開しない)
        const drawn = plan.items.filter(i => i.kind === 'text').map(i => i.text).join('');
        if (PublishOgpImage._hasCjk(drawn)) {
            const g = PublishOgpImage.checkGlyphs(make, PublishOgpImage.FONT_STACK);
            if (!g.ok) return { ok: false, reason: 'glyph', detail: g.detail };
        }

        PublishOgpImage.paint(ctx, plan);
        if (PublishOgpImage._isBlank(ctx, plan)) return { ok: false, reason: 'blank' };

        let bytes;
        try {
            const blob = canvas.convertToBlob
                ? await canvas.convertToBlob({ type: 'image/png' })
                : await new Promise((res) => canvas.toBlob(res, 'image/png'));
            bytes = new Uint8Array(await blob.arrayBuffer());
        } catch (_) { return { ok: false, reason: 'encode' }; }
        if (!PublishOgpImage.isPng(bytes)) return { ok: false, reason: 'encode' };
        if (bytes.length > PublishOgpImage.MAX_BYTES) return { ok: false, reason: 'too-large', size: bytes.length };
        return { ok: true, bytes, base64: PublishOgpImage._toBase64(bytes), hash: PublishOgpImage.hash(plan), plan };
    }

    // 日本語グリフの実描画検査。別々の漢字 4 つを実際に描いたビットマップが (a) 互いに違う (b) 存在しない
    // コードポイント U+10FFFF (= .notdef の豆腐/空白) の描画と違う (c) 全面白でない、を満たせば描けている。
    // measureText の幅比較では判定できない (ブラウザは存在しないフォントでも字形単位で日本語フォントへ
    // フォールバックするため、指定列と存在しないフォントで幅が同じでも描画は正常なことがある)。
    static checkGlyphs(make, stack) {
        const bitmap = (ch) => {
            const c = make(64, 64);
            const x = c && c.getContext && c.getContext('2d');
            if (!x) return null;
            x.fillStyle = '#ffffff'; x.fillRect(0, 0, 64, 64);
            x.fillStyle = '#000000'; x.font = `48px ${stack}`; x.textBaseline = 'top';
            x.fillText(ch, 8, 4);
            return PublishOgpImage._cyrb53(Array.from(x.getImageData(0, 0, 64, 64).data).join(',')).toString(36);
        };
        const samples = ['日', '本', '語', '棚'];
        const keys = samples.map(bitmap);
        const refKey = bitmap('\u{10FFFF}');
        const blankKey = (() => {
            const c = make(64, 64); const x = c && c.getContext && c.getContext('2d');
            if (!x) return null;
            x.fillStyle = '#ffffff'; x.fillRect(0, 0, 64, 64);
            return PublishOgpImage._cyrb53(Array.from(x.getImageData(0, 0, 64, 64).data).join(',')).toString(36);
        })();
        if (keys.some(k => k == null) || refKey == null) return { ok: false, detail: 'no-bitmap' };
        const distinct = new Set(keys).size === samples.length;
        const notRef = keys.every(k => k !== refKey);
        const notBlank = keys.every(k => k !== blankKey);
        return { ok: distinct && notRef && notBlank, detail: { distinct, notRef, notBlank } };
    }

    static isPng(bytes) {
        const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
        return !!bytes && bytes.length > sig.length && sig.every((b, i) => bytes[i] === b);
    }

    // ---- 内部 ----
    static _oneLine(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }

    // Canvas が無い環境 (unit の measure 既定) の概算幅: 全角 = 1em・半角 = 0.56em
    static _estimateWidth(text, font) {
        const m = /(\d+(?:\.\d+)?)px/.exec(font || '');
        const size = m ? Number(m[1]) : 16;
        let w = 0;
        for (const ch of String(text)) w += (ch.codePointAt(0) >= 0x2e80 ? 1 : 0.56) * size;
        return w;
    }

    // 行頭に置かない文字 (行頭禁則)。閉じ括弧・句読点・長音・中黒・小さい記号など。ASCII の閉じ記号も含む。
    static get NO_HEAD() { return new Set(Array.from('、。，．）」』】〕〉》｝］・ー！？…‥：；々.,!?;:)]}%')); }
    // 行末に置かない文字 (開き括弧)。次の単位へ寄せる。
    static get NO_TAIL() { return new Set(Array.from('（「『【〔〈《｛［')); }
    // 数字の直後に付く単位 (数字と同じ行に保つ)。小さな一覧で足りる範囲だけ持つ。
    static get COUNTERS() { return new Set(Array.from('冊巻年月日時分秒歳才位個件本人円回章話号点部枚選％')); }

    // タイトルを「行の途中で切らない単位」に分ける (最小限の禁則処理)。
    //  (b) ASCII の連続 (英字・数字・記号) と全角数字の連続は 1 単位 (単語の途中で折り返さない)
    //  (c) 数字 (ASCII・全角・漢数字) の直後の単位 (冊・年・巻・位…) は数字と同じ単位
    //  (a) 行頭禁則の文字は前の単位へ・行末禁則 (開き括弧) は次の単位へ寄せる
    // 空白は単独の単位 (折り返し位置になり、行頭・行末では捨てる)。
    static _units(text) {
        const raw = Array.from(text);
        const isAscii = (c) => c >= '!' && c <= '~';
        const isFwDigit = (c) => c >= '０' && c <= '９';
        const isKanjiNum = (c) => '〇一二三四五六七八九十百千万'.includes(c);
        const NO_HEAD = PublishOgpImage.NO_HEAD, NO_TAIL = PublishOgpImage.NO_TAIL, COUNTERS = PublishOgpImage.COUNTERS;
        const units = [];
        let glueNext = false;   // 直前が開き括弧 → 次の単位を連結する
        let i = 0;
        while (i < raw.length) {
            const c = raw[i];
            let u;
            if (c === ' ' || c === '　') { if (!glueNext) units.push(' '); i++; continue; }   // 開き括弧の直後の空白は捨てる (括弧を行末に残さない)
            if (isAscii(c) || isFwDigit(c)) {
                let j = i + 1;
                while (j < raw.length && (isAscii(raw[j]) || isFwDigit(raw[j]))) j++;
                if (j < raw.length && COUNTERS.has(raw[j]) && /[0-9０-９]/.test(raw[j - 1])) j++;   // 50冊・2026年
                u = raw.slice(i, j).join(''); i = j;
            } else if (isKanjiNum(c)) {
                let j = i + 1;
                while (j < raw.length && isKanjiNum(raw[j])) j++;
                if (j < raw.length && COUNTERS.has(raw[j])) { u = raw.slice(i, j + 1).join(''); i = j + 1; }   // 十冊・二十年
                else { u = c; i++; }
            } else { u = c; i++; }
            const uc = Array.from(u);
            if (NO_HEAD.has(uc[0]) && units.length >= 2 && units[units.length - 1] === ' ') units.pop();   // 「A 、B」の空白は捨てて句読点を前の単位へ付ける
            const last = units.length - 1;
            if (last >= 0 && units[last] !== ' ' && (glueNext || NO_HEAD.has(uc[0]))) units[last] += u;   // 開き括弧の直後 / 行頭禁則の文字は前の単位へ連結
            else units.push(u);
            glueNext = NO_TAIL.has(uc[uc.length - 1]);
        }
        return units;
    }

    // 単位ごとの貪欲な折り返し。単位の途中では折らない (=禁則で前の文字ごと次の行へ送る場合があり、
    // 行頭禁則の文字を前の行へはみ出させる「ぶら下げ」はしない＝どの行も maxW を超えない)。
    // 1 単位が行幅を超える時 (長い URL 等) だけ文字単位に割る。maxLines を超える分は最終行末を「…」で省略し truncated=true。
    static _wrap(text, font, maxW, maxLines, measure) {
        const w = (str) => measure(str, font);
        const units = [];
        for (const u of PublishOgpImage._units(text)) {
            if (u !== ' ' && w(u) > maxW) units.push(...Array.from(u)); else units.push(u);
        }
        const lines = [];
        let cur = [];
        for (const u of units) {
            if (u === ' ') { if (cur.length) cur.push(u); continue; }   // 行頭の空白は捨てる
            if (!cur.length || w(cur.join('') + u) <= maxW) { cur.push(u); continue; }
            if (lines.length === maxLines - 1) {   // 最終行に収まらない残りがある → 単位ごと削って「…」が収まるまで詰める
                const keep = cur.slice();
                while (keep.length && w(keep.join('').trimEnd() + '…') > maxW) keep.pop();
                lines.push(keep.join('').trimEnd() + '…');
                return { lines, truncated: true };
            }
            lines.push(cur.join('').trimEnd());
            cur = [u];
        }
        lines.push(cur.join('').trimEnd());
        return { lines, truncated: false };
    }

    static _hasCjk(s) { return /[　-ヿ㐀-鿿豈-﫿＀-￯]/.test(s); }

    // タイトル領域 (x=96..1120・y=72..360。行数で縦位置が変わるので領域全体) が背景 1 色のまま (何も描けていない) なら true。
    static _isBlank(ctx, plan) {
        if (typeof ctx.getImageData !== 'function') return false;
        const d = ctx.getImageData(96, 72, 1024, 288).data;
        const r0 = d[0], g0 = d[1], b0 = d[2];
        for (let i = 4; i < d.length; i += 4) {
            if (d[i] !== r0 || d[i + 1] !== g0 || d[i + 2] !== b0) return false;
        }
        return true;
    }

    static _createCanvas(w, h) {
        if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent || '')) return null;   // unit (jsdom) は Canvas 無し
        if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
        if (typeof document !== 'undefined' && document.createElement) {
            const c = document.createElement('canvas');
            c.width = w; c.height = h;
            return c;
        }
        return null;
    }

    static _toBase64(bytes) {
        let bin = '';
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
        return btoa(bin);
    }

    // cyrb53 (32bit 二重ハッシュ。変更検知用)
    static _cyrb53(str, seed = 0) {
        let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
        for (let i = 0; i < str.length; i++) {
            const ch = str.charCodeAt(i);
            h1 = Math.imul(h1 ^ ch, 2654435761);
            h2 = Math.imul(h2 ^ ch, 1597334677);
        }
        h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
        h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
        return 4294967296 * (2097151 & h2) + (h1 >>> 0);
    }
}

if (typeof window !== 'undefined') window.PublishOgpImage = PublishOgpImage;
if (typeof globalThis !== 'undefined') globalThis.PublishOgpImage = PublishOgpImage;
