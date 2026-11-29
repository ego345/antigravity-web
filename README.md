# Antigravity Mini (iPad mini PWA)

Mac・App Store不要で、GitHub Pages から iPad mini の Safari「ホーム画面に追加」で使える Apple HIG 準拠のミニマル Antigravity クライアントです。

## 特徴
- **ノービルド構成**：npm / bundler 不要。HTML・CSS・ES Modules をそのまま GitHub Pages で配信
- **iPad mini 最適化**：縦画面（`744×1133`）ドロワー＋横画面 Split View、Light / Dark 自動追従
- **日本語・ピンイン IME 保護**：変換中（`compositionstart`〜`compositionend`）に誤送信や DOM 干渉をしない
- **段階的開示（Progressive Disclosure）**：普段は静かなチャット＋モードピルのみ。詳細設定は Apple「設定.app」風の 2 ペイン Sheet に格納

## GitHub Pages で公開する手順（初回のみ）
1. GitHub Desktop でこのフォルダを新しいリポジトリとして作成し、`Publish repository`
2. GitHub のリポジトリ画面で **Settings → Pages → Branch: `main` / Folder: `/ (root)` → Save**
3. 数分後に発行される `https://<あなたのID>.github.io/<リポジトリ名>/` を iPad mini の Safari で開く
4. Safari 右上の共有ボタン（□↑）→ **「ホーム画面に追加」**

## 自宅 Windows PC と繋ぐ（任意・あとから接続可能）
```powershell
cd server
pip install -r requirements.txt
.\start-windows.ps1
```
別の PowerShell で `cloudflared tunnel --url http://127.0.0.1:8766` を実行し、発行された HTTPS URL と認証キーを iPad 側の「設定・カスタマイズ → 接続・ホスト」に入力します。

## 変更履歴
- **v1**: 初版（Apple HIG iPad mini PWA、モードピル Popover、設定.app 風 Sheet、オフラインデモモード、Windows Python SDK ブリッジ）
- **v2**: PC⇄iPad 双方向会話同期（`transcript_full.jsonl` 読込＋`--conversation` 継続）、ピンチ拡大縮小禁止、AIモデル＆推論強度（Low/Medium/High/XHigh）切替、プリセット完全カスタム（追加/編集/削除）、Markdown整形（`**`/`###` 解消＋コードコピー）、文字サイズ・行間隔・横余白スライダー追加
- **v3**: セッションのタブ別切替（`すべて` / `PC` / `iPad`）、AI返答の全文コピー＆再生成ボタン、入力欄左に `＋` 添付ボタン（写真ライブラリ・カメラ・ファイル）＋PC自動保存連携、送信済みメッセージのコピー＆インライン編集再送信を追加
