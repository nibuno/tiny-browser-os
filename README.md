# ブラウザの中の小さな OS

プロセスごとに Web Worker を1つ使う、約170行の小さな OS です。共有メモリ（`SharedArrayBuffer`）を使わずに、プロセスがロックや入力を待てるかを確かめるために作りました。

ページには端末が2つあります。次の4つを、ボタンでも手入力でも試せます。

1. ロックなしで買うと、2枚の席が4枚売れる
2. ロックありだと、2人目は待たされて売り切れになる
3. SQLite の公式シェルを2つ動かすと、片方がもう片方の `COMMIT` を待つ
4. 無限ループを2つ動かしても、もう片方の端末は応答する

## 動かす

https://nibuno.github.io/tiny-browser-os/ を開くと、すぐに試せます。

手元では、Node.js があれば動きます。インストールするものはありません。

```bash
node serve.mjs
```

http://localhost:8000/ を開きます。静的なファイルだけなので、`web/` をそのまま置けば、ほかのサーバーでも動きます。COOP と COEP のヘッダーは要りません。

JSPI のあるブラウザ（Chrome 137、Firefox 153、Safari 27 以降）が必要です。検査したのは Chromium と WebKit で、Firefox と実機の iPhone では確かめていません。

## しくみ

- `web/kernel.js`: カーネル。ページ側で動き、ファイル、端末、ロック、プロセスの一覧を持つ
- `web/process.js`: 1つのプロセス。Worker の中で WebAssembly のプログラムを動かす
- `web/main.js`、`web/terminal.js`: 画面
- `programs/box.c`: シェルと `ls`、`cat`、`buy` などの小さなコマンド

プログラムがファイルを読むときは、Worker がカーネルにメッセージを送り、返事を待ちます。JSPI（JavaScript Promise Integration）を使うと、その間 WebAssembly の実行を止めておけます。プログラムから見ると、ふつうに戻ってくる関数です。

ロックが空いていなければ、カーネルは返事をしません。持ち主がロックを手放したときに返事をすると、待っていたプロセスが動きだします。

SQLite のロックは別の方法です。ディレクトリを作ってロックの印にします。取れなければすぐにエラーになりますが、`.timeout` を指定すると、少し眠って取り直します。画面では、取り直しが続いている間を「ロック待ち」と表示します。

## できないこと

- プロセスどうしでメモリを共有すること。複数のプロセスが共有メモリを使う、通常の構成の PostgreSQL は動きません
- `fork`、パイプ、ソケット、シグナル（Ctrl-C と `kill` は、Worker を止めるだけです）
- 普通の Linux のプログラムをそのまま動かすこと。WASI 向けにコンパイルし直す必要があります
- 止めた SQLite の後片付け。ロックを持ったまま Ctrl-C で止めると、ロックの印が残ります。「最初に戻す」でやり直してください
- ファイルを残すこと。ページを閉じると消えます

## 検査とビルド

```bash
npm install
npx playwright install chromium webkit
npm test
```

`web/` の wasm はコンパイル済みです。`programs/` を変えたときだけ、Docker を起動して `./build.sh` を実行します。

## 参考にしたもの

「プロセスごとに Worker を1つ使い、システムコールをカーネルに送る」という考え方は、[Progate の BrowserOS の記事](https://zenn.dev/progate/articles/progate-browser-os-overview)を参考にしました。コードは独自に書いたものです。同じ考え方の先例には [Browsix](https://github.com/plasma-umass/browsix) もあります。

コードと検査は、AI のコーディングエージェント（Claude）が書きました。

## ライセンス

独自に書いたコードは [MIT ライセンス](LICENSE)です。`web/` の wasm には、次のソフトウェアも含まれます。

- [SQLite](https://sqlite.org/copyright.html) 3.55.0（パブリックドメイン）。ソースは変えず、足りない関数を `programs/compat.h` で補っています
- wasi-libc（musl と cloudlibc を含む）と compiler-rt。wasm に組み込まれています。ライセンスは [`web/licenses.txt`](web/licenses.txt) にまとめています
