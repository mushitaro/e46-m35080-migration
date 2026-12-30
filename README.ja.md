# E46 M35080 /// MIGRATION

<!-- BEGIN:readme-switch — tsunagi-m scripts/readme.mjs --write; do not edit by hand -->
[English](README.md) | 日本語
<!-- END:readme-switch -->

<!-- readme: reviewed 0.1.0, english a217eaaa8826 -->

BMW E46 のメーターにある EEPROM（M35080）を読み出し、バックアップし、書き換えて、別の個体へ中身を移します。チップを戻したメーターを、机の上で確かめることもできます。TSUNAGI///M の MIGRATION のツールです。

## 使う

<!-- BEGIN:readme-open — tsunagi-m scripts/readme.mjs --write; do not edit by hand -->
- ACW 版（AGENTS Co-WORKS）：<https://e46-m35080-migration-preview.pages.dev/>
- 誰でも、無償で、サインインせずに使えます。
<!-- END:readme-open -->

- 動くところ：PC の Chrome か Edge（Web Serial）。電話、Firefox、Safari には Web Serial がありません。
- 要るもの：チップには、Arduino UNO、SOP8→DIP8 のアダプタ、ブレッドボード（[部品と配線](docs/HARDWARE.md)）。メーターには、K+DCAN ケーブルと 12 V の電源（[ベンチ](docs/BENCH.md)）。手元のファイルだけなら、何も要りません。
- サインインしていないときは、CODING の定義と、TEST のランプ・入力の名前のほかは、下のことが全部できます。この二つは、サインインするか、お手元のファイルを開くと使えます。
- 機器が無くても、PRACTICE で、模擬のチップと模擬のメーターを相手に全部の経路を試せます。

## AI と一緒に

