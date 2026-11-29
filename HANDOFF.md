# Antigravity Mini — 仕組みとワークフロー（AI 向けの引き継ぎ）

このファイルは、別の AI や将来の自分がこのプロジェクトを引き継いで作業するための要点です。

## 1. アーキテクチャ
- **ビルドなし**：ファイルをそのまま GitHub Pages で配信（npm / bundler 不使用）
- **対象端末**：iPad mini 縦画面（`744×1133pt`）および横画面 Split View。日本語・ピンイン IME 入力を最優先
- **オフライン・キャッシュ**：`sw.js`（`VERSION = 'agmini-v1'`）
- **端末保存**：IndexedDB（`js/db.js`）。接続先 URL や `AUTH_KEY` は iPad 内にのみ保存し、Git には絶対にコミットしない
- **バックエンド**：`server/bridge.py`（自宅 Windows PC 上で動かす FastAPI + `google-antigravity` SDK）

## 2. 守ること
1. **ファイルを変えたら `sw.js` の `VERSION` と `js/store.js` の `APP_VERSION` を必ず上げる**（例: `v1` → `v2`）。新しい JS/CSS を足したら `sw.js` の `FILES` にも追加する。
2. **IME 保護を壊さない**：`<textarea>` を使い、`compositionstart`〜`compositionend` の間は送信・高さ計算・DOM 操作を行わない。`contenteditable="plaintext-only"` は使わない。
3. **Apple HIG の簡潔さを保つ**：トップ画面に複雑な計器を増やさず、詳細設定は `<dialog id="settings-dialog">` 内の Inset Grouped List に収める。
4. **AI は `git push` しない**：公開は利用者が GitHub Desktop で `Commit to main` → `Push origin` する。
5. **優先順位**：IME で入力してもバグがないこと > 操作の心地よさ > Apple らしい見た目。

## 3. 更新ワークフロー
1. ローカルで編集し、構文チェックを実行：
   ```bash
   node -e "for (const f of ['js/db.js','js/store.js','js/api.js','js/chat.js','js/settings.js','js/app.js']) { const s=require('fs').readFileSync(f,'utf8').replace(/^\s*import[\s\S]*?from\s+['\"][^'\"]+['\"];?/gm,'').replace(/^export\s+(default\s+)?/gm,''); new Function(s); console.log('ok:', f); }"
   ```
2. `sw.js` の `VERSION` と `js/store.js` の `APP_VERSION` を上げ、`README.md` 末尾に 1 行追記する。
3. ローカル確認：`python -m http.server 8765` で `http://localhost:8765` を `744×1133`（Light/Dark 両方）で検証。
4. 利用者が GitHub Desktop で Commit → Push → iPad mini のアプリを完全に閉じて開き直し、設定画面最下部の `Version vNN` を確認。
