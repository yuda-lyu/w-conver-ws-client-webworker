# 現況(state)

本檔只記**現況**:各功能做到哪裡、對應之規則帳本條目與測試檔、已知缺口與待辦、最近一次驗證;過程寫入 `sgud/exp/experience.md`。與 `sgud/rule/rulebook.md`(藍圖)比對即知尚未做到者。2026-11-10 建立。

## 版本與相依

- `package.json` 版本 1.0.112(本輪改動未改版、未發布、未提交;版本與發布由使用者處理)。
- `w-conver-ws` 1.0.118(協定 2,核心為 `w-conver-core` 1.0.2)、`wsemi` 1.9.115;測試用瀏覽器經 `w-playwright`(devDependency)。
- 本版介面與事件名與舊版不相容,升版說明見 README〈Upgrade Notes〉。

## 功能現況

| 功能 | 檔案 | 規則帳本 | 測試檔 | 狀態 |
|---|---|---|---|---|
| 呼叫端:事件、`execute`、`push`、`setToken`、`terminate`、取消、Worker 建立與載入失敗之拋錯及事件 | `src/webcaller.mjs` | R6–R10 | `test/unit-webcaller.test.mjs`、`test/api-browser.test.mjs` | 可用 |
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

## 最近一次驗證

- 2026-12-27,1.0.121 之後,wsemi 1.9.128、w-conver-ws 1.0.128:`npm test` 83 案全過(建構時之識別碼先於建立 Worker 產生):`test/all.test.mjs`、`test/unit-webcaller.test.mjs`、`test/unit-webworker.test.mjs`、`test/unit-mergeWorker.test.mjs`、`test/api-browser.test.mjs`。
- 讀 `dist/` 之測試(`unit-mergeWorker`、`api-browser`)開跑前以 `test/tools/distCheck.mjs` 確認建置產物與現行 `src/` 一致(R11);不一致時失敗並指出建置指令,須先建置。
