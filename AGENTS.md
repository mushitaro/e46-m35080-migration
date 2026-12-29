# E46 M35080 /// MIGRATION

<!-- BEGIN:tsunagi-m — tsunagi-m の scripts/check.mjs --write が書く。手で直さない -->
## TSUNAGI///M

このリポジトリは **E46 M35080 /// MIGRATION**。TSUNAGI///M の MIGRATION カテゴリのアプリ（ACW 群）。

- TSUNAGI///M は、ツール（七つのカテゴリのアプリ）、M の土台、土台の上の Mainstay、M の接点でできている（運営者、2026-11-12。七つ目の MANA は 2026-12-21 に足した）。**土台**は、本人・利用権・委任とエンジンの口を、全部の Mainstay に同じ口で出す。本番は `tsunagi-m.pages.dev` で本人・利用権・委任を持ち、m3 は 2026-11-28 からそのクライアント（住所 `m.tsunagi.app` はまだ向けていない）。**Mainstay** は、M の道具を自分の事業で回す会社（今は **m3** と **GREN BLUE**）。m3 に特別な入口は無い。**接点**は二つ：**Matrix** は LLM とツール、**Manifold** は車とオーナーをつなぐ。
- カテゴリごとに PUBLIC 群と ACW 群（AGENTS Co-WORKS）があり、どちらも誰でもサインインせずに使える（運営者、2026-12-02）。見える所では「ACW 版」と呼び、識別子（`preview`、`owner_preview`、`/mcp/works`）は変えない。AI を使える機能（Matrix コネクタ、SYNC、記録の送信）は、MESH で MOROMI を仕込んでサインインした人のもの（利用権 `owner_preview`）。Matrix の public はログイン不要のロジックだけで、Matrix コネクタはその人が開いている ACW 版をその人の AI と動かす。
- 書き込み・フラッシュと、新しい機器の接続の許可は、アプリの画面で人が行う。LLM のツールにしない。画面で一度許可したケーブルのつなぎ直しと切断、ACW 版どうしの切り替えは、オーナーが声で頼めばよい（運営者、2026-10-28）。
- 開発の規範は tsunagi-m リポジトリの Skill で、正本はそこだけ。最初に `tsunagi-m` を読み、その索引から場面の Skill を選ぶ。Claude ではプラグイン `tsunagi-m`、ほかのクライアントでは `../tsunagi-m/skills/<名前>/SKILL.md`（手元に無ければ GitHub の `mushitaro/tsunagi-m`、private）を読む。このリポジトリに Skill の写しを置かない。
- 仕事を終える前に、`tsunagi-m-project` の「終わった、と言える条件」を通す（コード、コメント、README、この AGENTS.md、docs、Skill、法務文書、カタログ、検査、リリース）。
- ずれの検査：`node ../tsunagi-m/scripts/check.mjs e46-m35080-migration`
<!-- END:tsunagi-m -->

メータ内の M35080 EEPROM を読み書きし、別の個体へ移すツール。Arduino UNO を USB CDC 越しの
SPI ブリッジとして使う。`web/` がアプリ、`firmware/m35080_bridge/` がブリッジ、
`.diagnostics/` にチップの基準値と探索スクリプト。チップを戻したメータは、K+DCAN ケーブルで
DS2 越しに机上で確かめる（TEST）。同じ机上で、症状から基板のどの部分かまで故障を切り分ける
（TEST の CASE。設計と、測っていないことは `docs/DIAGNOSIS.md`）。

## 参照するスキル

指示が無くても、手を動かす前に読む。

| 何を決めるとき | スキル |
|---|---|
| 意匠・レイアウト・ハブ・z-index・文言 | `tsunagi-m-design` |
| 技術選定・リポジトリ構成・検査列・ポート | `tsunagi-m-stack` |
| 環境・配信・命名・アイコン | `tsunagi-m-release` |
| スマホでの実装 | `tsunagi-m-mobile` |

## この repo の決まり

