// 公開プロフィールの規則 (イシュー#808・02_設計 B-2/E)。DOM に触らない: 整える・検査する・HTML の帯を作るだけ。
// 正本は settings.publicProfile ({ bio, links: [{ kind, url }] })。公開名義は settings.publicDisplayName。
// 利用者の頁 (静的 HTML) は端末が作るため、この検査は「打ち間違いと表示の揃え」用で、守りの線ではない
// (守りは配信の CSP と通報→運営の措置・02_設計 G-1)。保存と表示には、解析した部品から作り直した URL だけを使う。
// アイコンの画像 (イシュー#814): 256×256・300KB 以下の PNG。検査は Worker (cf-worker/asayake-hub.js decodePublishPng) と同じ形を
// normalizeAvatar の1か所に置く。実体はサイト直下の avatar-<16進小文字8桁>.png。無い時は頭文字と色。
// 切り替え: localStorage 'bookshelf.flag.pubAvatar' が '0' = アイコンの file も profile.avatar も出さない (#808 の時と同じ出力)。

const PUBLIC_PROFILE_LIMITS = Object.freeze({ name: 30, bio: 160, bioLines: 5, links: 5, url: 200, avatarPx: 256, avatarBytes: 300 * 1024 });
const PP_AVATAR_V = /^[0-9a-f]{8}$/;
const PP_PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
// 長さ 0・型 IEND・CRC AE426082 (中身の無い IEND のかたまりは常にこの並び)
const PP_PNG_IEND = [0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82];

// 制御文字・ゼロ幅・向きを変える文字 (Worker の PROFILE_BAD_CHARS と同じ範囲。改行は別に扱う)
const PP_BAD_CHARS = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff￹-￻]/g;

