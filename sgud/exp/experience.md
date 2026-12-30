# 經驗(experience)

執行時累積之經驗,留給後續嘗試、執行、判斷。2026-11-10 建立。

## 一、舊建置之 ES5 轉譯對整份合併檔沒有實益

舊 `gMergeWorker.mjs` 以 `@babel/preset-env`(未給 targets,等同全部轉 ES5)處理 `src/webworker.mjs`,產出 ES5 語法之 worker 段(約 1.2KB)。但合併檔另兩段中,`srcTemp/WConverwsClient.iife.js` 由 `w-package-tools` 以 `defaults` targets 產出,內含物件展開(`{...x}`,ES2018)、`let`、箭頭函式、樣板字串、`for-of`,故**整份合併檔最低語法等級本來就是 ES2018**,不支援 IE11 與更舊瀏覽器。把 worker 段改為只壓縮(語法 ES2015)不會讓任何原本能解析合併檔之瀏覽器失效。日後若真要支援更舊環境,須先處理 iife 段來源(`toolg/gDistRollupIIFE.mjs` 之 `targets`),只轉譯 worker 段沒有用。

## 二、terser 以字元頻率排短名,換 b64 就換變數名排列

`dist/*.umd.js` 內嵌 b64 字串;terser 的縮短名稱依整份輸出之字元頻率排序(含字串內容),故 worker 段一變,dist 內 `R`/`S`、`T`/`v` 等縮短名稱之排列隨之改變,`.map` 之個別映射亦變。比對新舊 dist 時,以新 b64 換回舊 b64 後仍不會逐位元組相同,屬正常;判斷等價改用「載入 dist 後建立 Worker 所用程式碼等於合併碼」(`unit-mergeWorker`)。

## 三、驗證「不依賴 Babel」的作法

以 `node --import` 載入一個攔截模組:ESM 用 `module.register` 的 resolve hook、CJS 另改 `Module._resolveFilename`,凡 `@babel/`、`babel-`、`core-js` 開頭之解析一律拋錯。新腳本在此環境仍成功且產物與一般執行逐位元組相同;舊腳本在此環境於載入 `@babel/core` 時即失敗(正向對照)。這比「在 Babel 8 安裝下跑一次」更強,因為與 Babel 版本無關。

## 四、在 Node 以 `worker_threads` 模擬 Web Worker 測合併碼

合併碼為 classic script,需 `self`、`postMessage`、`onmessage`;`w-conver-ws` 的用戶端以 `typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope` 判斷處於 Web Worker 而改用 `self.WebSocket`(否則找 Node 的 `ws` 套件)。故前置碼須補:`globalThis.self = globalThis`、`globalThis.postMessage` 轉 `parentPort.postMessage`、`globalThis.WorkerGlobalScope`(類別,`Symbol.hasInstance` 回 `o === globalThis`)、並把 `parentPort` 訊息轉為 `onmessage({data})`。Node 24 之 worker thread 內有全域 `WebSocket`。以 `new Worker(code, { eval: true })` 載入時,頂層 `let` 屬 script 範圍,近似瀏覽器 classic worker。

## 五、測試用 `WConverwsServer` 之注意

- 建構後才非同步開始監聽,且沒有 close API:放在獨立 `worker_threads`,測完 `terminate()` 以免殘留監聽;就緒以 TCP 探測(事件驅動重試,不用固定延時)確認後才讓用戶端 init,否則連線被拒,觸發 `src/webworker.mjs` 的 `error` 處理;該處理在 2026-11-10 前會因 `DataCloneError` 使 worker 崩潰(已修,見規則帳本 R7 與本檔七)。
- 埠由作業系統配發(`listen(0)` 取得後釋放),同套件測試依序執行不會相撞。

## 六、執行 `script.txt` 列時

`./node_modules/.bin/jsdoc -c .jsdoc` 若經 `cmd.exe` 執行會報「'.' 不是內部或外部命令」(路徑以 `./` 開頭);等價寫法 `node ./node_modules/jsdoc/jsdoc.js -c .jsdoc`。這是呼叫方式問題,非產物問題。

## 七、worker 回傳資料之 `DataCloneError`:瀏覽器與 Node 之差異,及測試如何模擬