- **EEPROM に書く。**CI はテストが通らなければデプロイしない。この門を外さない。
- `basePath` / `trailingSlash` は GitHub Pages 時代の名残で、他の M ツールの手本ではない。
- 依存が他の repo から離れている（TypeScript ^7 / vitest ^5）。揃える側はこの repo。
- **公開リポジトリ（MIT）。**実車のイメージ・VIN・BMW 由来のデータ・秘密はコミットしない。`scripts/check-public-tree.mjs --staged` と `scripts/check-bmw-data.mjs --staged` を通してからコミットする。
- 環境は ACW 版（AGENTS Co-WORKS、`e46-m35080-migration-preview`）だけ。誰でも使える（`wrangler.jsonc` の `GATE_MODE=open`）。ソースは本番の名前とアイコンを持ち、ACW 版の名前は `build:preview` でビルド後に付ける。識別子は `preview` のまま。
- `web/functions/_owner-gate/*` と `web/lib/sync/owner-sync.ts` は tsunagi-m3 `tools/owner-gate` の複写。ここで編集しない（`npm run gate:verify`）。
- SYNC の API は持ち主を `ownerOf(context.data)` だけから取り、全クエリに `owner = ?`。配信は `npm run deploy` だけ（公開済みの `origin/main` でなければ拒む）。
- **サインインしていなければ何も送らない。**`/api/*` を呼ぶのは `ownerApi()`（`web/lib/sync/ownerApi.ts`）だけで、初回の画面に答えたか（`syncAllowed()`）とゲートの `active` を確かめてから要求を作る。新しく足す経路もこれを通す（`test/previewNotice.test.ts` が見る）。参照データ（`lib/refdata/load.ts`）も同じゲートを先に見る。一度もサインインしていない端末では、送れないエラーの記録を溜めない。
- **初回の画面は免責とお知らせの一つ**（`web/components/PreviewNotice.tsx`、文言は `web/lib/copy/sync.ts`、家族で同じ文は `web/lib/copy/acwCopy.ts`＝SMG2 と同じファイル）。サインインの有無にかかわらず出る。鍵は `preview-notice:v3` と、「今後表示しない」のときだけ `disclaimer:v1`。送る中身が変わったら、文言と m3 のプライバシーポリシー（`#preview`）を一緒に直し、鍵の版を上げる。
- **`/api/ref/*`（参照データ）は、ゲートが開いていても持ち主にだけ出す**（`web/functions/_middleware.ts` の `OWNER_ONLY`。運営者、2026-12-02）。`public/` に他人のデータを置かない。
- MOROMI の案内は RECORDS › SYNC（サインインの所）の一行だけ。ほかの所に置かない。
- README は `README.md`（英語）と `README.ja.md`（日本語）の二本（Skill `tsunagi-m-readme`）。長い説明は `docs/guide.md`、手元の手順は `docs/development.md`。

## 機器へ何を送るか

