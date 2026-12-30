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
| R5 | `.b64` 解碼(`wsemi` 之 `b642str`)須等於合併碼;`dist/*.umd.js` 載入後建立之 Worker 其程式碼須等於合併碼;合併碼之 iife 段須由已安裝之 `w-conver-ws` 建出(升版後依 `script.txt` 之 `gDistRollupIIFE`、`gMergeWorker`、`gMergeCaller` 重建 `srcTemp`,否則仍為舊版用戶端) | `unit-mergeWorker`「.b64 解碼」案、「dist 內嵌」案(以 `vm` 沙箱假造 `Blob`、`Worker`、`URL.createObjectURL`)與「內嵌之用戶端與已安裝之 w-conver-ws 同一版」案(以無效 `url` 之處置比對,只能分辨 1.0.129 以前與其後) | 已套 |
| R6 | worker 之訊息契約(`src/webcaller.mjs` 與 `src/webworker.mjs` 兩端):呼叫端→worker 為 `{_id, type:'init', input, noDetail}`(`input` 不含函數值;`noDetail` 為布林,見 R15)、`{_id, type:'execute', func, input, signal}`、`{_id, type:'push', input, mode, signal}`(`signal` 為布林,表示可中止)、`{_id, type:'abort'}`、`{type:'setToken', token}`;worker→呼叫端為系統訊息 `{_id:'system', func, args}`(事件名 `connOpen`、`connClose`、`connReconnect`、`error`、`serverPush`,同 w-conver-ws 用戶端)、診斷 `{_id:'diag', args}`(R15)與呼叫回覆 `{_id, kind:'progress'\|'resolve'\|'reject', value}`;`init` 無回覆;被中止之呼叫 worker 不再回覆;未知 `type` 回系統訊息 `error`,內容 `type error: <type>`;worker 碼頂層求值完成時送一次就緒訊息 `{_id:'ready'}`(第一則;不發事件,見 R10) | `unit-webworker`、`unit-webcaller`(各端單獨)、`unit-mergeWorker` 往返案(合併碼對真實伺服器;對「已提交產物」與「現場建置產物」各一次)、`api-browser`(dist 於真實瀏覽器) | 已套 |
| R7 | 跨 worker 邊界之資料須可 structured clone,送不出時呼叫端不得懸置:worker 送回之訊息全數經 `sendMessage` 單一出口,拋例外且為呼叫結果者改送 `{kind:'reject', value:'invalid output: must be serializable'}`,進度與事件則放棄,皆不外拋;呼叫端送出請求時 `postMessage` 拋例外者 reject `'invalid input: must be serializable'`;送出 `init` 時拋例外者終止已建立之 Worker 並同步拋 `'invalid opt: must be serializable'` | 盤點:`git grep -n "postMessage(" -- src` 之程式列為 `webworker.mjs` 2 處(皆在 `sendMessage`)與 `webcaller.mjs` 4 處(`init`、`setToken`、`abort`、請求;帶呼叫端任意值者為 `init` 與請求,皆套 `try/catch`;另有註解 2 列)。測試:`unit-webworker` 之不可複製回覆案、`unit-webcaller` 之不可複製輸入案與不可複製設定案、`api-browser` 之 execute 案 | 已套 |
| R8 | 函數不能跨執行緒:不收 `opt.getToken`(給了即同步拋錯),改收 `opt.token` 字串並以 `setToken` 更換;worker 以 `getToken: () => token` 供用戶端每次(重)連線與每則請求取用。`onTrace` 給了函數者不轉送(不支援);`funLog` 不論何值皆不轉送,由主執行緒檢查(非函數者 `debug` 為 `true` 時警告)並作為診斷之出口(R13、R14);其餘鍵給了函數或讀取拋錯者屬給了而無效,以空物件轉送(空物件對各鍵皆為無效值),使用戶端之處置同直接給它。`opt` 以 wsemi `getOptReader` 讀取:只收一般物件之自有屬性(含不可列舉者),每鍵只讀一次,鍵無法列舉者視同 `opt` 不可讀。`opt` 非一般物件、`token` 非字串(含函數,不得靜默當成未給而以空權杖連線)、`url` 給了而無效(連線目標不得改為預設)即於主執行緒同步拋錯,`url` 之規則與訊息同 `WConverwsClient.parseOpt`。連線時之驗證不通過者用戶端永久關閉(上游行為),`setToken` 不能復原。其餘設定是否合法由 w-conver-ws 判定(不在呼叫端重做),無效值與未宣告之鍵之警告(`debug`)亦由其輸出,主執行緒不列鍵表;建立用戶端拋錯時發 `error` 事件且其後之呼叫以同一訊息失敗 | `unit-webcaller` 之建構、opt 案與「設定之讀取與檢查」(`url` 之有效與無效輸入、其餘各鍵逐一與 `WConverwsClient.parseOpt` 比對、上游收函數之鍵只有 `getToken`、`onTrace`、`funLog` 三個)、`unit-webworker` 之 init 與 setToken 案、`api-browser` 之 setToken、設定與舊用法案 | 已套 |
| R9 | 呼叫之落定:`execute`、`push` 依用戶端 Promise 之結果落定(不以進度值推斷);中止立即以 `signal.reason` 失敗並送 `abort`;`terminate()` 後未落定與其後之呼叫皆 reject `'closed'`,是否已終止先於引數之檢查與讀取,不再發事件(刻意與 w-conver-ws 用戶端 `close()` 之後不同:該端對無效之 `func`、`signal` 仍以其自身之原因失敗) | `unit-webcaller` 之 execute、push、中止、terminate 案;`api-browser` 之進度、取消、terminate 案 | 已套 |
| R10 | Web Worker 之建立與載入失敗一律明確失敗,固定詞彙 `'can not create web worker'`。建不出(`Worker` 不存在、建構拋錯,各取得方式皆失敗)者,直接呼叫與 `new` 呼叫皆於建構時同步拋 `Error`,不得回 `null` 或空物件(`new` 呼叫者依 JS 語意得空物件,之後才以不相干之錯誤失敗);`cause` 為 Blob 方式之原始例外,取 `cause` 之函數不得接收 `opt`,data: URL 方式之例外訊息可能含整份程式碼故不取。建構後才載入失敗者(語法錯誤、頂層求值拋錯、內容安全政策阻擋等)終止 Worker、未落定與其後之呼叫以同一訊息失敗並發 `error` 事件一次。**階段以可觀察之事實區分,不以錯誤訊息之字樣**:worker 碼最末一句送就緒訊息(R6),呼叫端收到前之任何 `error` 事件(有無 `message` 皆然)為載入失敗;收到後有 `message` 之 `ErrorEvent` 為執行中之錯誤,不處置(Worker 續用);收到後無 `message` 之 `Event` 仍按載入失敗處置(載入成功之瀏覽器不發此類事件) | 盤點:`git grep -n "can not create web worker" -- src/webcaller.mjs` 之程式列為 3 處(`genWebWorker` 之拋錯 1、`onerror` 之 `close` 與 `emitSafe` 各 1),`git grep -n "return null" -- src/webcaller.mjs` 為 0 處,`git grep -n "_id: 'ready'" -- src` 為 `webworker.mjs` 1 處且為該檔最末一句。測試:`unit-webcaller` 之建立失敗二案、載入失敗與就緒前後共四案,`unit-webworker` 之就緒訊息案,`unit-mergeWorker` 之第一則案,`api-browser` 之移除或替換 `Worker`、內容安全政策、語法錯誤、頂層拋錯、就緒後拋錯案 | 已套 |
| R11 | 測試建置產物者不讀版控內之 `dist/`:開跑前先呼叫 `test/tools/distCheck.mjs` 之 `buildFromSrc`,以同一組建置腳本自現行 `src/` 於 `test/_tmp/` 重產,受測者為重產之 `dist` 內容,故恆為現行 `src/`;`srcTemp/` 之合併碼與重產者不符(去 CR 比對)或缺檔即失敗並指出建置指令;不依修改時間、不寫入版控內之檔。版控內之 `dist/` 由發布列重建,與重產者不符時 `unit-mergeWorker` 之「版控內之 dist 等於由現行 src 重產者」案列為 pending(不失敗):發布前重建後該案須為通過 | 盤點:`git grep --untracked -l "buildFromSrc(" -- test ':!test/tools'` 現為 `api-browser`、`unit-mergeWorker`;`git grep --untracked -n "dist/w-converws" -- test ':!test/tools'` 為 `api-browser` 2 處(頁面之載入網址與其路由,內容取自重產者),不應有讀檔者。改 `src/` 之變異測試不得把含本守門之檔列入所選測試(任何 `src` 改動都使重產結果不同,等價變異也被「殺」成假陰性);`unit-webcaller`、`unit-webworker` 直接測 `src/` | 已套 |
| R12 | 以 Blob 網址建立 Worker 者,建構子返回或拋錯後隨即撤銷該網址(未撤銷者其程式碼留至頁面卸載);撤銷失敗不影響已建立之 Worker | 盤點:`git grep -n "createObjectURL(" -- src/webcaller.mjs` 之程式列為 1 處(`fromBlob`;另有註解 1 列),其後之 `finally` 內有 `revokeObjectURL`。測試:`unit-webcaller`「Blob 網址之撤銷」4 案、`api-browser` 之連續建立與終止 200 次案(真實 Worker 皆載入完成) | 已套 |
| R13 | 呼叫使用端之監聽者與進度回呼一律隔離,語意同 w-conver-ws 用戶端(`w-conver-core` 之 `emitSafe`、`makeProgress`):事件一律經 `emitSafe`(wsemi `evEmit`)發出,監聽者同步拋錯或回傳之 Promise 被拒者記診斷 `'listener threw'` 並發同名之 `error` 事件,`error` 事件之監聽者失敗只隔離;進度回呼之失敗每次呼叫只記一次診斷 `'cbProgress threw'`。診斷一律經 wsemi `getDiag`(出口為 `opt.funLog` 或 console),秘密為目前之權杖;進度回呼另加呼叫當時之權杖,以 `diag.with({ values })` 併入(直接給陣列者不生效而無訊息) | 盤點:`git grep -nF "ee.emit(" -- src/webcaller.mjs` 應為 0 處;`git grep -n "cbProgress(" -- src/webcaller.mjs` 為 1 處(`makeProgress` 之 `try` 內)。測試:`unit-webcaller`「監聽者與進度回呼之隔離」7 案、`api-browser` 之監聽者與進度回呼拋錯案 | 已套 |
| R14 | 呼叫使用端之程式(取值器、監聽者、回呼;`postMessage` 序列化時亦執行取值器)之後,不得沿用先前讀得之狀態:其內可同步 `terminate()`、中止、`setToken()` 或再次 `execute()`。呼叫之登記與中止之監聽須先於 `postMessage`;落定以首次為準(`pending.delete` 為 false 者不再處置);送出後重查,已中止而未終止者補送 `abort`(Worker 須先收到呼叫才認得取消),已終止者不再送 | 站點見下表〈R14 之站點〉。測試:`unit-webcaller`「送出時執行使用端之取值器」7 案、terminate 之後與「signal 無效後隨即 terminate()」案,`api-browser` 之取值器案 | 已套 |
| R15 | Worker 內不寫 console:用戶端之 `funLog` 一律為 `src/webworker.mjs` 之 `genFunLog` 所產生者,以 `{_id:'diag', args}` 送回(`args` 之個數與內容原樣;細節不可 structured clone 者改為 `(unprintable)`,再送不出者放棄),由主執行緒之 `diagWorker` 經同一個 `getDiag` 輸出並另遮罩目前之權杖。無人收細節(未給 `opt.funLog` 且 `opt.logDetail` 非 `true`)時,`init` 帶 `noDetail: true`,用戶端不取細節。原等級不隨 `funLog` 而來:`safe` 帶 `fn` 者為設定警告,用 `warn` 且寫 console 時只有訊息;其餘用 `error` | 盤點:`git grep -n "console" -- src/webworker.mjs` 應只有註解。測試:`unit-webworker` 之診斷 2 案、`unit-webcaller` 之 Worker 轉送 2 案與 `funLog` 給了非函數案、`unit-mergeWorker` 之診斷案(真實用戶端,斷言 Worker 內無 console 呼叫)、`api-browser` 之診斷案 | 已套 |

