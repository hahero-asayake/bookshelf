# プラグイン開発者向けガイド

bookshelf はプラグインで機能を足せます。⌘K（検索）のコマンド、左ナビのボタン、本の詳細の節、CSS、蔵書の絞り込み、読書ノートのテンプレートなどを、アプリ本体に手を入れずに追加できます。

このガイドは上から順に読めば、1本作って自分のアプリに入れ、人に配るところまで進めるように並べています。

- [1. 仕組みと注意](#1-仕組みと注意)
- [2. 最小のプラグインを1本作る](#2-最小のプラグインを1本作る)
- [3. 入れる・配る・版を上げる](#3-入れる配る版を上げる)
- [4. 一通りの見本（コマンド・ボタン・CSS・イベント）](#4-一通りの見本コマンドボタンcssイベント)
- [5. 差し込み口ごとの見本](#5-差し込み口ごとの見本)
- [6. manifest.json リファレンス](#6-manifestjson-リファレンス)
- [7. API リファレンス](#7-api-リファレンス)
- [8. イベント一覧](#8-イベント一覧)
- [9. 標準プラグインを実例として読む](#9-標準プラグインを実例として読む)
- [10. デバッグのコツ](#10-デバッグのコツ)
- [11. より詳しい仕様](#11-より詳しい仕様)

## 1. 仕組みと注意

- プラグインは保存先（アプリの設定で選んだAsayake アカウント・GitHub・この端末のフォルダ）の `plugins/<id>/` に置いた `manifest.json` と `index.js` です。
- アプリは起動時に `index.js` を ES Module として読み込み、`activate(api, manifest)` を呼びます。
- 読み込むのは `index.js` の1ファイルだけです。`import './util.js'` のような相対の import は解決できないので、コードは1ファイルにまとめてください。
- プラグインはアプリと同じページの中で動きます（サンドボックスはありません）。

> **セキュリティ上の注意**: プラグインは DOM・localStorage・保存先のデータのすべてに触れられます。利用者には「信頼できる配布元のものだけを入れる」よう案内されています。公開するコードもこの前提で書いてください。

プラグインからは、`activate` に渡される `api` だけを使ってください。アプリ本体の内部の変数や、本体の画面の要素（クラス名・id）は予告なく変わります。

## 2. 最小のプラグインを1本作る

⌘K に「蔵書の冊数を出す」コマンドを1つ足すプラグインです。2ファイルだけで動きます。

**manifest.json**

<!-- example: my-first-plugin/manifest.json -->
```json
{
    "id": "my-first-plugin",
    "name": "My First Plugin",
    "version": "0.1.0",
    "description": "はじめてのプラグイン。⌘K に蔵書の冊数を出すコマンドを足します。",
    "icon": "hand",
    "files": ["index.js"],
    "dependencies": []
}
```

**index.js**

<!-- example: my-first-plugin/index.js -->
```js
// activate(api, manifest) を export する ES Module。
// api はこのプラグイン専用の API（登録した物は無効にした時に自動で外れる）。
export function activate(api, manifest) {
    api.registerCommand({
        id: 'my-first-summary',
        title: 'My First: 蔵書の冊数を出す',
        icon: 'hand',
        keywords: 'summary 冊数',
        run: () => {
            alert(`蔵書 ${api.getBooks().length} 冊 / 本棚 ${api.getBookshelves().length} 個`);
        }
    });

    // 任意: deactivate を返すと、無効にした時と、入れ直した時（古い版を止める時）に呼ばれる。
    // api で登録した物（コマンド・ボタン・CSS・イベント等）は自動で外れるので、
    // api の外で作った物の後始末だけを書く。
    return { deactivate() {} };
}
```

### 置いて確かめる

1. 保存先の `plugins/my-first-plugin/` に2ファイルを置きます（置き方は [3. 入れる・配る・版を上げる](#3-入れる配る版を上げる)）。

   ```
   <保存先>/plugins/my-first-plugin/
   ├── manifest.json
   ├── index.js
   └── data/          # 任意: writePluginFile で作られる
   ```

2. ページを再読み込みします。
3. ⌘K（スマホは検索）で「My First」と打ち、コマンドを選ぶと冊数が出ます。
4. 設定 → プラグインのページの「拡張」に「My First Plugin」が出ます。スイッチで無効にするとコマンドが消えます。

### 読み込まれ方

- 起動時（保存先の接続の後）に `plugins/` の下を全部読み、無効にされていない物をすべて有効にします（入れた物は最初から有効）。
- `activate` はプラグインを並べた順に1つずつ呼ばれます。同期関数でも `async` でもかまいません。
- `export function activate` の代わりに default export でも動きます。
- `deactivate` は戻り値の `{ deactivate }` でも、`export function deactivate()` でも登録されます。無効にした時と、同じプラグインを入れ直した時（古い版を止める時）に呼ばれます。

## 3. 入れる・配る・版を上げる

### 手動で置く（開発中はこちら）

保存先の `plugins/<id>/` に `manifest.json` と `index.js` を直接置き、ページを再読み込みします。編集 → 再読み込みを繰り返して作ります。

- この端末のフォルダ（PC の Chrome / Edge）なら、エクスプローラー等でそのまま置けます。
- GitHub を保存先にしているなら、そのリポジトリの `<保存先のフォルダ>/plugins/<id>/` に commit します。

### GitHub に置いて URL を案内する（人に配る）

`manifest.json` と `index.js` を GitHub の公開リポジトリに置き、その場所の URL を利用者に案内します。利用者はアプリの **設定 → プラグイン（専用のページ）→ 頭の「プラグインを入れる」→「GitHub の URL から」** に URL を貼ります。

受け付ける URL の形:

```
https://github.com/<owner>/<repo>                        # main 枝のルート
https://github.com/<owner>/<repo>/tree/<枝>              # 指定した枝のルート
https://github.com/<owner>/<repo>/tree/<枝>/<フォルダ>   # リポジトリの中のフォルダ
```

- 枝を書かない時は、リポジトリの既定の枝ではなく常に `main` を読みます。`main` 以外に置いた時は `/tree/<枝>` まで書いてもらってください。
- 流れ: `manifest.json` を取得 → 確認の画面（id・name・version・publishable と警告文）→ `files` のファイルを取得 → 保存先の `plugins/<id>/` へ保存 → その場で有効になる（再読み込みは不要）。
- 例: 2章のプラグインを `https://github.com/<you>/my-plugins` の `my-first-plugin/` に置いたなら、案内する URL は `https://github.com/<you>/my-plugins/tree/main/my-first-plugin` です。

プラグインを一覧から探して入れる場所（マーケット）は、今のアプリにはありません。配る道は上の2つです。

### 版を上げた時の届き方

- 自分で作ったプラグインには、更新を知らせる仕組みがありません。`version` は一覧に出るだけです。
- 新しい版を使ってもらうには、利用者に同じ URL でもう一度追加してもらいます。入れ直すと古い版は止まり（`deactivate` が呼ばれ、登録した物は外れます）、新しい版がその場で動きます。再読み込みは要りません。
- 手動で置いた場合は、ファイルを置き換えて再読み込みします。

## 4. 一通りの見本（コマンド・ボタン・CSS・イベント）

主な差し込み口を1本で使う見本です。⌘K のコマンド、左ナビの下のボタン、CSS、イベントの購読を使います。

**manifest.json**

<!-- example: hello-bookshelf/manifest.json -->
```json
{
    "id": "hello-bookshelf",
    "name": "Hello Bookshelf",
    "version": "0.3.0",
    "description": "コマンド・ボタン・CSS・イベントを一通り使う見本。",
    "icon": "hand",
    "publishable": false,
    "categories": ["command", "button", "theme"],
    "files": ["index.js"],
    "dependencies": []
}
```

**index.js**

<!-- example: hello-bookshelf/index.js -->
```js
// hello-bookshelf — 一通りの差し込み口を使う見本
//   - registerCommand : ⌘K にコマンドを足す
//   - addUIButton     : 左ナビの下にアイコンのボタンを足す
//   - openOverlay     : アプリと同じ閉じ方の画面を開く
//   - injectCSS       : CSS を足す（無効にすると自動で外れる）
//   - api.on          : イベントを購読する
export function activate(api, manifest) {
    console.log(`[${manifest.id}] v${manifest.version} activated`);

    // 自分で作った要素にだけ CSS を当てる（アプリ本体の要素のクラス名には依らない）
    api.injectCSS('card', `
        .hello-card { padding: 8px 0; line-height: 1.8; }
        .hello-card strong { font-size: 1.4em; }
    `);

    const showSummary = () => {
        const card = document.createElement('div');
        card.className = 'hello-card';
        card.innerHTML = `蔵書 <strong>${api.getBooks().length}</strong> 冊 / 本棚 <strong>${api.getBookshelves().length}</strong> 個`;
        api.openOverlay({ title: manifest.name, content: card, size: 'sm' });
    };

    // 1) ⌘K のコマンド
    api.registerCommand({
        id: 'hello-summary',
        title: 'Hello: 蔵書の数を見る',
        icon: 'hand',
        keywords: 'hello サマリ',
        run: showSummary
    });

    // 2) 左ナビの下のボタン（title は押す前に出る説明）
    api.addUIButton({
        id: 'hello-greet',
        label: 'Hello',
        title: '蔵書の数を見る',
        iconName: 'hand',
        onClick: showSummary
    });

    // 3) イベント（返り値の関数でも外せるが、無効にした時は自動で外れる）
    api.on('note:updated', ({ asin, note }) => {
        console.log(`[${manifest.id}] note:updated`, asin, note.memo);
    });
    api.on('book:added', ({ book, reason }) => {
        console.log(`[${manifest.id}] book:added`, book.asin, reason || '');
    });

    return { deactivate() { console.log(`[${manifest.id}] deactivated`); } };
}
```

## 5. 差し込み口ごとの見本

この章の見本は `activate` の中身だけです。2章の `index.js` の `activate` の中に貼れば動きます。

### 本の詳細の節と、プラグインの設定

本の詳細の末尾に「同じ著者の他の蔵書」の節を出し、表示の上限を設定の画面で変えられるようにします。

<!-- example: same-author/activate -->
```js
// 著者は「,」「、」で区切った文字列のことがある
const authorsOf = (book) => String(book.authors || '').split(/[,、]/).map((s) => s.trim()).filter(Boolean);

api.registerDetailSection({
    id: 'same-author',
    render(host, book, ctx) {
        const mine = authorsOf(book);
        const others = api.getBooks().filter((b) =>
            b.asin !== book.asin && authorsOf(b).some((a) => mine.includes(a)));
        // host を空のままにすると、節の枠ごと出ない
        if (!others.length) return;
        const limit = api.getConfig().limit || 5;
        host.textContent = `この著者の他の蔵書: ${others.length} 冊（${others.slice(0, limit).map((b) => b.title).join(' / ')}）`;
        // ctx.bookshelf で「どの本棚から開いたか」も分かる（ホーム・検索から開くと null）
    }
});

// 設定 → プラグイン → このプラグインのページに出る
api.registerSettings((host) => {
    host.innerHTML = `<label>表示する冊数 <input type="number" class="limit" min="1" value="${api.getConfig().limit || 5}"></label>
        <button type="button" class="btn btn-small btn-primary save">保存</button>`;
    host.querySelector('.save').addEventListener('click', async () => {
        await api.setConfig({ limit: Number(host.querySelector('.limit').value) || 5 });
    });
});
```

### データファイルを読んで書き戻す

`plugins/<id>/data/` の下にファイルを置けます。読めなかった時は書き戻さないのが大事です（空から書くと、在るデータを消してしまいます）。

<!-- example: open-count/activate -->
```js
async function countUp() {
    let text;
    try {
        text = await api.readPluginFile('counts.json'); // 無い時だけ null
    } catch (e) {
        // 読めない（通信・権限・保存先が未接続）。null と同じに扱わない
        console.warn('counts.json を読めないので今回は書かない', e);
        return null;
    }
    const counts = text ? JSON.parse(text) : {};
    counts.opened = (counts.opened || 0) + 1;
    await api.writePluginFile('counts.json', JSON.stringify(counts));
    return counts.opened;
}

api.registerCommand({
    id: 'open-count',
    title: '押した回数を数える',
    run: async () => {
        const n = await countUp();
        if (n !== null) alert(`${n} 回目です`);
    }
});
```

### 入力のあと少し待ってまとめて保存する

打つたび・押すたびに保存すると、保存先への書き込みが増えます。`schedulePendingSave` で「最後の操作から少し待って1回だけ保存する」予約を置けます。予約が残ったままページを離れる時・プラグインを止める時は、アプリがその場で実行するので、入力は捨てられません。

ただし、ページを離れる時（`reason` が `'leave'`）に確実に終わるのは、同期で終わる処理だけです。保存先への書き込みは、終わるのを待たずにページが閉じられることがあります。そこで、端末に控えを書いておき、次に開いた時に送ります。

控えの鍵は、見本のように `<拡張の id>:` で始めてください。同じ端末で別の Asayake アカウントに替わった時に、アプリがその鍵を前の人の控えとしてよけ、前のアカウントに戻った時に戻します。ほかの名前の鍵はよけられず、前の人の控えが別のアカウントへ送られることがあります。設定「同期」の「この端末のデータを消す」でも、ほかの名前の鍵と、プラグインが自分で作った IndexedDB は消えずに残ります。値が `0`・`1`・`true`・`false`・空だけの鍵は、端末の設定とみなして動かしません。

<!-- example: draft-save/activate -->
```js
const KEPT = 'draft-save:count';
let count = 0;

async function send() {
    await api.writePluginFile('count.json', JSON.stringify({ count }));
    localStorage.removeItem(KEPT); // 送れたら控えを消す
}

function save({ reason }) {
    localStorage.setItem(KEPT, String(count)); // 同期で終わる＝離れる時も残る
    if (reason === 'leave') return; // 保存先へは次に開いた時に送る
    return send();
}

// 前に離れた時の控えがあれば送る
const kept = localStorage.getItem(KEPT);
if (kept !== null) {
    count = Number(kept) || 0;
    send().catch((e) => console.warn('控えを送れなかったので次に開いた時にもう一度送る', e));
}

api.registerCommand({
    id: 'draft-save',
    title: '押した数をあとでまとめて保存する',
    run: () => {
        count += 1;
        api.schedulePendingSave('count', save, 1000); // 1秒の間に何度押しても保存は1回
    }
});
```

### 読書ノートのテンプレート

読書ノート（本ごとの Markdown）の本文の雛形を足します。新しく作るメモに最初から入る物と、書く途中で一覧から選んで入れる物の2通りがあります。

<!-- example: memo-template/activate -->
```js
// 新しいメモに最初から入る物（frontmatter は書かない＝アプリが付ける）
api.registerBookMemoTemplate({
    id: 'reading-log',
    label: '読書ログ',
    build(book) {
        return `## ${book.title} を読んだきっかけ\n\n## 感想\n`;
    }
});

// 一覧から選んだ時だけ入れる物。forNew と一覧は bookMemoTemplateApi が 2 のアプリだけにある
if (api.bookMemoTemplateApi === 2) {
    api.registerBookMemoTemplate({
        id: 'quote-only',
        label: '引用だけ',
        forNew: false,
        build: () => '## 引用\n'
    });
}
```

決まり:

- `build(book)` は**同期で本文の文字列を返します**。Promise・文字列以外・空白だけ・例外は「返さなかった」扱いです。
- frontmatter（asin・title・authors・created・updated）はアプリが付けます。プラグインが書いた frontmatter は捨てられます。
- **新しく作る読書ノート**: `forNew`（省略時 `true`）の物を、プラグインの id → テンプレートの id の辞書順に並べ、本文を返した最初の1つを入れます。その本の読書ノートがまだ無い時だけです。全部が返さなかった時は、アプリの雛形（`# 題名`）になります。
- **書く途中で選ぶ**: `forNew` に関わらず、登録した全部がエディタの「テンプレート」の一覧に `label` で出ます。選ぶと、新しく作って未編集なら本文を入れ替え、それ以外はカーソルの行の後ろに足します（書いた文は消しません）。
- 一覧の面はアプリが持ちます。プラグインは自分でボタンを足しません。
- `api.bookMemoTemplateApi` が無いアプリでは `forNew` が効かず、辞書順の最初の1つだけが使われ、一覧もありません。

#### テンプレートを管理する画面

テンプレートを登録したプラグインが `registerSettings` を持っていると、テンプレートの一覧の「テンプレートを管理」と、設定 → 読書ノートの「テンプレートを管理」から、その画面がアプリの全画面の面の中に描かれます。

- この時だけ `render` の第3引数に `ctx = { surface: 'page', setHeader({ title, back }), goBack() }` が来ます。
- 編集の画面では `ctx.setHeader({ title: 'テンプレートを直す', back: 一覧へ戻す関数 })`、一覧に戻ったら `ctx.setHeader(null)` を呼びます。入力欄は、`setHeader` と同じ処理の中で（`await` を挟まずに）描きます。
- `back` を渡した画面で入力欄の中身が変わっていると、「←」・「戻る」・Esc・ほかの画面への移動の前に、アプリが破棄してよいかを確かめます。プラグインの［キャンセル］は `ctx.goBack()` を呼ぶと「←」と同じ動きになります（確かめた後に `back` が呼ばれます）。`goBack` の無い前の版のアプリでは、自分で一覧へ戻します。
- 一覧を直したら、全部を `removeBookMemoTemplate` してから付け直します（一覧はアプリが開くたびに取り直します）。

利用者が作ったテンプレートを `getConfig()` / `setConfig()` に置いて選ばせる実例は、標準の `memo-templates` です（[9章](#9-標準プラグインを実例として読む)）。

### ホームのウィジェット

`registerWidget` でホームにカードを足せます。引数は `id`・`label`・`icon`・`render(host, app, config)` と、大きさの `defaultSpan`（置いた時の幅・既定 6）・`allowedSizes`（選べる大きさ。`'sm'`・`'md'`・`'lg'`・`'xl'` の配列・書かなければ4つ全部）です。アプリにもとから在るウィジェットや、他のプラグインが使っている id では登録されず `null` が返ります。

```js
api.registerWidget({ id: 'unrated-count', label: '未評価の本', icon: 'star', allowedSizes: ['sm', 'md'], render(host) {
    const notes = api.getNotes();
    host.textContent = `${api.getBooks().filter((b) => !notes[b.asin]?.rating).length} 冊が未評価です`;
} });
```

ウィジェットに設定を持たせる時は `settings: { fields: [...] }` を渡します。宣言したウィジェットだけ、カードの「…」に「設定」が出て、アプリが設定の面を描きます（保存ボタンは無く、欄の値を確定した時点で保存）。値は置いたウィジェットごとに別々で、`render` の第3引数 `config` に `key` の名前で届きます。同じウィジェットを2つ置けば、それぞれ別の値を持てます。項目の `type` は3つだけです。

- `'number'`：`min`・`max`・`allowEmpty`（空を許すと値は `null`）・`unit`。整数だけ受け付けます。
- `'text'`：`maxLength`。
- `'shelves'`：本棚を選ぶ。値は本棚のキーの配列（「すべての本」は `'all'`）。今ある本棚に絞って保存します。

知らない `type`・`key` や `label` の無い項目は、警告を出して落とします。カードの中のボタンから設定の面を開く時は `api.openWidgetSettings(host)` を呼びます（自分のウィジェットだけ開けます）。

```js
api.registerWidget({ id: 'unread-goal', label: '積読を減らす', icon: 'target',
    settings: { fields: [{ key: 'limit', type: 'number', label: '目標の冊数', min: 1, max: 1000, allowEmpty: true, unit: '冊' }] },
    render(host, app, config) { host.textContent = config?.limit == null ? '目標なし' : `目標 ${config.limit} 冊`; } });
// カードの中のボタンから開く時: button.addEventListener('click', () => api.openWidgetSettings(host));
```

初めてホームを開く人の並び（並びを一度も保存していない人）にもカードを出したい時は、`defaultLayout: { after?, span?, spanMobile?, config? }` を渡します。`after` に書いた id のカードの直後に入ります（`after` を書かない・その id が並びに無い時は末尾）。幅は `span` です（そのウィジェットの `allowedSizes` の列数のどれか＝3・6・9・12。書かない・選べない数の時は `defaultSpan`。選べない数の時は警告を出します）。`defaultSpan` は、利用者が「ウィジェット追加」で足す時の幅のままです。既に並びを持っている人のホームには足されません。「最初の並びに戻す」を押した時の並びにも入ります。プラグインを無効にすると、既定の並びからも消えます。形が違う時は警告を出し、既定の並びには入れません（ウィジェットの登録はそのまま通ります）。

```js
api.registerWidget({ id: 'my-memo', label: 'メモ', icon: 'pin', defaultLayout: { after: 'today-pick' }, render(host) { /* ... */ } });
```

カードの見出しの右の「…」のメニューに項目を足す時は、`menuItems: [{ id, label, icon?, onSelect }]` を渡します。項目は本体の項目（設定・後ろに追加・外す）の前に、渡した順で並びます（3つまで）。`id` は英小文字・数字で始まり、英小文字・数字・`_`・`-` の32字まで、`label` は1〜20字です。形の違う項目・同じ `id` の2つ目・4つ目からは、警告を出して落とします。押すと、メニューを閉じてカードを描き直した後に `onSelect({ host, config })` が呼ばれます。`host` はその時のカードの中身の要素（`render` に渡したのと同じ種類で、描き直しで新しくなった物）、`config` は置いた1枚の `config` の写しです。`onSelect` の例外と Promise の拒否は、本体がコンソールに出して握ります。

「…」が出ない時があります（ホームの編集モード中・前の置き方の切り替えの時・古い本体）。カードの中に自前のボタンを残すかどうかは `api.widgetMenuAvailable(host)` で決めます。その1枚の「…」に自分の項目が出る時だけ `true` です。古い本体には関数そのものが無いので、`typeof` で見分けます。

```js
api.registerWidget({ id: 'my-memo', label: 'メモ', menuItems: [{ id: 'edit', label: '編集', icon: 'pencil', onSelect: ({ host }) => startEdit(host) }],
    render(host) {
        const inMenu = typeof api.widgetMenuAvailable === 'function' && api.widgetMenuAvailable(host);
        if (!inMenu) { /* カードの中に「編集」のボタンを出す */ }
    } });
```

カードの中に Markdown を出す時は `api.renderMarkdown(text)` で HTML の文字列にします。読書ノートを公開の記事にする時と同じ処理です（生の HTML はエスケープされます。リンクと画像は `http(s)`・`mailto` だけ・リンクは新しいタブで開きます）。単独の改行はそのまま改行になります。包みの要素に class `md-body` を付けると、読書ノートのプレビューと同じ見た目になります。

```js
const view = document.createElement('div');
view.className = 'md-body';
view.innerHTML = api.renderMarkdown(text); // 空の文字列なら '' が返る
host.appendChild(view);
```

### 自動の本棚

`registerSmartShelf` で、条件で中身が決まる本棚を左ナビの「すべての本」の下に足せます。引数は `id`（英小文字・数字・`-` の40字まで）・`label`・`icon`・`match(book, note)` と、任意の `sort(a, b)`・`description`・`emptyText` です。`match` が `true` を返した本だけが入ります（除外した本は渡されません）。`sort` の `a`・`b` は `{ book, note }` で、書かなければ取得日の新しい順です。`description` は本棚の画面の題の下に出す説明（なぜこの本が入ったか）、`emptyText` は0冊の時の文です。

本棚のデータには書かれず、手で本を足す・外す・並べ替えることはできません。★やメモが変わると中身は自動で入れ替わります。URL は `#/bookshelf/~<id>` で、プラグインを無効にすると左ナビから消えます。同じ `id` が既に在る時は登録されず `null` が返ります。標準の「自動の本棚」（`plugins-sample/smart-shelves`）が「お気に入り」（★5 の本）を足しています。

<!-- example: unrated-shelf/activate -->
```js
if (typeof api.registerSmartShelf !== 'function') return; // 口の無い古い版のアプリでは何もしない
api.registerSmartShelf({
    id: 'unrated', label: 'まだ★を付けていない本', icon: 'star-off',
    description: '★を付けていない本が自動で入ります',
    match: (book, note) => !note || !note.rating,
});
```

## 6. manifest.json リファレンス

| 項目 | 型 | 必須 | 説明 |
|---|---|---|---|
| `id` | string | ✓ | 一意な名前（kebab-case 推奨）で、フォルダ名と同じにする。 |
| `name` | string | | 一覧と、追加する時の確認の画面に出る表示名。 |
| `version` | string | | 一覧に出る版（semver 推奨）。 |
| `description` | string | | 一覧に1行で出る説明で、一覧の絞り込みの対象になる（スマホで切れないのは20字くらいまで）。 |
| `about` | string | | プラグインのページの「説明」に出す全文（何をする物か・どこで使うか）。無い時は `description` を出す。 |
| `whenOff` | string | | プラグインのページの「有効」の下に出す文（オフの間に何が無くなるか）。無い時は「オフの間、このプラグインの機能は使えません。」を出す。 |
| `icon` | string | | [Lucide](https://lucide.dev/icons/) のアイコン名（例 `"hand"`）。 |
| `files` | string[] | | URL から追加する時に取得するファイル（既定 `["index.js"]`）。 |
| `dependencies` | string[] | | 依存する他のプラグインの id で、どれかが無効なら読み込まない。 |
| `publishable` | boolean | | 公開ページに `data/publish.json` の中身を出すか（既定 false）。 |
| `categories` | string[] | | 差し込み口の種類。入れた直後の知らせに、使える所として出す。 |

補足:

- `id`: URL から追加する時は、`id` が無いとエラーになります。手動で置いた時はフォルダ名が id として使われるので、食い違うと無効にできなくなります。
- `icon`: `addUIButton` で `iconName` を書かなければこれが使われます。一覧とプラグインのページにも出ます。
- `files`: `manifest.json` は常に取得されるので書かなくてかまいません。読み込まれるのは `index.js` だけです（他のファイルは保存先に写るだけ）。
- `dependencies`: 依存先を自動では入れません。依存先が先に `activate` される保証もありません。
- `publishable`: `data/publish.json` に `{ "footerNote": "文字列" }` を置くと、公開ページの各頁の足元にその文が出ます（文字はアプリがエスケープします）。読むのは `footerNote` だけで、公開ページでプラグインのコードは動きません。
- `categories`: 値は `command` / `widget` / `detail` / `view` / `theme` / `button` / `filter` / `export` / `settings` / `memo` / `shelf` / `article`。書かなくても、有効にした時の登録内容から推定されます（`view` と `theme` は推定されません。見た目を変えるプラグインは `theme` を書きます）。
- `manifest.json` が JSON として読めない時、そのプラグインは一覧に出ず、読み込まれません。

## 7. API リファレンス

`activate(api, manifest)` の `api` はプラグインごとの API です。ここで登録した物は、プラグインを無効にした時に**すべて自動で外れます**。

### 読み取り

| メソッド | 返り値 | 説明 |
|---|---|---|
| `getBooks()` | Book[] | 全蔵書の配列の写し（中の Book は書き換えない）。 |
| `getBook(asin)` | Book \| null | ASIN で1冊を返す（書き換えない）。 |
| `getNotes()` | { asin: Note } | ひとこと・評価の辞書の写し。 |
| `getNote(asin)` | Note \| null | 1冊分の Note（`rating`・`memo`）の写し。 |
| `getReadState(bookOrAsin)` | ReadState \| null | 読了か・読了の日・日の出どころ。蔵書にもメモにも無い本は null。 |
| `getBookshelves()` | Bookshelf[] | 全本棚の写しで、`books` は除外していない本だけ。 |
| `getBookshelf(internalId)` | Bookshelf \| null | internalId（無ければ slug）で本棚を返す。 |
| `getBookshelfBySlug(slug)` | Bookshelf \| null | slug で本棚を返す。 |
| `getCurrentBookshelf()` | Bookshelf \| null | いま開いている本棚の写しで、`books` は除外していない本だけ。ホーム・検索・「すべての本」では null。 |
| `getAmazonUrl(bookOrAsin, affiliateId?)` | string \| null | Amazon の商品の URL。 |
| `getProductImageUrl(bookOrAsin)` | string \| null | 表紙の画像の URL。 |
| `effectiveAsin(bookOrAsin)` | string \| null | 表示・リンクに使う ASIN（`updatedAsin` を優先）。 |

- `bookOrAsin` は Book でも ASIN の文字列でもかまいません（持っていない本の ASIN も渡せます）。
- `getAmazonUrl` は `affiliateId` を省くと利用者の設定のタグを付け、`null` を渡すとタグを付けません。
- `getBookshelf`・`getBookshelfBySlug`・`getCurrentBookshelf` の `books` も、除外していない本だけです。

**Note の欄**（`getNote`・`getNotes` が返す1冊分。無い欄は「無い」で、空の値は入りません）

| 欄 | 型 | 説明 |
|---|---|---|
| `rating` | number | ★の数（0 は★なし）。 |
| `memo` | string | ひとこと。 |
| `ratedAt` | string | ★を初めて付けた時刻（ISO 8601・UTC）。★の付け直しでは変わらず、★を外すと消えます。**無い＝日付不明**（この欄ができる前に付けた★など）。 |
| `memoAt` | string | ひとことを最後に書いた時刻（ISO 8601・UTC）。メモを空にすると消えます。**無い＝日付不明**。 |
| `readDate` | string | 利用者が手で入れた読み終えた日（暦の日 `'YYYY-MM-DD'`）。★の有無に依らず入れられ、入れた本は読了になります。★を付けても外しても変わりません。**無い＝手で入れていない**。 |
| `readMark` | string | 利用者が手で選んだ読了の印。`'none'`（なし＝読んでいない）か `'unknown'`（不明＝読んだが日は分からない）の2つ。★を付けても外しても変わりません。`readDate` とは片方だけが入ります。**無い＝手で選んでいない**（★・`readStatus` から決まります）。 |

- 日付の欄（`ratedAt`・`memoAt`・`readDate`）と `readMark` はアプリだけが書きます。`updateNote` に渡しても無視されます。
- 知らない欄も、そのまま保存先に残ります。

**ReadState**（`getReadState` の返り値）

| 欄 | 型 | 説明 |
|---|---|---|
| `read` | boolean | 読了か。★が1つ以上、Kindle で読み終えた本（`readStatus` が `'READ'`）、または利用者が読了日（`readDate`）を入れた本なら true。★を外しても読了日が在れば読了のままです。利用者が手で選んだ「なし」「不明」（`readMark`）は★・`readStatus` より先です（「なし」は false・「不明」は true）。読了日（`readDate`）が在ればそれが先です。 |
| `readAt` | string \| null | 読了の日（ISO 8601）。`readDate` → `ratedAt` の順で採り、どちらも無ければ null（日付不明）。手で選んだ「不明」の本は★を付けた日を使わず null です。`readDate` は、見る端末のその日の正午の時刻で返します（`new Date(readAt)` の年・月・日が入れた日と合います）。手に入れた日（`acquiredTime`）は使いません。読了でない本は null。 |
| `source` | string \| null | `readAt` の出どころ（`'readDate'`・`'ratedAt'`）。日付不明なら null。 |

<!-- example: read-this-year/activate -->
```js
// 今年読み終えた本を数える。日付の分からない読了 (readAt が null) は数えず、別に数えて見せる
function countRead() {
    const year = new Date().getFullYear();
    let thisYear = 0;
    let unknown = 0;
    for (const b of api.getBooks()) {
        const s = api.getReadState(b);
        if (!s || !s.read) continue;
        if (!s.readAt) unknown += 1;
        else if (new Date(s.readAt).getFullYear() === year) thisYear += 1;
    }
    return { thisYear, unknown };
}

api.registerCommand({
    id: 'read-this-year',
    title: '今年読んだ本を数える',
    run: () => {
        const { thisYear, unknown } = countRead();
        alert(`今年 ${thisYear} 冊（日付の分からない読了 ${unknown} 冊は数えていません）`);
    }
});
```

### 書き込み・画面の移動

| メソッド | 説明 |
|---|---|
| `updateNote(asin, partial)` | Note に重ねて保存する（Promise）。 |
| `openBook(asin)` | 本の詳細を開く（持っていない本では何もしない）。 |
| `openBookshelf(slug)` | 本棚を開く。開いた後に入れた自分の絞り込みは、利用者が本棚を開き直した時に外れる（`registerActiveFilter` の `reset`）。 |
| `openOverlay({ title?, content?, size?, onRequestClose? })` | アプリと同じ閉じ方の画面を開く。 |
| `refreshUI()` | 絞り込み・並べ替え・描画をやり直す。 |

- `updateNote`: 保存できたら `note:updated` を出して描き直します。保存に失敗すると reject され、イベントは出ません。
- `openOverlay`: `content` は Node か文字列、`size` は `'sm'` か `'md'`（既定）。返り値は `{ element, close }`（`element` は本文の枠）。同じプラグインで2つ目を開くと前の画面は消えます。
- `openOverlay` の `onRequestClose(reason)` が `false`（か false になる Promise）を返すと閉じません（破棄の確認に使う）。`reason` は × と Esc が `'button'`、枠外が `'backdrop'`、`close()` が `'program'` です。
- `refreshUI`: 絞り込みのプラグインで、切り替えた後に呼びます。

### 差し込み口の登録

| メソッド | 説明 |
|---|---|
| `registerCommand({ id, title, icon?, keywords?, run })` | ⌘K にコマンドを足す。 |
| `removeCommand(id)` | コマンドを外す。 |
| `addUIButton({ id, label, title?, iconName?, onClick })` | 左ナビの下にアイコンのボタンを足す。 |
| `removeUIButton(id)` | ボタンを外す。 |
| `setUIButtonActive(id, isActive)` | ON/OFF のボタンの点灯を切り替える。 |
| `injectCSS(id, css)` | CSS を足す（同じ id なら置き換える）。 |
| `removeCSS(id)` | 足した CSS を外す。 |
| `registerDetailSection({ id, render })` | 本の詳細の末尾に節を足す。 |
| `removeDetailSection(id)` | 節を外す。 |
| `registerWidget({ id, label, icon?, defaultSpan?, allowedSizes?, settings?, defaultLayout?, menuItems?, render })` | ホームにウィジェットを足す。`defaultLayout` で既定の並びにも入る。`menuItems` でカードの「…」に項目を足す。 |
| `renderMarkdown(text)` | Markdown を HTML の文字列にする（読書ノートを公開の記事にする時と同じ処理）。 |
| `widgetMenuAvailable(el)` | 自分のウィジェットの1枚（`el` は `host` かその中）の「…」に、`menuItems` の項目が出るか（boolean）。カードの外・自分のでない・項目が無い・「…」が出ない形は `false`。 |
| `openWidgetSettings(el)` | 自分のウィジェットの設定の面を開く（`el` は `render` に渡された `host` かその中の要素）。 |
| `setWidgetConfig(el, partial)` | 自分のウィジェットの、置いた1枚（並びの行）の `config` に `partial`（素のオブジェクト）を混ぜて保存する。描き直さない。同じウィジェットを2枚置けば別々の `config` を持つ。戻り値は `Promise<boolean>`（自分のウィジェットでない・保存できない時は `false`）。 |
| `removeWidget(id)` | ウィジェットを外す。 |
| `registerBookFilter(fn)` | 蔵書の一覧を絞り込む関数を足す。 |
| `registerActiveFilter({ isActive, reset?, label? })` | 「いま絞り込み中か」をアプリに伝える。`label` を渡すと、本棚の頭の下に条件の札が出る。 |
| `removeActiveFilter(entry)` | `registerActiveFilter` の返り値を渡して外す。 |
| `registerFilterItem({ id, label, options, match, defaultShown?, disabledReason?, onOpen? })` | 本棚のしぼり込みに項目を足す。返り値は `{ id, refilter() }`。 |
| `removeFilterItem(id)` | 足した項目を外す。 |
| `registerExportTransform(fn)` | バックアップの書き出しのデータを変える関数を足す。 |
| `registerBookMemoTemplate({ id, label?, build, forNew? })` | 読書ノートのテンプレートを足す。 |
| `removeBookMemoTemplate(id)` | テンプレートを外す。 |
| `registerSmartShelf({ id, label, icon?, match, sort?, emptyText?, description? })` | 自動の本棚（条件で中身が決まる本棚）を足す。`match(book, note)` が `true` の本だけが入る。`description` は本棚の画面の題の下に出す説明（なぜこの本が入ったか。例「★5 を付けた本が自動で入ります」。無い時は本体の決まった字）。返りは `{ id, key }` か `null`。本棚のデータには書かれず、手で本を足す・外すことはできない。 |
| `removeSmartShelf(id)` | 自動の本棚を外す。 |
| `bookMemoTemplateApi` | テンプレートの版の印（関数でなく数）。 |
| `registerArticleLayout({ id, label, description?, icon?, swatch? })` | 記事エディタの「見た目」のレイアウトの一覧に項目を足す。 |
| `registerArticleColor({ id, label, description?, icon?, swatch? })` | 記事エディタの「見た目」の色の一覧に項目を足す。 |
| `registerSettings(render)` | このプラグインの設定の画面を描く関数を登録する。 |

- `registerCommand`: `run()` は ⌘K を閉じてから呼ばれます。同じ id のコマンドが（他のプラグインの物でも）在ると登録されず `null` が返ります。`icon` の既定は `puzzle`。
- `addUIButton`: `id`・`label`・`onClick` が要ります。`label` は画面に出ず、`title` が押す前の説明に出ます。`iconName` を書かなければ manifest の `icon` です。同じ id のボタンが在ると、新しく作らずそれを返します。
- `injectCSS`: プラグインが自分で作った要素にだけ当ててください。無効にすると自動で外れます。
- `registerDetailSection`: `render(host, book, ctx)`、`ctx = { app, asin, bookshelf }`（`bookshelf` は開いた本棚・ホーム・検索から開くと null）。`host` を空のままにすると節の枠ごと出ません。同じ id は `null`。
- `registerWidget`: `render(host, app, config)`。ホームがまだ無い時と、id が使われている時は `null` を返します。`allowedSizes` は `'sm'`（3列）・`'md'`（6列）・`'lg'`（9列）・`'xl'`（12列）から選びます（古い `allowedSpans` の列数の配列も受け付け、近い大きさに読み替えます）。プラグインを無効にしている間も、ホームに置いた位置は残ります。`defaultLayout` は並びを一度も保存していない人と「最初の並びに戻す」だけに効きます。
- `renderMarkdown`: 返りは HTML の文字列（空・`null` は `''`）。包みに class `md-body` を付けて `innerHTML` に入れます。
- `registerBookFilter`: `fn(books) => books` を絞り込みの最後に順に当てます。配列以外を返す・例外を投げると、その関数は無視されます。1つずつ外す口は無く、無効にした時にまとめて外れます。
- `registerActiveFilter`: 絞り込みで0件になった時の文言と「すべて解除」が正しく出ます。`reset()` は状態を戻すだけにし、描き直さず、何度呼ばれても同じ結果にします。別の本棚へ移った時・利用者が「すべて解除」を押した時のほか、自分が `openBookshelf` で開いた本棚を利用者が開き直した時（ホームから戻る・左の列で押す）にも、自分の分だけ呼ばれます。本の詳細から戻った時は呼ばれません。`label`（字か、字を返す関数）と `reset` の両方を渡すと、効いている間だけ条件の札が出て、× はその `reset` だけを呼びます。まとめ表示のような表示の切り替えでは `label` を渡しません（札がいつも出たままになるため）。
- `registerFilterItem`: 項目はアプリの項目の後ろに並び、設定 → 表示「しぼり込みに出す項目」にも行が出ます。`options` は `[{ value, label }]`、`match(book, selected)` は選んだ値（Set）のどれかに当たれば `true` を返します（項目の中は「どれか」、項目どうしは「全部」）。`defaultShown({ hasNonManual })` は設定で選ぶ前に出すか。`disabledReason()` が空でない字を返す間は選べず、その字が見出しの右に出て、絞り込みは効きません。`onOpen()` は絞り込みを開いた時に呼ばれます（データはここで読む）。データが変わったら `refilter()` を呼びます（その項目で絞っている時だけ描き直ります）。id がアプリの項目と同じ・形が足りない時は `null` です。無効にすると項目は外れ、選んでいた値も外れます。
- `registerExportTransform`: `fn(state) => state` を順に当てます。効くのは設定からのバックアップの書き出しだけで、公開ページには効きません。
- `registerBookMemoTemplate`: 決まりは [5章の読書ノートのテンプレート](#読書ノートのテンプレート)。登録済みの id は `null`。
- `bookMemoTemplateApi`: 今は `2`（`forNew` と一覧がある）。
- `registerArticleLayout`・`registerArticleColor`: 選べるのは、アプリが描ける色の id（公式のプラグイン「記事の配色」が足す12色）だけです。それ以外の色とレイアウトは選べません（公開ページの側の描画がまだのため）。組み込みと同じ id・登録済みの id は `null`。
- `registerSettings`: `render(host, api)` が、設定 → プラグイン → そのプラグインのページで呼ばれます（有効な時だけ）。テンプレートの管理の画面からも呼ばれます（[5章](#テンプレートを管理する画面)）。

### 設定・ファイル・イベント

| メソッド | 説明 |
|---|---|
| `getConfig()` | このプラグインの設定の写しを返す。 |
| `setConfig(partial)` | 設定に重ねて保存する（Promise）。 |
| `writePluginFile(rel, text)` | `plugins/<id>/data/<rel>` に書く（Promise）。 |
| `readPluginFile(rel)` | 同じ場所から読む（Promise\<string \| null>）。 |
| `listPluginFiles(dir?)` | `plugins/<id>/data/<dir>` の直下のファイル名の配列を返す（Promise\<string[]>）。`dir` を省くと `data/` の直下。 |
| `deletePluginFile(rel)` | `plugins/<id>/data/<rel>` を消す（Promise）。無いファイルを消しても成功です。 |
| `openMarkdownEditor({ title, value, placeholder?, onChange?, onDone?, onClose? })` | 読書ノートと同じツールバー付きの全画面の面を開く（Promise\<{ close(), getValue(), setValue(text) } \| null>）。 |
| `schedulePendingSave(name, fn, ms)` | `ms` ミリ秒後に `fn` を1回実行する予約を置く（同じ `name` は前の予約を置き換える）。置けたら `true`。 |
| `flushPendingSave(name)` | その予約を今すぐ実行する。実行したら `true`、予約が無ければ `false`。 |
| `hasPendingSave(name)` | その予約が残っているか。 |
| `getHighlights(asin)` | その本の Kindle のハイライトを返す（Promise\<object \| null>）。`{ title, author, items, declared, limited, limitedNote, importedAt }`。`items` は `{ text, note?, location?, page?, color? }` の配列。 |
| `getHighlightsInfo()` | ハイライトの取り込みの概要を返す（Promise\<object \| null>）。`{ importedAt, stats: { books, items, limitedBooks } }`。 |
| `getHighlightAsins()` | ハイライトが1件以上在る本の ASIN の集まりを返す（Promise\<Set \| null>）。 |
| `on(event, handler)` | イベントを購読し、外す関数を返す。 |
| `off(event, handler)` | 購読を外す。 |

- `setConfig`: 保存先にも保存され、端末どうしで同期します。
- `writePluginFile`: 保存先が未接続だと例外です。`rel` に `..` は使えません。
- `listPluginFiles`・`deletePluginFile`: 保存先が未接続の時と読めない時は例外です（`readPluginFile` と同じ）。`..` は使えません。消すのは書く時と同じ順番の道を通ります。
- `openMarkdownEditor`: 「完了」・Esc・戻るで `onDone(text)` を呼んで閉じます。`onDone` が `false` を返すか例外の時は閉じません（保存に失敗した時に打った字を残すため）。「キャンセル」は、変わっていれば確認の後に `onChange(開いた時の本文)` で元に戻して閉じます（`onDone` は呼びません）。打つたびに `onChange(text)` が呼ばれます。同時に開けるのは1つで、もう開いている時とエディタを読めない時は `null` です。どの閉じ方でも、閉じた後に `onClose()` が1回呼ばれます。プラグインが止められると面は閉じます。スマホでキーボードが出ている間は、本文の欄がキーボードの上で終わります。
- `readPluginFile`: **ファイルが無い時だけ `null`** です。読めない時（通信・権限）と保存先が未接続の時は例外になります。保存先の種類に関わらず同じです。
- `getHighlights`・`getHighlightsInfo`: アプリが取り込んだ Kindle のハイライト（読むだけ）。取り込んでいない時とその本が無い時は `null` です。読めない時と保存先が未接続の時は例外になります（`readPluginFile` と同じ）。`limited` が `true` の本は、Amazon 側の上限で取り切れていないかもしれない本です。変わった時は `highlights:updated` が出ます。
- `on`: 無効にした時は自動で外れます。
- `schedulePendingSave`: `name` は英数字と `_` `.` `-` の1〜64字、`ms` は 0〜60000（書かない・数でない時は 400）。合わない引数は警告を出して `false` を返します。予約はプラグインごとに別で、他のプラグインやアプリの予約には触れません。`fn` には `{ reason }` が届きます。`reason` は、時間が来た時 `'timer'`・`flushPendingSave` から `'flush'`・ページを離れる時 `'leave'`・プラグインを止める時（無効にした・入れ直した）`'unload'` です。
- ページを離れる時（`'leave'`）に確実に終わるのは同期で終わる処理だけです。保存先への書き込み（`setConfig`・`writePluginFile`）は待たずに閉じられることがあるので、端末に控えを書き、次に開いた時に送ります（[5章](#入力のあと少し待ってまとめて保存する)）。

## 8. イベント一覧

`api.on(event, handler)` で購読します。ハンドラの中の例外はアプリが受け止めるので、アプリは止まりません。

| イベント | payload | 出る時 |
|---|---|---|
| `book:added` | `{ book, reason? }` | 本を手で足した時と、除外を解除した時。 |
| `book:removed` | `{ asin, reason }` | 本を削除した時（`'deleted'`）と除外した時（`'excluded'`）。 |
| `book:updated` | `{ book, prev }` | 予約済みで、今は出ない。 |
| `books:changed` | `{}` | 保存先から読み直す等で、蔵書がまとめて入れ替わった時。 |
| `bookshelf:created` | `{ meta }` | 本棚を作って保存した時と、消した本棚を［元に戻す］で戻した時。 |
| `bookshelf:updated` | `{ meta, prev }` | 本棚を直した時。 |
| `bookshelf:removed` | `{ internalId, meta }` | 本棚を消した時。 |
| `note:updated` | `{ asin, note }` | ひとことを保存した時、★（評価）を付けた・外した時、`updateNote` の時。 |
| `export:before` | `{ state }` | バックアップの書き出しで変換を当てる直前。 |
| `export:after` | `{ result }` | 同じく変換を当てた後。 |
| `sync:completed` | `{}` | 本・本棚・メモ・設定の変更が保存先に届いた時。続けた変更はまとめて1回。 |
| `highlights:updated` | `{ importedAt?, stats?, reason }` | Kindle のハイライトを取り込んだ時（`reason: 'import'`）と、保存先から読み直した時（`'reload'`）。 |
| `ui:books-rendered` | `{ view, changed? }` | 本の一覧を描き終えた時。 |
| `ui:book-detail-rendered` | `{ asin, book, container }` | 本の詳細を描き終えた時。 |
| `ui:book-modal-opened` | `{ asin }` | 非推奨で、`ui:book-detail-rendered` の直後に出る古い名前。 |

補足:

- `book:added`: 除外の解除の時は `reason: 'unexcluded'` が付きます。`book` は写しです。
- `book:removed`: まとめて除外した時も1冊ごとに出ます。除外した本は本棚の `books` からも見えなくなります（所属は残り、解除すると戻ります。`bookshelf:updated` は出ません）。除外の直後に［元に戻す］を押した時も、`reason: 'unexcluded'` の `book:added` が1冊ごとに出ます。
- `bookshelf:removed`: 下の本棚もまとめて消えた時は、1つずつ出ます。利用者が［元に戻す］を押すと、戻った本棚の `bookshelf:created` が1つずつ（親が先）出ます。`internalId` は消す前と同じです。
- `note:updated`: メモを公開に出すかどうかの切り替えでは出ません。
- `sync:completed`: アプリが本・本棚・メモ・設定の変更を保存先へ送り終えた時に出ます。変更の少し後にまとめて送るので、続けて変更した時は1回だけ出ます。保存に失敗した時と、保存先につないでいない時は出ません（次に送り終えた時に出ます）。変更が無くても出ることがあるので、ハンドラは何度呼ばれてもよい作りにしてください。`writePluginFile` で書いたファイルは、返した Promise が解決した時点で保存先に届いています（このイベントを待つ必要はありません）。
- `ui:books-rendered`: `changed` は描き直した本の数で、付かない時もあります。

## 9. 標準プラグインを実例として読む

アプリに最初から入っている標準プラグインも、このガイドと同じ API だけで書かれています。ソースは [`plugins-sample/`](../plugins-sample/) にあります。

| id | 何の実例か |
|---|---|
| [`author-grouping`](../plugins-sample/author-grouping/index.js) | `registerDetailSection`（本の詳細の節） |
| [`dark-theme`](../plugins-sample/dark-theme/index.js) | `injectCSS` と `registerCommand`（CSS とコマンド） |
| [`highlights-builtin`](../plugins-sample/highlights-builtin/index.js) | `registerDetailSection` で、データの無い本では節を出さない書き方。`getHighlights` で読み、`highlights:updated` で開いている節を描き直す書き方。`registerFilterItem` と `getHighlightAsins` で、しぼり込みに「ハイライト」を足す書き方 |
| [`series-grouping`](../plugins-sample/series-grouping/index.js) | `registerBookFilter` と `registerActiveFilter`（絞り込み） |
| [`memo-templates`](../plugins-sample/memo-templates/index.js) | `registerBookMemoTemplate` と `registerSettings`（テンプレートと管理の画面） |
| [`widget-pack`](../plugins-sample/widget-pack/index.js) | `registerWidget`（ホームのウィジェット・大きさごとに出す件数を変える）と、`registerBookFilter`・`registerActiveFilter` で「すべて見る」を開く書き方。年間読書目標・まだ読んでいない本は `getReadState` で読了を決め（式を書かない）、目標の冊数は `registerWidget` の `settings`（置いたウィジェットごと・「…」の「設定」で変える）。ピン留めメモは `schedulePendingSave` と `readPluginFile`・`writePluginFile` で、本文を端末と保存先の両方に置き、別の端末の本文と突き合わせる書き方（`reconcilePinnedMemo`） |
| [`article-colors`](../plugins-sample/article-colors/index.js) | `registerArticleColor`（記事の配色の選択肢）。足すのは選ぶ口だけで、色の値はアプリが持つ |

標準プラグインの更新は、アプリが配布中の物と保存先の物の中身を比べて「更新あり」を出します（自分で作ったプラグインには、この知らせはありません）。

## 10. デバッグのコツ

- **ブラウザの DevTools のコンソールが基本です**。読み込みの成否は `[pluginLoader] <id> v<version> 読み込み完了` / `読み込み失敗:` のログで分かります。イベントのハンドラ・ウィジェット・節の `render` の中の例外も、アプリが受け止めて `console.error` に出します。
- **読み込みに失敗した時**: そのプラグインは飛ばされ、他のプラグインとアプリは動き続けます。理由は設定 → プラグインの、そのプラグインのカードに「読み込み失敗」として出ます。依存先が無い時は「依存プラグイン不足: <id>」です。
- **`activate` が見つからない**: `index.js` に `activate` の named export も default export も無いと、警告が出て何も登録されません。ES Module として書けているか（`export function activate` があるか）を見てください。
- **有効・無効**: 設定 → プラグインのスイッチで切り替えます。無効にすると登録した物（コマンド・ボタン・CSS・イベント等）がまとめて外れます。「無効 → 有効」で登録と解除が対で動くかも確かめてください。
- **コンソールで試す**: `window.bookshelfAPI.getBooks().length` のように、読み取りの API をその場で試せます。
- **`writePluginFile` が失敗する**: 保存先が未接続だと例外になります。先に設定で保存先（Asayake アカウント / GitHub / この端末のフォルダ）を選んでください。
- **後始末**: `injectCSS` で足した CSS は無効にした時と入れ直した時に自動で外れます。`<style>` を自分で `document.head` に足した時や、MutationObserver・タイマーを使った時は、`deactivate` で自分で外してください。

## 11. より詳しい仕様

このガイドは、プラグインを作るための入口です。差し込み口の設計の考え方などの詳しい仕様は、アプリの設計書が公開されたら、ここから案内します。