<!-- BEGIN:readme-ai — tsunagi-m scripts/readme.mjs --write; do not edit by hand -->
- **Matrix コネクタ**：開いている ACW 版を、自分の AI と一緒に使えます。[MESH](https://m3.tsunagi.app/mesh) で MOROMI を仕込んだ方のものです。入れ方：[INSTALL](https://github.com/mushitaro/matrix-tsunagi/blob/main/INSTALL.md)。
- **無料の MCP サーバー（MIGRATION）**：渡したファイルを AI が読み、計算します。自分の PC で動き、サインインは要りません：`npx -y matrix-tsunagi mcp migration`
- MOROMI について：[MESH](https://m3.tsunagi.app/mesh)
<!-- END:readme-ai -->

- 無料のサーバーは、この EEPROM のバックアップを読んで何が入っているかを答え、二つを比べます。書き換えません。VIN は出しません。

## できること

どなたでも、サインインせずに：

- **チップを読み出す**（1 KB）。必ず 2 回読んで照合し、走行距離、二つの VIN、チェックサム、番地ごとの中身を見せます。
- **ファイルにバックアップする。** これが済むまで、書き込みは出ません。
- **一つの計画、一回の書き込みで書き換える。** チップの中身か、ファイル（ドナーのものやバックアップ）を元に、手で変えるバイト、VIN、走行距離を加えます。1 バイトごとに読み返し、全体を計画と照合します。
- **チップ無しでファイルを用意する**（SAVE EDITED）。後で書き込めます。
- **バックアップと、書き込みのあとの中身を全部、端末に残す。**
- **ベンチを組む。** 配線図、手順、部品表を、チップとメーターの両方に。
- **メーターを机の上で確かめる**（TEST、実験的）。識別、VIN、走行距離、故障の記録、入力、EEPROM を読み、針を動かし、ランプを一つずつ点け、レポートを保存します。
- **故障を切り分ける**（TEST の CASE、実験的）。ランプや照明のちらつき、針の不具合、再起動を、症状から基板のどの部分かまで絞ります。ランプを点けたまま・針を往復させて人が見て答え、入力と電圧を見張り、根拠と「確かめていないこと」を付けて記録します。記録は端末の中に残り、運営者のサーバーには送りません。
- **コーディングを変える**（CODING、実験的）。お手元の定義のファイルで、同じ一回の書き込みの中で。

MOROMI を仕込んだ方は、サインインすると、加えて：

- **コーディングの定義と TEST の名前**を、ファイル無しで。BMW のデータから作ったものなので、サインインした持ち主にだけ配ります。
- **SYNC** で、記録を自分のアカウントに保存し、別の端末で開く。失敗したときに記録を送り、不具合を調べられます。
- **ASSISTANT**（TEST、実験的）。ヘッダーの題のすぐ右にある `ACW` をオンにすると、自分の AI が Matrix コネクタを通して、机の上の作業を一緒に進めます。メーターと CASE の記録をいつでも読み、記録に書き足します。ランプを点ける・針を振るのは、あなたが画面で ON THE BENCH を確かめ、AI が何を動かすかを読み返し、あなたが「いいよ」と言った後だけです。止めるのは、だれでもいつでもできます。チップへの書き込み、ケーブルの接続、ファイルの保存はできません。答えに VIN、走行距離、EEPROM の中身は入りません。

## 安全

- 書き込む先：基板から外した M35080 のチップに、UNO で。メーターへは、TEST は書き込む要求を送りません。針を動かしランプを点けるのは、机の上にあると答えた後だけです。
- 戻せないもの：走行距離。チップは増やすことしか許さないので、減らせません。使ったチップを 0 km にもできません。
- 書き込む走行距離と VIN は、その車両の本当の値に限ります。載せ替えたメーターに本当の距離を示させるためのツールで、戻すためのものではありません。
- CODING と TEST は実験的です。こうしてコーディングしたチップをメーターに戻した例は、まだありません。TEST のコネクタのピンの番号は、公開の情報一つによります。取り付けたら、走る前に走行距離を確かめてください。
- CASE の提案は、模擬のメーターでしか確かめていません。基板の部品の位置や測る点は持っていません。提案は場所の見当で、修理の判断は測って確かめてからにしてください。
- 読み出したままのファイルを、必ずバックアップとして保管してください。すべて自己責任でお使いください。アプリは、サインインの有無にかかわらず、開く前にこの同意をお願いします。
- PRACTICE は本物と同じように状態を持ちます。模擬のチップは、減らす走行距離を断り、書いたものを覚えています。通信やケーブルの不具合、時間は試せません。できたファイルには印が付きます。
- 新しい機器の許可と書き込みは、人が画面で行います。AI は行いません。

## 仕組み

- UNO は SPI のことだけを知っています（`firmware/m35080_bridge/`）。走行距離、VIN、チェックサム、計画、安全の門は、全部アプリにあります。
- 計画は `web/lib/domain/job.ts` の一つ、書き込みは `useM35080Link.ts` の `runWrite` の一本。メーターへ送ってよいかは `web/lib/kombi/runGate.ts` の `mayRun` が決めます。
- 二本のケーブルを同じ物につなぎません。TEST は UNO のポートを断り、ブリッジは K+DCAN ケーブルを断ります。
- アプリの API への経路は `web/lib/sync/ownerApi.ts` の一つ。`web/functions/` は、ゲート（tsunagi-m3 の写し）とその API で、問い合わせは全部、持ち主で絞ります。

長い話：[仕組みの全部](docs/guide.md)、[UNO のベンチ](docs/HARDWARE.md)、[ブリッジの通信](docs/PROTOCOL.md)、[メーターのベンチ](docs/BENCH.md)、[故障の切り分け](docs/DIAGNOSIS.md)、[コーディングの決まり](docs/CODING.md)、[手元で動かす](docs/development.md)。

関連する記事：[E46 クラスター修理祭り](https://m3.tsunagi.app/memory/e46-cluster-repiar)

## 開発

```bash
cd web && npm install
npm run dev            # http://localhost:5049（リリースと同じ画面）
npm run test           # 画面の決まり → BMW のデータの検査 → ds2-core と Mate の写し → vitest
npm run typecheck      # アプリと functions/
npm run gate:verify    # ゲートが正本と同じか
npm run build          # 静的な書き出し（本番の名前）
npm run build:preview  # ACW 版のビルド
npm run serve:out      # 見る：http://localhost:5050
```

このリポジトリに無いもの：コーディングの定義と、ランプ・入力の名前（BMW のファイルから `tools/refdata/` が作り、外に置きます）、実物のチップから読み出したもの。要るテストは skip します。skip は合格ではありません。何をどこに置くか：[docs/development.md](docs/development.md)。

## リリース

<!-- BEGIN:readme-release — tsunagi-m scripts/readme.mjs --write; do not edit by hand -->
| 環境 | 住所 | 中身 |
|---|---|---|
| ACW | <https://e46-m35080-migration-preview.pages.dev/> | 開発ブランチ |

リリースは、TSUNAGI///M の `tsunagi-m-release` に従います。
<!-- END:readme-release -->

配信は `npm run deploy` だけです。配信先、ゲート、公開ツリー、作業ツリー、`origin/main`、試験、ビルドのどれかが違えば断ります（`web/scripts/deploy.mjs`）。

## プライバシー

サインインしていなければ、ACW 版は何も送りません。ファイル、記録、変更は、端末の中だけにあります。通信は、アプリの取得、新しい版の確認、サインインしているかどうかの確認だけです。サインインしていれば、SYNC で保存した記録と、失敗したときの記録を送ります。どちらもアプリの中で消せます。何を、いつ、なぜ送るかを最初の画面で示し、それに答えるまでは何も送りません。本番のビルドは、何も送りません。[プライバシーポリシー](https://m3.tsunagi.app/privacy-policy#preview)

端末に保存するもの：バックアップと、書き込みのあとの中身。サインインしたことのある端末では、送信待ちのエラーの記録も。

## ライセンスとクレジット

MIT（[LICENSE](LICENSE)）。SPI の読み書きと、走行距離・VIN の符号化は [`gerchanovsky/m35080_odometer_fix`](https://github.com/gerchanovsky/m35080_odometer_fix)（Unlicense。元は `kaeferfreund/m35080_Read_BitBang`）から来ています。配線図のジャンパーの色も、そのコメントのものです。DS2 の電文の部品は E46M3 /// MONITORING の、ケーブルと一往復ずつ運ぶ部品は TSUNAGI///Mate の、バイト単位の写しです。ほかの第三者のもの：[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。