- 連不上伺服器時,`w-conver-ws-client` 於 Web Worker 內以 `{ msg: 'websocket error', err: <WebSocket 之 Event> }` 通報 `error`;`Event` 是平台物件,`postMessage` 不能複製。真實 Chromium 實測:拋 `Failed to execute 'postMessage' on 'DedicatedWorkerGlobalScope': Event object could not be cloned`,**worker 不會結束**(瀏覽器中 worker 內未捕捉之例外只觸發頁面端 `error`),但該則 `error` 訊息遺失,呼叫端收不到事件(且每次重連再丟一次);Node 的 `worker_threads` 則是未捕捉例外使 worker 結束。兩者共通的後果:呼叫端收不到 `error`。
- 測試不可用全域 `structuredClone` 模擬 `postMessage`:Node 的 `structuredClone(new Event('x'))` 回 `{}` 而不拋錯,與真實 `postMessage` 不同;改用 `worker_threads` 的 `MessageChannel`(`port1.postMessage` 拋 `DataCloneError`,`receiveMessageOnPort(port2)` 取複製結果)。「不可複製」之觸發值用真實的 WebSocket 錯誤事件(Node 全域 `WebSocket` 連至無人監聽之埠取得;單純 `new Event()` 在 Node 可複製,不具代表性),並以前提案確認它確實不可複製。
- 以 `vm` 載入 `src/webworker.mjs` 時,被測碼內之 `Error` 是沙箱領域之 `Error`;測試要構造「`instanceof Error` 成立」之物件,須在沙箱內以 `vm.runInContext('new RangeError(...)', sandbox)` 建立,從主領域傳入之 `Error` 不成立。純物件判斷改用 `Object.prototype.toString`(跨領域有效)。

## 八、`toCloneable` 取捨:只在失敗時轉換,範圍限於實際會送出之形狀(2026-12 改版後 `error` 值為字串,`toCloneable` 已移除)

第一版(122 行)對每則 `error` 訊息恆轉換,並處理循環參照、`Map`/`Set`、getter 拋錯、`__proto__`、跨領域等;主控複審認為對需求過度泛化。精簡版(約 40 行)改為:正常路徑原樣 `postMessage`,僅其拋例外時才轉換(`Event`→`type`、`Error`→`message`、函數→`'[Function]'`、其餘→`String(值)`,陣列與純物件逐欄遞迴,10 層為限,以 `Object.create(null)` 承接使 `__proto__` 鍵如一般鍵)。代價:**可複製之 `Error` 不轉換**,故 `err` 在支援複製 `Error` 之瀏覽器為 `Error` 物件、否則為其 `message` 字串(已寫入 JSDoc 與 README);`Date`、`Map` 等僅在整則訊息已不可複製時才被轉成字串,因為實際會送出之資料(伺服器 JSON 與 `{ msg, err }`)本來就不含這些型別。

## 九、在真瀏覽器驗證之作法

2026-12 起本套件以 `w-playwright`(devDependency)起受管之 headless Chromium,測試為 `test/api-browser.test.mjs`:`http` 伺服器提供頁面與 `dist/*.umd.js`,頁面以 `page.evaluate` 呼叫介面,伺服端用 `test/tools/wsServer.mjs`;瀏覽器以 `--host-resolver-rules` 使外部主機無法解析。改 `src/` 後須先重建 `dist` 該測試才反映改動(單元測試讀 `src/`)。

## 十、w-conver-ws 協定 2 於本套件之要點

- 用戶端 `getToken` 於每次(重)連線之握手前與每則請求時呼叫,故 worker 端保存權杖字串、`setToken` 只改該變數即可,不需重建用戶端;權杖為空時送出之 `authorization` 為 `'Bearer '`。
- `pm.reject` 之伺服端值原樣到呼叫端;取消為「呼叫端立即失敗＋伺服端丟棄回覆」,測試以伺服端 `onTrace` 之 `reply-dropped` 證明取消已到達(同一連線訊息有序,先等其後之呼叫完成即可)。
- 進度 0 只在切片數逾 100 時出現(`chunkBytes: 16384` 與約 1.6 MB 以上之內容)。
- 伺服端 `WConverwsServer` 有 `stop()` 與 `ready`,測試不需再以獨立 `worker_threads` 放伺服器或以 TCP 探測就緒;重啟沿用同一埠可驗重連。

## 十一、改前行為之對照作法

協定不相容時,舊產物連不上新伺服器,瀏覽器案多半只能得「不可比」。要取得逐項行為之修前紅,另以改前之 `src/` 跑現行單元測試(鏡像目錄放在暫存夾,相依由上層 `node_modules` 解析);`vm` 沙箱須補上真實 Worker 具有之全域(`setTimeout`、`setInterval` 等),否則舊碼因夾具缺全域而紅,不是行為差異。

## 十二、Web Worker 建不起來與載入失敗是兩條路