- **モードは CHIP と TEST**（`web/lib/domain/modes.ts`、ハブ枠の左下の MODE コーナー。TUNER の VE / IDLE と同じ形）。モードがタブ・ケーブル・ハブ・PRACTICE を決める。チップへの書き込み中とメータの診断中は切り替えない。
- **UNO はチップだけ、K+DCAN はメータだけ。**同じ物に二つの機器をつながない。TEST は UNO のポート（USB VID 0x2341 / 0x2a03）を拒む。ファーム（`firmware/`）は TEST のために変えない。
- **チップへの書き込みは一本だけ**：`web/lib/hooks/useM35080Link.ts` の `runWrite`（BACKUP が無ければ拒否 → 書く → 読み返す → 全体を読み直して意図と照合 → 記録）。
- **書く計画も一つだけ**：REWRITE のジョブ（`web/lib/domain/job.ts` の `planJob`）。SOURCE（チップ / ファイル）→ BYTES（HEX で手で変えたバイト。変えてよいバイトは `byteEdits.ts` の `byteLock`）→ VIN → コーディング → 走行距離（WRINC、チップのみ）の順に 1 つの計画にし、確認 1 回・書き込み 1 回。チップ無しでは SAVE EDITED（`savedImage`）でファイルにして後で書く。書き込む処理を増やすときは、別のタブや別の計画を作らずジョブの一部にする（INSPECT もこうして REWRITE に入った）。
- **メータへ送ってよいかを決めるのは `web/lib/kombi/runGate.ts` の `mayRun` だけ**。許可リスト・長さの完全一致・バリアントとベンチ確認の門・針の範囲と 1 歩の上限はここにある。送らない要求（05 / 07 / 0F / 12 など）は builder そのものを作らない。
- **番地の意味は `web/lib/domain/layout.ts`**（数値とアドレスだけ）。late layout はチェックサムで判定し、そうでないイメージには番地の意味を当てはめない。範囲を広げるときは、実チップでの測定（`layoutEvidence` / `ncsEvidence`）を先に。コーディングの門と測定値は `docs/CODING.md`。
- **CASE（故障の切り分け）は、メータへの道を増やさない。**HOLD・CYCLE・WATCH（`web/lib/kombi/hold.ts`・`watch.ts`）は `KombiLink` の今ある関数を呼ぶだけで、テレグラムを自分で組まない。足した読み取りはアナログ（`0B 0A`、KOMBI46 / KOMBI46R）一つ。HOLD は必ず消灯で終わり、STOP（9F）の後には何も送らない。一度に動かすのは一つ、最長 60 秒。
- **CASE の記録は足すだけで、入口は `web/lib/diagnosis/case.ts` の `append` 一つ**。所見は根拠（読み取り・見た結果・測定）と「確かめていないこと」を必ず持つ。提案（`assess.ts`）を所見にするのは人。記録は別の IndexedDB（`m35080-cases`）に置き、SYNC の道（`m35080-odo`）に載せない。**運営者のサーバーには送らない**。ASSISTANT をオンにした持ち主の AI は、問い合わせたときに読み、書き足す（下の「AI の道具」）。サーバーへ送るようにするときは、プライバシーポリシーが先。
- **基板の地図は無い。**`web/lib/domain/clusterBoard.ts` は地図の形と規則だけ（測った日・測定器・基板の状態の無い点は、地図ごと断る）。部品の位置・測定点・期待値を、記憶や写真や一般論から書かない。地図をコミットしない（置き場は運営者が決める。`test/clusterBoard.test.ts` が見る）。
- **推測を実測の顔で出さない。**アナログの各バイトの意味、KOMBIR40 のアナログ、故障メモリの並び、基板の部品の位置と測定点は、まだ測っていない（`docs/DIAGNOSIS.md` の「Not yet measured」）。測るまでは位置（`A0`…）と生のバイトで見せ、名前や期待値を書かない。
- **AI の道具（Matrix、`migration_*`）の表は `web/lib/assist/tools.ts` の一つ、入口は `callTool` の一つ**（段 2。Matrix コネクタ `/mcp/works` から、サインインした持ち主がヘッダーの ACW をオンにしたタブに届く）。決まり（運営者、2026-12-21）はタブが強制する：読むのは AI がいつでも。動かす（`migration_drive`）のは、人が画面で ON THE BENCH を確かめた後、AI が読み返し、人の「いいよ」（`owner_said`）を待ってから。止める（`migration_stop`）のは誰でもいつでも。チップへの書き込み、新しいケーブルの許可、ON THE BENCH の確認、ファイルの保存は道具にしない。道具の答えに VIN を入れない（`scrub`）。道具は画面のボタンと同じフックの関数を呼ぶ。道具を足したら手順書（`guide.ts`）も直す（`test/assistTools.test.ts` が、守りを外すと落ちることと、表と手順書の一致を見る）。
- **ASSISTANT のつなぎは一本**：チケットは `web/lib/assist/ticket.ts` が `ownerApi` で取り、ソケットは `web/lib/assist/bridgeClient.ts` の一つだけが、チケットを持って、このオリジンの `/api/bridge/socket` にだけ開く（`test/previewNotice.test.ts` と `test/assistLink.test.ts` が見る）。道具の手は `web/lib/assist/bench.ts`（画面のボタンと同じフックの関数。照合は EQUAL / DIFFERENT だけで値を持たない）。切り替えはヘッダーの ACW だけ（`web/components/AiSwitch.tsx`。ACW そのものがスイッチで、置き場所は題のすぐ右、左の群。初期はオフ、オンの前にお知らせ。位置は `test/header.test.ts` が見る）。`functions/api/bridge/*` は持ち主にだけ答える。道具の答えに入るものを変えるときは、先に m3 のプライバシーポリシー（アシスタント連携）を直し、お知らせ（`web/lib/copy/assist.ts`）と初回の画面（`web/lib/copy/sync.ts`、鍵は `preview-notice:v3`）を一緒に直す。チケットの鍵（`BRIDGE_TICKET_SECRET`）は土台の CLI が入れる。手で作らない。
- TEST モード（CASE を含む）と REWRITE の CODING 欄は experimental（`web/lib/domain/features.ts` に理由）。昇格は運営者の判断。