### R14 之站點(`src/` 內呼叫使用端程式之處)

| 站點 | 執行之使用端程式 | 其後使用之狀態與判定 |
|---|---|---|
| `webcaller.mjs` `parseOpt` | `opt` 之取值器、Proxy 之陷阱 | 物件尚未回傳,其內取不到本實例;值取自讀取器之快照,每鍵一次:不需重查 |
| `webcaller.mjs` 送出 `init` | 設定值內層之取值器 | 同上;拋錯者終止 Worker 並拋固定訊息 |
| `webcaller.mjs` `push` 讀 `ropt.mode`、`request` 讀 `ropt.signal`、`makeProgress` 之 `isCallbackFun`(函數自設之 `Symbol.toStringTag`) | 取值器 | 三者皆先於 `request` 之「是否已終止」檢查,其後才登記與送出:已套 |
| `webcaller.mjs` 讀 `signal.aborted`(已確認為原生 `AbortSignal`) | 只有使用者改寫該訊號之取值器時才有 | 刻意不套:其內終止者仍會落定,惟原因為 `'invalid input: must be serializable'` 而非 `'closed'` |
| `webcaller.mjs` 送出呼叫 | `input`、`data` 之取值器 | 先登記與監聽,返回後重查 `wk` 與 `pending`:已套 |
| `webcaller.mjs` `signal` 無效之 `error` 事件(`setTimeout`) | 監聽者 | 發出前重查 `wk`,已終止者不發:已套 |
| `webcaller.mjs` `onmessage` 之事件與進度 | 監聽者、進度回呼 | 呼叫後即返回,不再使用狀態:不需重查 |
| `webcaller.mjs` `onerror` | 監聽者 | 先 `close` 再發事件,發後即返回:不需重查 |
| `webcaller.mjs` `close`、`setToken`、送出 `abort` | 無(落定之處理器於微任務執行;所送者為字串) | 不需重查 |
| `webcaller.mjs` `diagWorker` | `opt.funLog` | 其後不使用任何狀態,不需重查 |
| `webworker.mjs` 全檔 | 無(於 Worker 內只與用戶端及 `postMessage` 往來,資料皆為 structured clone 或 JSON 之結果) | 不需重查 |

## 二、不屬本套件之配合事項(記錄,非本套件待辦)

- 專案根目錄之 `babel.config.js`(含 `useBuiltIns`/`corejs`)由 `w-package-tools` 升 `@babel/core` 8 時之全庫連動統一處理;本套件不自行改。
- `script.txt` 由使用者維護,其中說明建置用 Babel 之註解列已過時(R1 之後腳本不再用 Babel),不由 agent 改。