// 種類の表 (02_設計 E-2)。種類を足すのはここに1行足すだけ。
//   hosts: 許すホスト (完全一致)。canon: そろえる先のホスト。path: パスの形 (先頭の / を含む・末尾の / は取った後)。
//   reserved: ID として通さない1段目の名前。label: 表示の文字を作る。
const PP_KINDS = [
    { kind: 'x', name: 'X', hosts: ['x.com', 'twitter.com'], canon: 'x.com', path: /^\/([A-Za-z0-9_]{1,15})$/,
        reserved: ['home', 'i', 'search', 'explore', 'settings', 'login', 'intent', 'share', 'hashtag'], label: (id) => `@${id}` },
    { kind: 'bluesky', name: 'Bluesky', hosts: ['bsky.app'], canon: 'bsky.app', path: /^\/profile\/([A-Za-z0-9.-]{3,253})$/,
        reserved: [], label: (id) => `@${id}` },
    { kind: 'instagram', name: 'Instagram', hosts: ['www.instagram.com', 'instagram.com'], canon: 'www.instagram.com', path: /^\/([A-Za-z0-9._]{1,30})$/,
        reserved: ['p', 'reel', 'explore', 'accounts', 'direct', 'stories'], label: (id) => `@${id}` },
    { kind: 'threads', name: 'Threads', hosts: ['www.threads.com', 'threads.com', 'www.threads.net', 'threads.net'], canon: 'www.threads.com', path: /^\/@([A-Za-z0-9._]{1,30})$/,
        reserved: [], label: (id) => `@${id}`, prefix: '/@' },
    { kind: 'note', name: 'note', hosts: ['note.com'], canon: 'note.com', path: /^\/([A-Za-z0-9_]{3,16})$/,
        reserved: [], label: (id) => `note.com/${id}` },
    { kind: 'github', name: 'GitHub', hosts: ['github.com'], canon: 'github.com', path: /^\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?)$/,
        reserved: ['login', 'settings', 'orgs', 'topics', 'features', 'pricing'], label: (id) => `@${id}` },
    { kind: 'youtube', name: 'YouTube', hosts: ['www.youtube.com', 'youtube.com', 'm.youtube.com'], canon: 'www.youtube.com',
        path: /^\/(@[^/?#\s]{3,30}|channel\/UC[A-Za-z0-9_-]{22})$/, reserved: [], label: (id) => id.startsWith('@') ? id : id.replace(/^channel\//, '') },
];
const PP_KIND_MAP = new Map(PP_KINDS.map(k => [k.kind, k]));

class PublicProfile {
    static get LIMITS() { return PUBLIC_PROFILE_LIMITS; }
    static get KINDS() { return PP_KINDS.map(k => ({ kind: k.kind, name: k.name })).concat([{ kind: 'web', name: 'Web サイト' }]); }

    static _chars(s) { return Array.from(s).length; }

    // 公開名義: 制御文字・改行を落とし空白を1つにそろえる。30字を超えたら null (保存しない)。
    static normalizeName(v) {
        if (v == null) return '';
        if (typeof v !== 'string') return null;
        const s = v.replace(/[\r\n]/g, '').replace(PP_BAD_CHARS, '').replace(/\s+/g, ' ').trim();
        return PublicProfile._chars(s) > PUBLIC_PROFILE_LIMITS.name ? null : s;
    }

    // 公開に使う名前 (イシュー#904)。公開名義を整えて空でなければそれ、空・30字超 (null) なら ''。
    // 公開の門 (_runPublishExport)・記事の公開パネル・生成器 (publisherName) はこの1か所だけを通す。
    // ハブのメール等、ほかの物から名前を作らない (空なら公開を止める)。
    static publishName(settings) {
        const n = PublicProfile.normalizeName((settings || {}).publicDisplayName);
        return typeof n === 'string' ? n : '';
    }

    // 自己紹介: 改行は残す (5行まで)。160字を超えたら null。
    static normalizeBio(v) {
        if (v == null) return '';
        if (typeof v !== 'string') return null;
        const lines = v.replace(/\r\n?/g, '\n').replace(PP_BAD_CHARS, '').split('\n').map(l => l.replace(/[ \t　]+/g, ' ').trim());
        while (lines.length && !lines[lines.length - 1]) lines.pop();
        while (lines.length && !lines[0]) lines.shift();
        const s = lines.join('\n');
        if (lines.length > PUBLIC_PROFILE_LIMITS.bioLines) return null;
        return PublicProfile._chars(s) > PUBLIC_PROFILE_LIMITS.bio ? null : s;
    }

    // URL のホストから種類を付ける (イシュー#817・リンクは URL を貼るだけ)。種類の表に無いホストは 'web'・URL でなければ ''。
    static kindOfUrl(raw) {
        let u;
        try { u = new URL(String(raw || '').trim()); } catch (_) { return ''; }
        if (!/^https?:$/.test(u.protocol)) return '';
        const host = u.hostname.toLowerCase();
        const def = PP_KINDS.find(k => k.hosts.includes(host));
        return def ? def.kind : 'web';
    }

    // リンク1件: { kind, url } → { kind, url (作り直した物), label, name } か null。
    static normalizeLink(link) {
        if (!link || typeof link !== 'object') return null;
        const kind = String(link.kind || '');
        const raw = typeof link.url === 'string' ? link.url.trim() : '';
        if (!raw || raw.length > PUBLIC_PROFILE_LIMITS.url || /[\s\u0000-\u001f\u007f-\u009f]/.test(raw) || PP_BAD_CHARS.test(raw)) { PP_BAD_CHARS.lastIndex = 0; return null; }
        PP_BAD_CHARS.lastIndex = 0;
        let u;
        try { u = new URL(raw); } catch (_) { return null; }
        if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
        const host = u.hostname.toLowerCase();
        const path = u.pathname.replace(/\/+$/, '') || '/';
        if (kind === 'web') {
            if (!host.includes('.') || host === 'localhost' || /^[0-9.]+$/.test(host) || host.startsWith('[') || host.endsWith('.')) return null;
            if (!/^[a-z0-9.-]+$/.test(host)) return null;   // URL は国際化ドメインを xn-- の形にする
            const url = `https://${host}${path}`;   // pathname は URL が符号化済み・? と # から後ろは捨てる
            if (url.length > PUBLIC_PROFILE_LIMITS.url) return null;
            return { kind, url, label: host, name: 'Web サイト' };
        }
        const def = PP_KIND_MAP.get(kind);
        if (!def || !def.hosts.includes(host)) return null;
        const m = path.match(def.path);
        if (!m) return null;
        const id = m[1];
        if (def.reserved.includes(id.toLowerCase())) return null;
        const url = `https://${def.canon}${def.prefix || (def.kind === 'bluesky' ? '/profile/' : '/')}${id}`;
        return { kind, url, label: def.label(id), name: def.name };
    }

    // リンクの並び: 5件まで・web は1件まで・同じ URL は1回。通らない物は落とす (rejected に数える)。
    static normalizeLinks(list) {
        const out = []; let rejected = 0; const seen = new Set();
        for (const l of (Array.isArray(list) ? list : [])) {
            const n = PublicProfile.normalizeLink(l);
            if (!n || seen.has(n.url) || out.length >= PUBLIC_PROFILE_LIMITS.links || (n.kind === 'web' && out.some(o => o.kind === 'web'))) { rejected++; continue; }
            seen.add(n.url); out.push(n);
        }
        return { links: out, rejected };
    }

    // settings.publicProfile → 帯に出す形 { bio, links }。上限を超えた自己紹介は出さない。
    static normalize(profile) {
        const p = profile && typeof profile === 'object' ? profile : {};
        const bio = PublicProfile.normalizeBio(p.bio);
        return { bio: bio == null ? '' : bio, links: PublicProfile.normalizeLinks(p.links).links };
    }

    // 自分のページの中身の指紋 (イシュー#900)。反映・公開の時に保存先 private/publish/page.json へ置き、公開の設定を開いた時の
    // 今の値と比べて「まだ出ていない変更」を決める (端末の時刻に頼らない)。入力は exporter の _prepare と同じ物:
    //   pubProfile = _pubProfileForPublish() ({ publicProfile:{bio,links}, profile:{displayName} } か null)・
    //   avatar = アイコン ({ v } か版の文字列か null。切り替えで出さない時は null)・themeColor = loadSiteTheme の値。
    // 人が変えていない値 (updatedAt・記事の件数) と、リンクの kind/url 以外の欄は入れない。自己紹介の平文は外へ出さない (ハッシュだけ)。
    static pageKey({ pubProfile = null, avatar = null, themeColor = '' } = {}) {
        const pp = (pubProfile && pubProfile.publicProfile) || {};
        const name = (pubProfile && pubProfile.profile && pubProfile.profile.displayName) || '';
        const links = Array.isArray(pp.links) ? pp.links.map(l => [String((l && l.kind) || ''), String((l && l.url) || '')]) : [];
        const v = avatar ? (typeof avatar === 'string' ? avatar : (avatar.v || '')) : '';
        const body = JSON.stringify({ v: 1, name: String(name), bio: String(pp.bio || ''), links, avatar: String(v || ''), color: String(themeColor || '') });
        return 'pk1-' + PublishOgpImage._cyrb53(body).toString(36);
    }

    // 切り替え bookshelf.flag.pubPageKey (イシュー#900・既定は入)。'0' で指紋を使わず今の時刻の判定だけ (page.json も書かない)。読む所はここだけ。
    // 欄の確定の決め方 (イシュー#901): base＝アプリが最後に欄へ入れた値・mine＝今の欄・theirs＝userData の今の値。
    // norm で比べる前にそろえる (既定は文字列化だけ)。
    //   'none'＝同じ (書かない)／'skip'＝欄は変えていない＝書かずに欄を theirs にする／'save'＝書く／'overwrite'＝両方が変わった＝打った方を書いて知らせる
    static fieldCommit({ base, mine, theirs }, norm) {
        const n = typeof norm === 'function' ? norm : (v) => String(v == null ? '' : v);
        const b = n(base), m = n(mine), t = n(theirs);
        if (m === t) return 'none';
        if (m === b) return 'skip';
        if (t === b) return 'save';
        return 'overwrite';
    }

    // 切り替え bookshelf.flag.pubFieldSync (イシュー#901・既定は入)。'0' で今の形 (focus 中は書かない守りだけ)
    static fieldSyncFlagOn() {
        try { return !(globalThis.localStorage && globalThis.localStorage.getItem('bookshelf.flag.pubFieldSync') === '0'); } catch (_) { return true; }
    }

    static pageKeyFlagOn() {
        try { return !(globalThis.localStorage && globalThis.localStorage.getItem('bookshelf.flag.pubPageKey') === '0'); } catch (_) { return true; }
    }

    // 切り替え bookshelf.flag.pubAvatar (既定は入)。pubProfile が切の時は呼び手が帯ごと出さない＝こちらも出ない。
    static avatarFlagOn() {
        try {
            const v = globalThis.localStorage && globalThis.localStorage.getItem('bookshelf.flag.pubAvatar');
            if (v === '0') return false;
        } catch (_) { /* no-op: ストレージ不可時は既定 */ }
        return true;
    }

    // アイコン: { v, png(base64) } → 形と PNG の中身が Worker の検査を通る時だけ { v, png }、それ以外は null。
    //   v=16進小文字8桁・PNG の署名・署名の直後が IHDR(長さ13) で 256×256・末尾12バイトが IEND・300KB 以下。
    static normalizeAvatar(a) {
        if (!a || typeof a !== 'object') return null;
        const v = typeof a.v === 'string' ? a.v : '';
        if (!PP_AVATAR_V.test(v)) return null;
        const png = typeof a.png === 'string' ? a.png.replace(/\s+/g, '') : '';
        if (!png || !/^[A-Za-z0-9+/]+={0,2}$/.test(png)) return null;
        if (png.length > Math.ceil(PUBLIC_PROFILE_LIMITS.avatarBytes * 4 / 3) + 4) return null;
        let bin;
        try { bin = atob(png); } catch (_) { return null; }
        const n = bin.length;
        if (n > PUBLIC_PROFILE_LIMITS.avatarBytes || n < 33 + PP_PNG_IEND.length) return null;
        const b = (i) => bin.charCodeAt(i);
        if (!PP_PNG_SIG.every((x, i) => b(i) === x)) return null;
        const u32 = (o) => ((b(o) << 24) >>> 0) + (b(o + 1) << 16) + (b(o + 2) << 8) + b(o + 3);
        if (u32(8) !== 13 || bin.slice(12, 16) !== 'IHDR') return null;
        if (u32(16) !== PUBLIC_PROFILE_LIMITS.avatarPx || u32(20) !== PUBLIC_PROFILE_LIMITS.avatarPx) return null;
        const tail = n - PP_PNG_IEND.length;
        if (!PP_PNG_IEND.every((x, i) => b(tail + i) === x)) return null;
        return { v, png };
    }

    // アイコンの file 名 (サイト直下からの相対)。v は normalizeAvatar を通った物だけを渡す。
    static avatarFile(v) { return PP_AVATAR_V.test(String(v || '')) ? `avatar-${v}.png` : ''; }

    // 丸いアイコン1つ: 画像が在れば <img>、無ければ頭文字と色。src は固定の形の相対パスだけ (prefix は '' か '../')。
    static _avatarHtml(name, avatarV, prefix, cls, px, esc) {
        const file = PublicProfile.avatarFile(avatarV);
        if (file) return `<img class="${cls}" src="${prefix}${file}" width="${px}" height="${px}" alt="">`;
        return `<span class="${cls} pp-c${PublicProfile.colorIndex(name)}" aria-hidden="true">${esc(PublicProfile.initial(name))}</span>`;
    }

    // 記事の頁の書き手の行 (題の下): アイコン (28px) ＋名前 → 利用者の頁 (`../`)。名前はエスケープ・href と src は固定の相対パス。
    static bylineHtml(publisher, avatarV, esc) {
        const name = String(publisher || '');
        return `<p class="pp-byline"><a href="../">${PublicProfile._avatarHtml(name, avatarV, '../', 'pp-byline-av', 28, esc)}<span class="pp-byline-name">${esc(name)}</span></a></p>`;
    }

    static get BYLINE_CSS() {
        return `.pp-byline{margin:4px 0 12px}
.pp-byline a{display:inline-flex;align-items:center;gap:8px;text-decoration:none;color:var(--sub)}
.pp-byline-av{flex:0 0 28px;width:28px;height:28px;border-radius:50%;object-fit:cover;display:inline-flex;align-items:center;justify-content:center;font-weight:700;font-size:.85rem;color:#fff}
.pp-byline-name{font-weight:600;overflow-wrap:anywhere}
.pp-c0{background:#3d52ff}.pp-c1{background:#c23a3a}.pp-c2{background:#2e7d4f}.pp-c3{background:#a06800}.pp-c4{background:#7a3db8}.pp-c5{background:#2a6f8f}`;
    }

    // 切り替え bookshelf.flag.pubAuthorBox (既定は入・イシュー#862)。'0' で記事の頁の末尾の「この記事を書いた人」の箱を出さない (前と同じ HTML)。
    static authorBoxFlagOn() {
        try {
            const v = globalThis.localStorage && globalThis.localStorage.getItem('bookshelf.flag.pubAuthorBox');
            if (v === '0') return false;
        } catch (_) { /* no-op: ストレージ不可時は既定 */ }
        return true;
    }

    // 記事の頁の末尾の「この記事を書いた人」の箱 (イシュー#862・#808 のモック m-article)。<article> の中の末尾に置く＝本文の列の幅に揃う。
    // 名前と自己紹介 → 利用者の頁 (../)。行1「〇〇 の本棚（記事 N件）を見る」→ ../。行2 は hubTopUrl が在る時だけ (公開先がハブの時) → ハブの /top。
    // count は数か、後で置き換える印 (生成器が記事を組み終えてから件数を入れる)。名前・自己紹介はエスケープ。href と src は固定の相対パスとハブの origin だけ。
    static authorBoxHtml({ name, avatarV = '', bio = '', hubTopUrl = '', hubTopText = '', count = '', esc }) {
        const n = String(name || '');
        const b = String(bio || '').trim();
        const bioHtml = b ? `<span class="pp-author-bio">${esc(b)}</span>` : '';
        const hubRow = hubTopUrl && hubTopText ? `\n<a class="pp-author-row" href="${esc(hubTopUrl)}">${esc(hubTopText)} ›</a>` : '';
        return `<aside class="pp-author" aria-label="この記事を書いた人">
<p class="pp-author-t">この記事を書いた人</p>
<a class="pp-author-who" href="../">${PublicProfile._avatarHtml(n, avatarV, '../', 'pp-author-av', 56, esc)}<span class="pp-author-txt"><span class="pp-author-name">${esc(n)}</span>${bioHtml}</span></a>
<a class="pp-author-row" href="../">${esc(n)} の本棚（記事 ${count}件）を見る ›</a>${hubRow}
</aside>`;
    }

    // 箱の CSS。色は記事の頁の変数 (--surface --txt --sub --line --acc) だけ。頭文字の色 (.pp-c*) は BYLINE_CSS に在る (箱は書き手の行と同じ条件でしか出ない)。
    static get AUTHOR_BOX_CSS() {
        return `.pp-author{margin:28px 0 0;padding:14px;border:1px solid var(--line);border-radius:10px;background:var(--surface);color:var(--txt)}
.pp-author-t{margin:0 0 8px;font-size:12px;color:var(--sub)}
.pp-author-who{display:flex;align-items:center;gap:12px;text-decoration:none;color:var(--txt);min-height:44px}
.pp-author-av{flex:0 0 56px;width:56px;height:56px;border-radius:50%;object-fit:cover;display:inline-flex;align-items:center;justify-content:center;font-weight:700;font-size:24px;color:#fff}
.pp-author-txt{display:flex;flex-direction:column;gap:2px;min-width:0}
.pp-author-name{font-size:15px;font-weight:700;overflow-wrap:anywhere}
.pp-author-bio{font-size:12px;color:var(--sub);overflow-wrap:anywhere;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;line-clamp:3;overflow:hidden}
.pp-author-row{display:flex;align-items:center;min-height:44px;font-size:14px;color:var(--acc);text-decoration:none;overflow-wrap:anywhere}
.pp-author-who+.pp-author-row{margin-top:8px;border-top:1px solid var(--line)}`;
    }

    // 頭文字と色 (アイコンの代わり)。名前から決まる＝どの頁でも同じ色。
    static initial(name) {
        const s = String(name || '').trim();
        return s ? Array.from(s)[0].toUpperCase() : '?';
    }
    static colorIndex(name) {
        let h = 0;
        for (const c of String(name || '')) h = (h * 31 + c.codePointAt(0)) >>> 0;
        return h % 6;
    }

    // 利用者の頁の頭の帯 (アイコン・名前・自己紹介・リンク)。esc はエスケープ関数 (生成器の esc を渡す)。
    // avatarV (normalizeAvatar を通った版) が在る時はサイト直下の avatar-<v>.png を出す。無ければ今の頭文字と色。
    static bandHtml(publisher, profile, esc, avatarV = '') {
        const p = PublicProfile.normalize(profile);
        const name = String(publisher || '');
        const bioHtml = p.bio ? `<p class="pp-bio">${p.bio.split('\n').map(esc).join('<br>')}</p>` : '';
        const linksHtml = p.links.length
            ? `<ul class="pp-links">${p.links.map(l => `<li><a href="${esc(l.url)}" target="_blank" rel="nofollow ugc noopener noreferrer"><span class="pp-kind">${esc(l.name)}</span> ${esc(l.label)}</a></li>`).join('')}</ul>`
            : '';
        return `<section class="pp-band">
<div class="pp-head">${PublicProfile._avatarHtml(name, avatarV, '', 'pp-avatar', 48, esc)}<p class="pp-name">${esc(name)}</p></div>
${bioHtml}
${linksHtml}
</section>`;
    }

    static get BAND_CSS() {
        return `.pp-band{margin:24px 0 8px;padding:16px;border:1px solid var(--line);border-radius:12px}
.pp-head{display:flex;align-items:center;gap:12px}
.pp-avatar{flex:0 0 48px;width:48px;height:48px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:1.25rem;color:#fff}
.pp-c0{background:#3d52ff}.pp-c1{background:#c23a3a}.pp-c2{background:#2e7d4f}.pp-c3{background:#a06800}.pp-c4{background:#7a3db8}.pp-c5{background:#2a6f8f}
.pp-name{margin:0;font-weight:700;font-size:1.1rem;overflow-wrap:anywhere}
.pp-bio{margin:12px 0 0;overflow-wrap:anywhere}
.pp-links{list-style:none;padding:0;margin:12px 0 0;display:flex;flex-direction:column;gap:8px}
.pp-links a{text-decoration:none;overflow-wrap:anywhere}
.pp-kind{font-weight:600}`;
    }
}

if (typeof window !== 'undefined') window.PublicProfile = PublicProfile;
if (typeof globalThis !== 'undefined') globalThis.PublicProfile = PublicProfile;
