# 回饋(feedback)

任務中發現之自有套件、全域技能、全域設定之調整與抽提提案(只增不改,處置結果另記一列)。

| 日期 | 類別 | 對象 | 內容 | 依據 |
|---|---|---|---|---|
| 2026-11-10 | 自有套件 | w-package-tools | 建議提供「只壓縮、不轉譯、不改頂層結構」之程式碼片段 API(類 `minifyCode`)。現以 `rollupCode` 處理無匯出之 worker 片段:`formatOut:'iife'` 會包 `!function(){"use strict";…}()` 並內聯 `init`,`'es'` 則縮短頂層名稱(`wo`→`n` 等),且輸出隨 Babel/browserslist 版本而變,無法保證 worker 全域結構不變;本套件因此改自宣告 `terser`。若多個套件有同類片段需求,由上游統一提供較省事 | 本套件經驗二、三;以 `rollupCode(src, {formatIn:'mjs', formatOut:'iife'\|'es'\|'umd', targets:'old'})` 實測輸出(2026-11-10) |
| 2026-11-10 | 自有套件 | w-conver-ws-client-webworker(本套件) | `src/webworker.mjs` 的 `error` 事件處理把含 WebSocket `Event` 之 `err` 原樣 `postMessage`,不可 structured clone,拋 `DataCloneError` 使 worker 崩潰,呼叫端收不到 `error` 系統訊息;建議只傳可複製之摘要(如訊息字串)。本輪規定不改 `src/`,待使用者裁示 | 對不存在之伺服器 init:舊、新產物皆 `DataCloneError: Cannot clone object of unsupported type.`;瀏覽器端依規範推測同樣無法複製(需實測確認) |
| 2026-11-10 | 自有套件 | w-conver-ws-client-webworker(本套件) | 承接上一列(`DataCloneError`):**已修**。`sendMessage` 先照原資料 `postMessage`,拋例外才改送 `toCloneable` 摘要,摘要仍送不出則放棄不外拋(規則帳本 R7);`error` 事件資料形狀已寫入 README 與 `src/webcaller.mjs` JSDoc,並與非 worker 版對照。真實 Chromium 實測證實:修前 `Event object could not be cloned`、呼叫端收不到 `error`(瀏覽器中 worker 不結束,但訊息遺失);修後收到 `{ msg: 'websocket error', err: 'error' }` | 修前夾具(HEAD 之 `src/webworker.mjs` 與修前產物)跑現行測試檔 8 案紅;修後 `npm test` 33 passing;真瀏覽器探測見經驗七、九、state〈最近一次驗證〉 |
| 2026-12-16 | 全域技能 | role-coder-for-test(`runtime-proof-no-browser.md`) | 建議第 1 點補一句:攔截器以指令字串判「是否起瀏覽器」時,須先排除起 node 者——`w-playwright` 之 `ensureChromium()` 會以 node 起 `playwright-core` 之 `cli.js install … chromium`(只做檢查),引數含 `chromium` 即被誤擋而整套轉紅 | 本輪自寫攔截器首跑誤擋;改為起 node 者不視為起瀏覽器後,正例自驗 7/7 仍全擋 |
| 2026-12-16 | 全域技能 | role-coder-for-test(§3 或 `brw-browser-behavior-infra.md`) | 建議補:測試對象即為版控內之建置產物(`dist` 等)者,開跑前須確認它等於由現行原始碼所建(以建置腳本重產至暫存夾比對內容,不寫入版控內之 `dist`),不符即失敗並指出建置指令;不以修改時間判斷 | 本套件之測試指令不建置,讀 `dist` 之二測試檔於 `src` 改動未建置時仍綠;加守門後實測「`src` 較新、`dist` 未重建」即失敗 |
| 2026-12-16 | 自有套件 | w-package-tools-e2e | `warnDistStale` 只依修改時間且只告警,git 取出後修改時間不可靠;`createDistGuard` 為備份還原用。建議增「以呼叫端指定之建置腳本於暫存夾重產並比對內容,不符即拋錯」之守門(需複製建置輸入與 `package.json`),供發布包含 `dist` 之套件沿用 | 本套件 `test/tools/distCheck.mjs`(約 80 列);`warnDistStale` 之 README 自述「git checkout 同時改到兩者時可能誤報或漏報」 |
| 2026-12-30 | 自有套件 | wsemi(`getDiag`) | #7 `diag.with` 收到非預期之形狀(如直接給秘密字串之陣列,應為 `{ values: [...] }`)時不拋錯、不警告,秘密照樣進入診斷細節。建議收陣列者視同 `{ values }`,或同步拋錯;並於 JSDoc 寫明形狀 | 本輪以 `diag.with(secrets)` 實作,「診斷之細節不含權杖」案轉紅;改為 `diag.with({ values: secrets })` 後轉綠。單獨重現:陣列者輸出原文,`{ values }` 者輸出 `***` |
| 2026-12-30 | 自有套件 | w-conver-ws | #8 建議由用戶端匯出「設定鍵與其是否接受函數」之清單(如 `WConverwsClient.optKeys`),供包裝套件判斷哪些鍵不能跨執行緒。現況包裝端只能以空物件代替不可轉送之值,前提為各鍵皆不接受空物件 | `src/webcaller.mjs` `parseOpt`;經驗十六 |
| 2026-12-30 | 處置 | #7、#8 | #7 已重現(陣列、字串、數字皆不遮罩),列入 wsemi 之下一次修正;#8 與「Worker 內之診斷改由主執行緒輸出」於下一輪一併處理 | 主控驗收 |
| 2026-12-30 | 處置 | #8 | Worker 內之診斷已改由主執行緒輸出(規則 R15);「匯出設定鍵清單」不採:包裝端以空物件代替不可轉送之值時,各鍵皆照上游判為無效,不需另有清單;上游收函數之鍵只有 `getToken`、`onTrace`、`funLog`,由 `unit-webcaller` 以上游之 `parseOpt` 逐鍵核對,上游增加時轉紅 | 主控 |
