// 公開の門 (public-gate) の一般の型 (イシュー#845)。公開してよい一般の形だけをここに書く。
// 機械の名前・非公開リポジトリの名前など固有の語はリポジトリの外のファイル (1行1語) に置き、
// BOOKSHELF_PUBLIC_GATE_TERMS か git config bookshelf.publicGateTerms で渡す (CI は secret の中身を
// BOOKSHELF_PUBLIC_GATE_TERMS_TEXT で渡す)。ここに固有の語を書くと、規則そのものが漏れになる。
//
// level: 'block' = 止める側 / 'notice' = 知らせるだけ (MODE が block でも止めない)。
// only: 当てるファイルの拡張子を絞る時の正規表現 (文面には当てない)。

// 止める／警告だけの正本。'warn' の間は block の当たりも警告を出して通す (exit 0)。
// 環境変数 BOOKSHELF_PUBLIC_GATE=block と git config bookshelf.publicGate block は強める方向だけ効く。
export const MODE = 'warn';

// 作り直しの後の新しい根の sha。push する commit がこの子孫でなければ止める (古い履歴を公開へ戻す事故を断る)。
// 空の間はこの検査を飛ばす。git config bookshelf.publicGateRoot でも渡せる (こちらが先)。
export const NEW_ROOT = '';

export const RULES = [
  // 内部のパス
  { id: 'home-path', group: '内部のパス', level: 'block', re: /\/home\/(?!runner\b|user\b|username\b|you\b|me\b)[a-z_][a-z0-9_.-]*\//g,
    fix: 'リポジトリの中の相対パスか、~ にする' },
  { id: 'token-location', group: '内部のパス', level: 'block', re: /(?:~|\$HOME|\/home\/[^/\s]+)\/\.[\w./-]*token\b/g,
    fix: 'token の置き場はリポジトリに書かない' },
  { id: 'xdg-data-path', group: '内部のパス', level: 'block', re: /(?:~|\$HOME|\/home\/[^/\s]+)\/\.local\/(?:share|state)\/[\w.-]+\/[\w./-]*/g,
    fix: '手元のデータ・状態の置き場はリポジトリに書かない' },
  { id: 'windows-user-path', group: '内部のパス', level: 'block', re: /\b[A-Za-z]:[\\/]Users[\\/]|\/mnt\/c\/Users\//g,
    fix: 'リポジトリの中の相対パスにする' },
  // 内部のホスト
  { id: 'tailnet-host', group: '内部のホスト', level: 'block', re: /\.ts\.net\b|\btail[0-9a-f]{5,}\b/g,
    fix: 'ホスト名を書かない' },
  { id: 'private-ip', group: '内部のホスト', level: 'block',
    re: /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3})\b/g,
    fix: '家のネットワークのアドレスを書かない' },
  // 個人情報
  { id: 'gmail', group: '個人情報', level: 'block', re: /[A-Za-z0-9._%+-]+@gmail\.com\b/g, fix: 'メールアドレスを書かない' },
  { id: 'localhost-email', group: '個人情報', level: 'block', re: /[A-Za-z0-9._%+-]+@(?:localhost|[A-Za-z0-9-]+\.(?:local|localdomain|lan|home))\b/g,
    fix: '手元の機械のメールアドレスを書かない' },
  // 鍵の型 (#832 scan832.cjs:19-39)
  { id: 'private-key-block', group: '鍵', level: 'block', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { id: 'aws-access-key-id', group: '鍵', level: 'block', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { id: 'github-token', group: '鍵', level: 'block', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b/g },
  { id: 'github-fine-grained-pat', group: '鍵', level: 'block', re: /\bgithub_pat_[A-Za-z0-9_]{40,}\b/g },
  { id: 'stripe-secret-key', group: '鍵', level: 'block', re: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g },
  { id: 'stripe-webhook-secret', group: '鍵', level: 'block', re: /\bwhsec_[A-Za-z0-9]{20,}\b/g },
  { id: 'stripe-publishable-key', group: '鍵', level: 'notice', re: /\bpk_(?:live|test)_[A-Za-z0-9]{16,}\b/g },
  { id: 'slack-token', group: '鍵', level: 'block', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
  { id: 'google-api-key', group: '鍵', level: 'block', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { id: 'anthropic-key', group: '鍵', level: 'block', re: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g },
  { id: 'openai-style-key', group: '鍵', level: 'block', re: /\bsk-[A-Za-z0-9]{32,}\b/g },
  { id: 'discord-bot-token', group: '鍵', level: 'block', re: /\b[MNO][A-Za-z\d_-]{23,25}\.[A-Za-z\d_-]{6}\.[A-Za-z\d_-]{27,}\b/g },
  { id: 'discord-webhook-url', group: '鍵', level: 'block', re: /discord(?:app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]{20,}/g },
  { id: 'jwt', group: '鍵', level: 'block', re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g },
  { id: 'tailscale-key', group: '鍵', level: 'block', re: /\btskey-[a-z]+-[A-Za-z0-9-]{10,}\b/g },
  { id: 'npm-token', group: '鍵', level: 'block', re: /\bnpm_[A-Za-z0-9]{36}\b/g },
  { id: 'cloudflare-token-assign', group: '鍵', level: 'block', re: /(?:CLOUDFLARE_API_TOKEN|CF_API_TOKEN|CLOUDFLARE_API_KEY)\s*[:=]\s*["']?[A-Za-z0-9_-]{30,}/g },
  { id: 'generic-secret-assign', group: '鍵', level: 'block',
    re: /(?:secret|passwd|password|token|api[_-]?key|client[_-]?secret|private[_-]?key)["']?\s*[:=]\s*["'][A-Za-z0-9+/_=.-]{20,}["']/gi },
  { id: 'url-with-credentials', group: '鍵', level: 'block', re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@"']{1,64}:[^\s/@"']{6,}@[a-z0-9.-]+/gi },
  // 管理用の口の説明・制限の値 (コードには正当に在る語なので md だけ・知らせるだけ)
  { id: 'ops-detail', group: '運用の説明', level: 'notice', only: /\.md$/i,
    re: /\/admin\b|ADMIN_EMAILS|レート制限|rate[ _-]?limit|WRITE_LIMITER/gi },
];

// 文面 (commit の作者・committer のメール) の検査。作者のメールを公開用に替えるまでは知らせるだけ。
export const EMAIL_RULE = { id: 'commit-author-email', group: '文面', level: 'notice',
  ok: /@users\.noreply\.github\.com$|^noreply@anthropic\.com$/i, fix: '作者のメールを GitHub の noreply にする' };

// 門自身のファイルのうち、型の定義そのものを書くこのファイルだけは中身の検査から外す (型の字が当たるため)。
export const SELF_EXEMPT = ['scripts/git/public-gate.rules.mjs'];
