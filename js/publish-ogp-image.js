// PublishOgpImage: 公開記事の OGP 画像 (og.png) をブラウザ内 Canvas で生成する (S5・ADR-098・09 §11.9)。
//
// 方針:
//  - 自前生成のみ。Amazon の表紙画像は使わない (加工・合成不可, §11.10)。グラデーション・影・画像なし。
//  - 2 色構成 = 背景 bg (単色) + アクセント acc。文字は txt/sub。色は記事本体と同じ ARTICLE_COLOR_TOKENS。
//  - 要素はタイトル・タグ・発行者名・サイト名のみ。記事エディタのテンプレ 3 型 (#211) には依存しない。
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
    static get LAYOUT_VERSION() { return 2; }        // layout を変えたら上げる (入力ハッシュが変わり再生成される)
    // 端末ごとに入っている日本語フォントが違う。存在するものが先に当たり、無ければ sans-serif (ブラウザの字形フォールバック)。
    static get FONT_STACK() {
        return '"Hiragino Sans","Hiragino Kaku Gothic ProN","Yu Gothic","Meiryo","Noto Sans CJK JP","Noto Sans JP",sans-serif';
    }

    // ---- 描画指示 (純関数) ----
    static layout(article, theme, opts = {}) {
        const W = PublishOgpImage.WIDTH, H = PublishOgpImage.HEIGHT;
        const stack = PublishOgpImage.FONT_STACK;
        const colors = PublishOgpImage._colors(theme, opts.tokens);
        const measure = typeof opts.measure === 'function' ? opts.measure : PublishOgpImage._estimateWidth;
        const publisher = String(opts.publisher || 'マイ本棚');
        const siteName = String(opts.siteName || 'AsayakeBookshelf');
        const title = PublishOgpImage._oneLine(article && article.title) || '（無題）';
        const rawTags = ((article && article.tags) || []).map(t => PublishOgpImage._oneLine(t)).filter(Boolean);

        const padL = 96, padR = 80, textW = W - padL - padR;
        // 題 (版2・イシュー#784): bold 68px・行送り 90・3 行まで。1 行に全角 15 字。
        const titleFont = `bold 68px ${stack}`;
        const titleLines = PublishOgpImage._wrap(title, titleFont, textW, PublishOgpImage.MAX_TITLE_LINES, measure);

        const items = [];
        items.push({ kind: 'rect', x: 0, y: 0, w: W, h: H, fill: colors.bg });
        items.push({ kind: 'rect', x: 0, y: 0, w: 24, h: H, fill: colors.acc });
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

        // フッター: 区切り線 (acc) + 発行者名 / サイト名 (sub)
        items.push({ kind: 'rect', x: padL, y: 500, w: textW, h: 2, fill: colors.acc });
        // 大きさの違う 2 つの文字は同じ基線 (alphabetic) に揃える。左は左端 96・右は右端 1120 (=W-padR) に揃う
        items.push({ kind: 'text', text: `${publisher} の本棚`, x: padL, y: 572, font: `bold 30px ${stack}`, fill: colors.sub, baseline: 'alphabetic' });
        items.push({ kind: 'text', text: siteName, x: padL + textW, y: 572, font: `26px ${stack}`, fill: colors.sub, align: 'right', baseline: 'alphabetic' });

        // 入力キー = 見た目を決める入力だけ (measure の結果は含めない＝端末が変わっても同じキー)
        const inputKey = JSON.stringify([PublishOgpImage.LAYOUT_VERSION, title, fitTags, publisher, siteName, colors.bg, colors.txt, colors.sub, colors.acc]);
        return { version: PublishOgpImage.LAYOUT_VERSION, width: W, height: H, colors, items, title: titleLines, tags, tagPx, tagsDropped: fitTags.length - tags.length, inputKey };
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
            }
        }
    }

    // 入力ハッシュ (再公開で同じ入力なら再アップロードを省く判定と og:image の ?v= に使う)。暗号用途ではない。
    static hash(plan) { return PublishOgpImage._cyrb53(plan.inputKey).toString(36).padStart(10, '0'); }

    // ---- 生成 ----
    // opts: { publisher, siteName, tokens, createCanvas(w,h) (テスト/検査用の差し替え) }
    // 戻り値: { ok:true, base64, bytes, hash, plan } | { ok:false, reason }
    //   reason: 'no-canvas' | 'glyph' (日本語が描けない端末) | 'blank' | 'too-large' | 'encode'
    static async render(article, theme, opts = {}) {
        const make = opts.createCanvas || PublishOgpImage._createCanvas;
        const canvas = make(PublishOgpImage.WIDTH, PublishOgpImage.HEIGHT);
        if (!canvas) return { ok: false, reason: 'no-canvas' };
        const ctx = canvas.getContext('2d');
        if (!ctx) return { ok: false, reason: 'no-canvas' };

        const measure = (text, font) => { ctx.font = font; return ctx.measureText(text).width; };
        const plan = PublishOgpImage.layout(article, theme, { ...opts, measure });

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
    static _colors(theme, tokens) {
        const table = tokens || (typeof globalThis !== 'undefined' && globalThis.ARTICLE_COLOR_TOKENS) || {};
        // イシュー#257: 旧'white'は廃止。既定色はARTICLE_DEFAULT_COLOR(store.js正本)の1箇所から参照する。
        const defaultKey = (typeof globalThis !== 'undefined' && globalThis.ARTICLE_DEFAULT_COLOR) || 'aqua-white';
        const t = table[theme && theme.color] || table[defaultKey] || { bg: '#ffffff', txt: '#101010', sub: '#666666', acc: '#101010' };
        return { bg: t.bg, txt: t.txt, sub: t.sub, acc: t.acc };
    }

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