## 検査列

`web/` で、この順に：

```
npm run test        # check_ui_tokens → check-bmw-data → verify-ds2-core-sync → verify-line-sync → vitest
npm run typecheck   # app と functions/
npm run build       # 出力をパイプに通さない（終了コードが grep のものになる）
```

ほかに `python -m unittest discover -s tools/refdata`（repo の根で。CI も走らせる）、コミット前の
`--staged` の二つ。CODING 欄と TEST モードは experimental で `next dev` には出ないので、画面の確認は
`npm run build:preview && npm run serve:out`（http://localhost:5050、`.claude/launch.json` の
`m35080-preview-build`）で行う。serve-out は参照データを `REFDATA_OUT` から `/api/ref` で配る
（ACW 版の持ち主と同じ受け取り方。自分のマシンからの要求にだけ答える）。エージェントが画面を確かめる
ときは、`REFDATA_OUT` を合成データのフォルダに向けた別ポートで起動し、実データをツールに通さない。

## vendoring と参照データ

- メータとの通信は二つの写し。`web/packages/mate/`（`mushitaro/mate-tsunagi`：ケーブルと、一往復ずつ運ぶリンク）と
  `web/packages/ds2-next/`（`mushitaro/E46M3-Monitoring-data` の `ds2-next/`：DS2 の枠、読む要求、メータの待ち時間）。
  ここで編集しない。何を取るかは `web/scripts/verify-line-sync.mjs` の `COPIES`、どの版かは `VENDOR.json`。版を替えるのは
  `node scripts/verify-line-sync.mjs --update mate=<clone> ds2-next=<clone>` の一回。取るのは ds2-next の
  `src/` だけ（`src/` の外には SGBD のジョブ名と値の名前がある）。答えを読むのは `lib/kombi/decode.ts` のまま。
- `web/lib/kombi/kombiLink.ts` が Mate の `Link` を持ち、`mayRun` をその門として渡す（送る直前に、聞き直しのたびに聞かれる）。
  ゴングとピエゾは Mate の「書き込み」で、許可 1 つ・送信 1 回。ほかは状態を決めるか読むだけなので聞き直す。
  エラーの番号（`READ_TIMEOUT` ほか。画面・報告・CASE が読む）は `web/lib/kombi/lineError.ts` だけが付ける。
- 部品にまだ無いものは、アプリの側に分けて置く：動かす電文（ランプ・針・出力・ゴング・ピエゾ）は `lib/kombi/actuations.ts`、
  KOMBIR40 は KOMBI46 と同じ相手として話す。UNO はまだ `web/lib/transport/webSerialTransport.ts`（チップに書く道なので、
  実機で試すまで替えない）。
- `web/packages/ds2-core/` は E46M3 /// MONITORING の `packages/ds2-core`（コミット `2468cf2e`）をバイト単位で写したもの。使うのは模擬のメータ（`lib/kombi/simulatedKombi.ts`、PRACTICE と試験）だけで、実物のメータへの道では使わない（`test/vendor.test.ts` が見る）。`web/packages/VENDOR.json` の sha256 と `scripts/verify-ds2-core-sync.mjs`（`npm run test` の中）が照合する。ここで編集しない。上流を直して写し直す。
- **NCS / SGBD 由来のデータ（コーディング定義・ランプや入力の名前）は repo にもビルドにも入れない**（`THIRD-PARTY-NOTICES.md` 3.3）。生成は `tools/refdata/gen_refdata.py`（入力は環境変数、出力は repo の外の `REFDATA_OUT`）、配信は R2 `m35080-refdata` → `/api/ref/<name>`（サインインした持ち主だけ、`private, no-store`）、アプリではメモリ上だけ。訳語は非公開の data repo（`E46M3-Monitoring-data/terms/m35080/`）。
- テストは合成データだけ（`web/test/support/codingDoc.ts` など）。実チップと実定義での照合は環境変数（`NCS_REFDATA` / `M35080_DUMPS`）があるときだけ走り、集計値だけを出す。実ダンプや定義の中身をツールに出力させない。
- コードが NCS のキーワードを名前で引くのは、構造上の鍵（コーディングインデックスなど）に限る。定義の中身（項目・選択肢・ブロックの名前）はコミットしない。
