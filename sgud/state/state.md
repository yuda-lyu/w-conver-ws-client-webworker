# 現況(state)

本檔只記**現況**:各功能做到哪裡、對應之規則帳本條目與測試檔、已知缺口與待辦、最近一次驗證;過程寫入 `sgud/exp/experience.md`。與 `sgud/rule/rulebook.md`(藍圖)比對即知尚未做到者。2026-11-10 建立。

## 版本與相依

- `package.json` 版本 1.0.124;現行 `src/` 之行為晚於 1.0.124,差異見 README〈晚於1.0.124之版本〉(版本與發布由主控處理)。
- `w-conver-ws` 1.0.131(協定 2,核心為 `w-conver-core` 1.0.16)、`wsemi` 1.9.132;測試用瀏覽器經 `w-playwright`(devDependency)。
- `srcTemp/` 之合併碼由上列版本建出;`dist/` 由發布列重建,兩者是否同步見 R11。
- 自舊協定升級之說明見 README〈Upgrade Notes〉。

## 功能現況

| 功能 | 檔案 | 規則帳本 | 測試檔 | 狀態 |
|---|---|---|---|---|
| 呼叫端:設定之讀取與檢查、事件、`execute`、`push`、`setToken`、`terminate`、取消、Worker 建立與載入失敗之拋錯及事件、Blob 網址撤銷、監聽者與進度回呼隔離、取值器內重入 | `src/webcaller.mjs` | R6–R10、R12–R14 | `test/unit-webcaller.test.mjs`、`test/api-browser.test.mjs` | 可用 |
| Worker 端:轉接 `WConverwsClient` | `src/webworker.mjs` | R2、R6–R9 | `test/unit-webworker.test.mjs`、`test/unit-mergeWorker.test.mjs` | 可用 |
| 合併 worker 建置(promise polyfill + iife + worker 壓縮碼) | `toolg/gMergeWorker.mjs` | R1–R4 | `test/unit-mergeWorker.test.mjs` | 可用 |
| 合併 b64 置換進呼叫端 | `toolg/gMergeCaller.mjs` | R5 | 同上 | 可用 |
| IIFE、dist 打包、docs | `toolg/gDistRollupIIFE.mjs`、`toolg/gDistRollupWorker.mjs`、`toolg/genDocsDist.mjs`、`toolg/cleanFolder.mjs` | — | — | 可用(經 `w-package-tools`) |
| 範例:伺服端與頁面 | `srv.mjs`、`web.html` | — | — | 已改為新介面,手動實跑通過 |

## 已知缺口與待辦

- R3(worker 段語法等級不高於 iife 段)尚無自動化測試。
- 連線時之驗證不通過(`permission denied`)即永久關閉,`setToken` 不能復原,須另建(上游 `w-conver-ws` 之行為,已寫入 README)。
- `script.txt` 之建置用 Babel 註解列已過時,由使用者決定是否更新。
- 專案根 `babel.config.js` 待全庫連動統一改(見規則帳本二)。
- Web Worker 載入失敗以「是否已收到就緒訊息」判定(R10)。就緒訊息與 `error` 事件分屬不同工作來源,規格不保證次序;Chromium 無頭實測 400 次,就緒訊息皆先到。若 Worker 就緒後立即拋未捕捉錯誤(現行 worker 碼無此路徑)而事件先到,會被判為載入失敗。
- 載入失敗時本套件於 `error` 處理器內 `terminate()`,Chromium 實測不再把該錯誤傳到頁面(`window` 之 `error`);使用端僅得本套件之 `error` 事件與固定訊息。
- Worker 頂層求值永不返回(無窮迴圈)時不發任何事件,呼叫不落定(無建置路徑可產生)。
- 非瀏覽器環境(無 `window`)建構時拋原生 `ReferenceError`,不在「瀏覽器建不出 Worker」之固定訊息範圍。
- 瀏覽器實測僅 Chromium(headless shell)。
- 本版合併碼之 iife 段含 ES2018 語法,不支援 IE11。
- `test/all.test.mjs` 為恆真之佔位檔,不構成覆蓋;計算案數時須扣除 1。
- 版控內之 `dist/` 與現行 `src/` 不符時,`unit-mergeWorker` 之「版控內之 dist 等於由現行 src 重產者」案列為 pending(R11);發布前重建 `dist/` 後須為通過。

## 最近一次驗證

### 內嵌用戶端更新為 w-conver-ws 1.0.133(2027-01-02)

- 晚於 1.0.125,wsemi 1.9.137、w-conver-ws 1.0.133、w-conver-core 1.0.18;`dist` 已重建:`npm test` 125 案全數通過.
- 新增之行為:資料內之型別陣列、`DataView` 以原種類往返;連不上而仍在重試時發一次 `error('can not connect')`.`w-conver-ws` 之 `opt.onTrace` 不支援(函數不能傳入 Web Worker),故觀察事件 `connect-failed` 取不到.

### Worker 內之診斷改由主執行緒輸出(2026-12-30)

- 晚於 1.0.124,wsemi 1.9.132、w-conver-ws 1.0.131、w-conver-core 1.0.16:`npm test` 124 案全數通過(`dist` 已由現行 `src` 重建)。
- 新增 8 案、改寫 1 案(R8、R15);對改前之 `src` 跑 `unit-webcaller`、`unit-webworker` 得 6 案轉紅(其餘為上游鍵表之守門與須建置產物者)。
- 變異檢查(`src` 改動之列,80 個):殺掉 77 個;存活 3 個中 2 個為警告字樣未驗(已補斷言)、1 個為設定警告多帶之細節引數(已移除)。

### ww1786(2026-12-30)

- 晚於 1.0.123,wsemi 1.9.132、w-conver-ws 1.0.131:`npm test` 共 115 案,114 通過、1 pending(R11 之 `dist` 案)、0 失敗。
- 測試檔:`all`、`unit-webcaller`、`unit-webworker`、`unit-mergeWorker`、`api-browser`(真 Chromium,無頭)。
- 變異檢查(`src/webcaller.mjs` 改動之列,測試檔 `unit-webcaller`、`unit-webworker`):217 個變異殺掉 211 個,存活 6 個皆等價。
- 建置產物之測試以現行 `src/` 重產之 `dist` 為對象(R11)。