內容安全政策(`worker-src 'none'` 或未含 `blob:` 之 `script-src`)阻擋時,headless Chromium 之 `new Worker(blobURL)` **不同步拋錯**,物件照常回傳,只在 Worker 上非同步發一個沒有 `message` 之 `Event`(腳本 404 同);worker 碼之語法錯誤、頂層拋錯、執行中拋錯則是有 `message` 之 `ErrorEvent`;`unhandledrejection` 不發任何事件。故「建不出」只能在建構時拋。瀏覽器測試以 `Content-Security-Policy` 回應標頭即可重現,不需改 `dist`。

## 十三、載入失敗不能用 error 事件有無 message 分辨(2026-12-16)

前版只把沒有 `message` 之事件當載入失敗,語法錯誤與頂層拋錯(有 `message`)因此被當成執行中之錯誤,呼叫永不落定。改由 worker 碼最末一句送就緒訊息,「收到就緒訊息前之任何錯誤事件」即載入失敗(R10)。要點:

- 就緒訊息放 `src/webworker.mjs` 檔尾,語法錯誤或頂層拋錯時自然不送出。
- 呼叫端在處理器內 `terminate()` 後,Chromium 不再把該錯誤傳到頁面(`window.onerror`、Playwright 之 `pageerror`);測試要看錯誤內容,須在建立 Worker 時另掛 `addEventListener('error')`(先於套件之 `onerror`)。
- 就緒訊息與 `error` 事件是不同工作來源,規格不保證次序;headless Chromium 400 次皆就緒訊息先到。
- 測試不改 `dist` 即可模擬壞 worker:於頁面包住 `window.Blob`,在 worker 碼首尾加料。
- 讀 `dist` 之測試須確認它等於現行 `src` 所建(R11):以建置腳本於暫存夾重產並比對內容。重產須複製 `package.json`(打包 banner 取版本自 cwd)。依修改時間判斷(如 `warnDistStale`)在 git 取出後不可靠,且只告警不擋。
- 守門會讓變異測試失準:含守門之檔一旦列入 `mutcheck` 之 `--test-files`,每個 `src` 變異(含等價者)都因重產結果不同而「被殺」(2026-12-16 實遇:362 個中 6 個等價者只被守門殺掉)。變異測試只列直接測 `src/` 之單元檔。

## 十四、呼叫使用端程式之後,先前讀得之狀態都不算數(2026-12-30)

`postMessage` 之 structured clone 會同步執行輸入之取值器,其內可終止、中止、換權杖或再次呼叫。前版先送出才登記,於取值器內 `terminate()` 者因此永不落定,中止者則未取消。要點(R14):

- 先登記與監聽,才送出;返回後重查。取消訊息須晚於呼叫本身送達 Worker(Worker 尚不認得該呼叫時會略過取消),故取值器內之中止只先落定,待呼叫送出後才補送取消;序列化失敗者沒有送出,不補。
- 「先檢查後讀取」也會中招:讀 `signal`、`mode` 之取值器內可終止,故讀完才查是否已終止。
- 盤點此類站點時,除明顯之回呼外,還要算上選項之取值器、Proxy 之陷阱、函數自設之 `Symbol.toStringTag`、診斷出口(`opt.funLog`)與序列化。

## 十五、遮罩秘密之介面給錯形狀時不報錯(2026-12-30)

wsemi 之 `diag.with` 收 `{ values: [...] }`;直接給陣列者不生效也無訊息,秘密照樣輸出。只斷言「有呼叫遮罩」看不出來,須以含秘密之錯誤實際走一次出口,斷言輸出不含秘密,且目前之權杖與呼叫當時之權杖(其後已 `setToken`)各測一次。

## 十六、設定之結果以上游之 parseOpt 為 oracle(2026-12-30)

主執行緒只檢查 `url`、`token`、`getToken`,其餘由 Worker 內之用戶端判定。不能跨執行緒之值(函數、讀取即拋錯)以空物件代送,是因空物件對各鍵皆為無效值,結果才與直接給用戶端相同;上游新增一個接受物件之鍵時此前提即不成立。測試逐鍵與 `WConverwsClient.parseOpt` 比對,不抄鍵表與預設值,上游改規則時會轉紅。

## 十七、不能改 dist 之輪次如何測建置產物(2026-12-30)

守門原為「版控內之 `dist` 不等於現行 `src` 所建即失敗」,於只改 `src` 而 `dist` 由發布列重建之作法下必紅。改為測試一律以現行 `src` 重產者為對象,版控內之 `dist` 是否已重建另列一案,不符時為 pending:行為測試不因此失去對象,也看得出 `dist` 尚未重建。代價是發布前須看該案是否已由 pending 轉為通過。

瀏覽器測試須真的載入重產者:以路由供應其內容,不把它寫回 `dist/`。
