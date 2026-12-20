# 規則帳本(rulebook)

本檔為**藍圖**:以規則為單位記「程式碼須長成什麼樣」,附盤點方式與判準。各功能做到哪裡見 `sgud/state/state.md`;過程與經驗見 `sgud/exp/experience.md`。2026-11-10 建立(本套件原無 sgud)。

## 一、合併 worker 之建置(`toolg/gMergeWorker.mjs`)

本套件之 worker 程式碼由三段依序串接而成:`promise-polyfill` 壓縮檔 + `srcTemp/WConverwsClient.iife.js`(w-conver-ws 用戶端之 iife,`(ws)` 置換為 `()`)+ `src/webworker.mjs` 之壓縮碼;串接後刪除全部換行與 `use strict`,存為 `srcTemp/WConverwsClient_WebworkerMerge.mjs`,並另存其 base64(`.b64`)供 `toolg/gMergeCaller.mjs` 置換進 `src/webcaller.mjs` 之 `{codeB64}`。

本節只規範本套件特有之「IIFE 與合併 worker」建置列(統一建置機制規格載明之 A 型特有列)的行為,不涉其他 `toolg/` 腳本之標準寫法;`script.txt` 之內容與列序由使用者維護,不在本節。

| 條號 | 規則 | 盤點與判準 | 狀態 |
|---|---|---|---|
| R1 | 建置腳本不得依賴 Babel:不 import `@babel/*`、`babel-*`、`core-js`,也不依賴由 `w-package-tools` 提升而來之套件;所用第三方套件須於 `package.json` 之 `devDependencies` 自行宣告 | 測試 `unit-mergeWorker` 第 1 案(掃腳本內容與 import 清單對照 `package.json`)。另可用載入攔截(攔 `@babel/`、`babel-`、`core-js` 之 ESM 與 CJS 解析)執行腳本,應仍成功,見經驗三 | 已套 |
| R2 | worker 段(`src/webworker.mjs`)**只壓縮、不轉譯**,且不改頂層結構:頂層名稱(`wo`、`token`、`errInit`、`ctrls`、`init`、`sendMessage`、`sendSystemMessage`、`request`)與 `self.onmessage` 賦值維持,不包 IIFE、不加 `use strict`(`terser` 之 `toplevel` 保持預設 false) | 盤點:`git grep -nE "^(let\|function) \|^self\.onmessage" -- src/webworker.mjs` 應列上列 8 個名稱與 `self.onmessage`;見 `unit-mergeWorker`「合併內容」與往返案 | 已套 |
| R3 | 合併碼之最低語法等級由 iife 段決定(現為 ES2018,物件展開),worker 段語法不得高於 iife 段 | 以 `acorn` 對三段各以 `ecmaVersion` 5/2015/…/2018 解析,worker 段之最低版本應 ≤ iife 段;現況 worker 段 2015、iife 段 2018 | 已套(未自動化,見 state 已知缺口) |
| R4 | 合併碼須為單行,且刪換行後仍為合法之 classic script(`clearCode` 刪除全部 `\n`,故碼中不得有行註解 `//` 或依賴自動分號之寫法) | `unit-mergeWorker`「單行且可解析」案(`vm.Script` 只編譯不執行) | 已套 |
| R5 | `.b64` 解碼(`wsemi` 之 `b642str`)須等於合併碼;`dist/*.umd.js` 載入後建立之 Worker 其程式碼須等於合併碼 | `unit-mergeWorker`「.b64 解碼」案與「dist 內嵌」案(以 `vm` 沙箱假造 `Blob`、`Worker`、`URL.createObjectURL`) | 已套 |
| R6 | worker 之訊息契約(`src/webcaller.mjs` 與 `src/webworker.mjs` 兩端):呼叫端→worker 為 `{_id, type:'init', input}`(`input` 不含函數值)、`{_id, type:'execute', func, input, signal}`、`{_id, type:'push', input, mode, signal}`(`signal` 為布林,表示可中止)、`{_id, type:'abort'}`、`{type:'setToken', token}`;worker→呼叫端為系統訊息 `{_id:'system', func, args}`(事件名 `connOpen`、`connClose`、`connReconnect`、`error`、`serverPush`,同 w-conver-ws 用戶端)與呼叫回覆 `{_id, kind:'progress'\|'resolve'\|'reject', value}`;`init` 無回覆;被中止之呼叫 worker 不再回覆;未知 `type` 回系統訊息 `error`,內容 `type error: <type>`;worker 碼頂層求值完成時送一次就緒訊息 `{_id:'ready'}`(第一則;不發事件,見 R10) | `unit-webworker`、`unit-webcaller`(各端單獨)、`unit-mergeWorker` 往返案(合併碼對真實伺服器;對「已提交產物」與「現場建置產物」各一次)、`api-browser`(dist 於真實瀏覽器) | 已套 |
| R7 | 跨 worker 邊界之資料須可 structured clone,送不出時呼叫端不得懸置:worker 送回之訊息全數經 `sendMessage` 單一出口,拋例外且為呼叫結果者改送 `{kind:'reject', value:'invalid output: must be serializable'}`,進度與事件則放棄,皆不外拋;呼叫端送出請求時 `postMessage` 拋例外者 reject `'invalid input: must be serializable'`;送出 `init` 時拋例外者終止已建立之 Worker 並同步拋 `'invalid opt: must be serializable'` | 盤點:`git grep -n "postMessage(" -- src` 應為 `webworker.mjs` 2 處(皆在 `sendMessage`)與 `webcaller.mjs` 4 處(`init`、`setToken`、請求、`abort`;帶呼叫端任意值者為 `init` 與請求,皆套 `try/catch`)。測試:`unit-webworker` 之不可複製回覆案、`unit-webcaller` 之不可複製輸入案與不可複製設定案、`api-browser` 之 execute 案 | 已套 |
| R8 | 函數不能跨執行緒:不收 `opt.getToken`(給了即同步拋錯),改收 `opt.token` 字串並以 `setToken` 更換;worker 以 `getToken: () => token` 供用戶端每次(重)連線與每則請求取用。其餘函數值之鍵不轉送;`opt` 非一般物件、`token` 非字串(含函數,不得靜默當成未給而以空權杖連線)即同步拋錯。連線時之驗證不通過者用戶端永久關閉(上游行為),`setToken` 不能復原。轉交之設定是否合法由 w-conver-ws 判定(不在呼叫端重做);建立用戶端拋錯時發 `error` 事件且其後之呼叫以同一訊息失敗 | `unit-webcaller` 之建構與 opt 案、`unit-webworker` 之 init 與 setToken 案、`api-browser` 之 setToken 與舊用法案 | 已套 |
| R9 | 呼叫之落定:`execute`、`push` 依用戶端 Promise 之結果落定(不以進度值推斷);中止立即以 `signal.reason` 失敗並送 `abort`;`terminate()` 後未落定與其後之呼叫皆 reject `'closed'` | `unit-webcaller` 之 execute、push、中止、terminate 案;`api-browser` 之進度、取消、terminate 案 | 已套 |
| R10 | Web Worker 之建立與載入失敗一律明確失敗,固定詞彙 `'can not create web worker'`。建不出(`Worker` 不存在、建構拋錯,各取得方式皆失敗)者,直接呼叫與 `new` 呼叫皆於建構時同步拋 `Error`,不得回 `null` 或空物件(`new` 呼叫者依 JS 語意得空物件,之後才以不相干之錯誤失敗);`cause` 為 Blob 方式之原始例外,取 `cause` 之函數不得接收 `opt`,data: URL 方式之例外訊息可能含整份程式碼故不取。建構後才載入失敗者(語法錯誤、頂層求值拋錯、內容安全政策阻擋等)終止 Worker、未落定與其後之呼叫以同一訊息失敗並發 `error` 事件一次。**階段以可觀察之事實區分,不以錯誤訊息之字樣**:worker 碼最末一句送就緒訊息(R6),呼叫端收到前之任何 `error` 事件(有無 `message` 皆然)為載入失敗;收到後有 `message` 之 `ErrorEvent` 為執行中之錯誤,不處置(Worker 續用);收到後無 `message` 之 `Event` 仍按載入失敗處置(載入成功之瀏覽器不發此類事件) | 盤點:`git grep -n "can not create web worker" -- src/webcaller.mjs` 之程式列為 3 處(`genWebWorker` 之拋錯 1、`onerror` 之 `close` 與 `emit` 各 1),`git grep -n "return null" -- src/webcaller.mjs` 為 0 處,`git grep -n "_id: 'ready'" -- src` 為 `webworker.mjs` 1 處且為該檔最末一句。測試:`unit-webcaller` 之建立失敗二案、載入失敗與就緒前後共四案,`unit-webworker` 之就緒訊息案,`unit-mergeWorker` 之第一則案,`api-browser` 之移除或替換 `Worker`、內容安全政策、語法錯誤、頂層拋錯、就緒後拋錯案 | 已套 |
| R11 | 讀建置產物(`dist/`、`srcTemp/` 之合併碼)之測試,開跑前先呼叫 `test/tools/distCheck.mjs`:以同一組建置腳本自現行 `src/` 於 `test/_tmp/` 重產並比對內容(去 CR),不符或缺檔即失敗並指出建置指令;不依修改時間、不寫入版控內之檔 | 盤點:`git grep --untracked -lE "dist/w-conver-ws\|fnDist\|fpDist" -- test ':!test/tools'` 列出者(現為 `api-browser`、`unit-mergeWorker`)皆含 `assertDistUpToDate(`。改 `src/` 之變異測試不得把含本守門之檔列入所選測試(任何 `src` 改動都使重產結果不同,等價變異也被「殺」成假陰性);`unit-webcaller`、`unit-webworker` 直接測 `src/` | 已套 |

## 二、不屬本套件之配合事項(記錄,非本套件待辦)

- 專案根目錄之 `babel.config.js`(含 `useBuiltIns`/`corejs`)由 `w-package-tools` 升 `@babel/core` 8 時之全庫連動統一處理;本套件不自行改。
- `script.txt` 由使用者維護,其中說明建置用 Babel 之註解列已過時(R1 之後腳本不再用 Babel),不由 agent 改。
