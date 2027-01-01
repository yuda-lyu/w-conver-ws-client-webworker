# w-conver-ws-client-webworker
A webworker wrapper for client of w-conver-ws in browser. It is an enhanced package of w-conver-ws-client.

![language](https://img.shields.io/badge/language-JavaScript-orange.svg) 
[![npm version](http://img.shields.io/npm/v/w-conver-ws-client-webworker.svg?style=flat)](https://npmjs.org/package/w-conver-ws-client-webworker) 
[![license](https://img.shields.io/npm/l/w-conver-ws-client-webworker.svg?style=flat)](https://npmjs.org/package/w-conver-ws-client-webworker) 
[![npm download](https://img.shields.io/npm/dt/w-conver-ws-client-webworker.svg)](https://npmjs.org/package/w-conver-ws-client-webworker) 
[![npm download](https://img.shields.io/npm/dm/w-conver-ws-client-webworker.svg)](https://npmjs.org/package/w-conver-ws-client-webworker) 
[![jsdelivr download](https://img.shields.io/jsdelivr/npm/hm/w-conver-ws-client-webworker.svg)](https://www.jsdelivr.com/package/npm/w-conver-ws-client-webworker)

## 定位
以Web Worker執行w-conver-ws用戶端之瀏覽器端套件

## 何時用 / 不適用
- 適用:瀏覽器端要把WebSocket通訊與資料封裝移到Web Worker執行,不在主執行緒做
- 適用:伺服端使用`w-conver-ws`之`w-conver-ws-server`
- 不適用:Node.js端,或不需要Web Worker之瀏覽器端,請用`w-conver-ws`之`w-conver-ws-client`
- 不適用:本套件不含伺服端;socket.io之前後端請用`w-conver-socketio`

## API 一覽
<!-- wpt:api:start files=webcaller.mjs -->

| 名稱 | 參數 | 說明 |
| --- | --- | --- |
| WConverwsClientWebworker | [opt], [opt.url], [opt.token], [opt.tokenType], [opt.reconnection], [opt.reconnectionAttempts], [opt.reconnectionDelay], [opt.reconnectionDelayMax], [opt.randomizationFactor], [opt.chunkBytes], [opt.maxMessageBytes], [opt.timeout], [opt.funLog], [opt.logDetail], [opt.debug] | 於瀏覽器(Browser)通過Web Worker建立WebSocket使用者端物件 |

<!-- wpt:api:end -->

## Installation

### In a browser(UMD module):

Add script for w-conver-ws-client-webworker.
```alias
<script src="https://yuda-lyu.github.io/w-conver-ws-client-webworker/dist/w-converws-client-webworker.umd.js"></script>
```

#### Example for w-conver-ws-server:
Use `WConverwsServer` of [`w-conver-ws`](https://github.com/yuda-lyu/w-conver-ws) (1.0.118 or later, protocol 2) to build the WebSocket Server.
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-conver-ws-client-webworker/blob/master/srv.mjs)]

#### Example for w-conver-ws-client-webworker:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-conver-ws-client-webworker/blob/master/web.html)]

```alias
let opt = {
    url: 'ws://localhost:8080',
    token: 'my-token',
}

//new
let WConverwsClientWebworker = window['w-converws-client-webworker']
let wo = new WConverwsClientWebworker(opt)

wo.on('connOpen', function() {
    console.log('client web: connOpen')
})
wo.on('connClose', function(reason) {
    console.log('client web: connClose', reason)
})
wo.on('connReconnect', function() {
    console.log('client web: connReconnect')
})
wo.on('error', function(msg) {
    console.log('client web: error', msg)
})
wo.on('serverPush', function(data, ctx) {
    console.log('client web: serverPush', ctx.mode, data)
})

//execute, 連線完成前之呼叫會排隊至連線完成後送出
wo.execute('add', { p1: 1, p2: 2 }, function({ prog, m }) {
    console.log('client web: execute', m, prog)
})
    .then(function(r) {
        console.log('client web: execute: add=', r)
    })
    .catch(function(err) {
        console.log('client web: execute failed', err)
    })

//push
wo.push('client web: push: hi', null, { mode: 'broadcast' })
    .then(function() {
        console.log('client web: push done')
    })
    .catch(function(err) {
        console.log('client web: push failed', err)
    })
```

## 用法

瀏覽器範例(伺服端見上方`w-conver-ws-server`之範例連結):

```alias
<script src="https://yuda-lyu.github.io/w-conver-ws-client-webworker/dist/w-converws-client-webworker.umd.js"></script>
<script>
    let WConverwsClientWebworker = window['w-converws-client-webworker']
    try {
        let wo = new WConverwsClientWebworker({ url: 'ws://localhost:8080', token: 'my-token' })
        wo.on('error', function(msg) {
            console.log('error=', msg)
        })
        wo.execute('add', { p1: 1, p2: 2 })
            .then(function(r) {
                console.log('add=', r)
            })
            .catch(function(err) {
                console.log('add failed=', err)
            })
    }
    catch (err) {
        //建構時同步拋錯: 設定錯誤, 或瀏覽器建不出Web Worker
        console.log('create failed=', err.message)
    }
</script>
```

### 設定

`opt`須為一般物件;只讀其自有屬性(含不可列舉者),每鍵只讀一次,不改寫`opt`;`undefined`與`null`為未給.

| 鍵 | 給了而無效時 |
| --- | --- |
| `url` | 建構時同步拋錯,規則與訊息同`w-conver-ws`之用戶端;未給者為`'ws://localhost:8080'` |
| `token`、`getToken` | 建構時同步拋錯(見〈權杖與`setToken`〉、〈失敗訊息〉) |
| `onTrace` | 不支援:給了函數者略過 |
| `funLog` | 視為未給(`opt.debug`為`true`時警告).給了函數者收全部診斷:主執行緒之監聽者與進度回呼之失敗,以及Web Worker內用戶端之設定警告與失敗(以訊息送回,由主執行緒呼叫) |
| 其餘 | 轉交Web Worker內之`w-conver-ws`用戶端,由其判定:無效(含給了函數、讀取時拋錯)者取預設 |

`opt.debug`為`true`時,Web Worker內之用戶端對無效值與未宣告之鍵各警告一次,只列鍵名不含值.

診斷一律由主執行緒輸出,Web Worker內不寫console:給了`opt.funLog`者交給它(`(label, safe, detail)`;設定警告為`(訊息, { fn, reason, key })`),未給者寫瀏覽器之console(設定警告用`console.warn`,失敗用`console.error`).來自Web Worker之細節經`postMessage`往返,其中之錯誤物件只保留名稱、訊息與堆疊;已呼叫`terminate()`者,尚未送達之診斷不輸出.

### 事件

| 事件 | 參數 | 發生時機 |
| --- | --- | --- |
| `connOpen` | 無 | 連線(含重連)完成握手 |
| `connClose` | `reason`字串 | 已開啟之連線結束 |
| `connReconnect` | 無 | 重連成功;與該次重連之`connOpen`先後順序不保證 |
| `error` | `msg`字串 | 錯誤 |
| `serverPush` | `data`, `ctx` | 伺服端推送;`ctx`為唯讀之`{ mode }`,`pushAll`為`'broadcast'`,`pushTo`為`'deliver'` |

語意與發出時機同`w-conver-ws`之用戶端.

監聽者逐一呼叫並各自隔離:某監聽者拋錯(或回傳之Promise被拒)時,其餘監聽者照常執行,並發一次`error`事件(`'listener threw'`);`error`事件之監聽者自己拋錯者不再發.錯誤細節只進診斷輸出:給了`opt.funLog`者交給它(`(label, safe, detail)`),未給者寫console(預設只有固定詞彙,`opt.logDetail`為`true`時另含細節);細節經遮罩,不含權杖.

### 函數

| 函數 | 回傳 | 說明 |
| --- | --- | --- |
| `execute(func, input, cbProgress, { signal })` | Promise | 呼叫伺服端函數;成功resolve伺服端之回覆(含`0`、`false`、`''`、`null`),失敗reject |
| `push(data, cbProgress, { mode, signal })` | Promise | 推送資料給伺服端;伺服端收妥後resolve `undefined`,失敗reject;`mode`為`'deliver'`(預設)或`'broadcast'` |
| `setToken(token)` | 無 | 更換權杖;非字串即拋錯 |
| `terminate()` | 無 | 立即結束Web Worker(取代`w-conver-ws`用戶端之`close()`);全部未落定之呼叫與其後之呼叫以`'closed'`失敗,其後之呼叫不發事件 |

- 進度回呼`cbProgress`收到`{ prog, p, m }`:`prog`為0～100之整數,`p`為已傳位元組數,`m`為`'upload'`或`'download'`.回呼拋錯(或回傳之Promise被拒)不影響該呼叫,每次呼叫只記一次診斷,不發`error`事件.
- `terminate()`之後,`execute`、`push`不檢查引數,一律以`'closed'`失敗;`w-conver-ws`用戶端之`close()`之後,`func`無效、`signal`無效或已中止者仍以其自身之原因失敗.
- 於輸入之取值器(getter)內呼叫`terminate()`或中止該呼叫之`signal`者,該呼叫分別以`'closed'`、`signal.reason`失敗.
- `func`、`input`、`data`與回覆經`postMessage`(structured clone)與二進位封包往返;不可複製之輸入(如函數)使呼叫reject `'invalid input: must be serializable'`.各種型別陣列、`DataView`、`ArrayBuffer`以原種類往返(伺服端須為晚於1.0.131之`w-conver-ws`);其餘之轉換規則見`w-conver-ws`之README〈值之往返〉.

### 權杖與`setToken`

函數不能跨執行緒,故不收`w-conver-ws`用戶端之`getToken`(給了`null`、`undefined`以外之值即拋錯;`null`、`undefined`視為未給),改給權杖字串`opt.token`;Web Worker每次(重)連線與每則請求以當下之權杖組`authorization`(`${tokenType} ${token}`),由伺服端之`verifyConn`驗證.權杖更新(換發、重新登入)時呼叫`setToken`:

```alias
wo.setToken(newToken)
```

連線時之驗證不通過(`verifyConn`對`connect`回否)者,用戶端發`error`(`'permission denied'`)後永久關閉、不再重連,其後之呼叫以`'permission denied'`失敗;此時`setToken`不能使之復原,須`terminate()`後以正確之權杖另建.

### 取消

`execute`、`push`可給`{ signal }`.中止時呼叫端立即以`signal.reason`失敗,並轉知Web Worker取消該呼叫(伺服端收到取消,其後之回覆丟棄);呼叫前已中止者不送出.

```alias
let ac = new AbortController()
wo.execute('longTask', {}, null, { signal: ac.signal })
    .catch(function(err) {
        console.log(err.name) //'AbortError'
    })
ac.abort()
```

### 失敗訊息

reject值與`error`事件值為`w-conver-ws`用戶端之固定詞彙(如`'disconnected'`、`'closed'`、`'timeout'`、`'permission denied'`、`'handler error'`;只見於`error`事件者如`'listener threw'`、`'can not connect'`)或伺服端`pm.reject`之值;中止者為`signal.reason`.本套件另有:`'invalid func: must be a non-empty string'`、`'invalid input: must be serializable'`、`'invalid output: must be serializable'`、`'invalid opt.signal: must be an AbortSignal'`;`'type error: <type>'`為Web Worker收到不明訊息型別時之`error`事件值(經本套件之介面不會發生).
`'can not connect'`表示連不上而**仍在重試**,不是關閉:每一段連不上之期間只發一次,伺服器可連上後自動恢復,等候中之呼叫不因此落定.伺服器之同時連線數已滿者亦同.
建立用戶端失敗(如給了`w-conver-ws`已移除之`opt.strSplitLength`)時不於建構時拋錯:發`error`事件,其後之呼叫以同一訊息失敗.
以下於建構時同步拋錯:`'invalid opt: must be a readable object'`(`opt`非一般物件,或其鍵無法列舉)、`'invalid opt.url: must be a ws: or wss: URL string without a fragment'`(給了而無效)、`'invalid opt.token: must be a readable value'`、`'invalid opt.getToken: must be a readable value'`(讀取該鍵時拋錯)、`'invalid opt.getToken: must not be given, use opt.token and setToken()'`、`'invalid opt.token: must be a string'`、`'invalid opt: must be serializable'`(設定含不可structured clone之值,如`Symbol`或內含函數之物件;直接給函數者見〈設定〉)、`'can not create web worker'`、`'crypto.getRandomValues is not available'`(執行環境不提供亂數來源,瀏覽器皆有).`setToken`之引數非字串時同步拋`'invalid token: must be a string'`.
`'can not create web worker'`表示Web Worker無法使用:瀏覽器建不出Web Worker(`Worker`不存在、建構拋錯)時,直接呼叫與`new`呼叫皆於建構時同步拋出此訊息之`Error`(瀏覽器之原始例外於`err.cause`).Web Worker建立後才載入失敗者(Worker程式碼語法錯誤、頂層求值拋錯、內容安全政策之`worker-src`不允許`blob:`等)建構時無法得知:終止Web Worker,發一次`error`事件,進行中與其後之呼叫皆以此訊息失敗.以Web Worker是否已回報載入完成區分兩階段,載入完成後之未捕捉錯誤本套件不處置(Web Worker續用).

## Breaking changes

### 晚於1.0.125之版本

內嵌之`w-conver-ws`用戶端更新為1.0.133,線上格式不變,伺服端不必同時升級.

| 項目 | 改前 | 改後 | 使用端該怎麼改 |
| --- | --- | --- | --- |
| 資料內之型別陣列(`Uint8Array`以外)、`DataView` | 收到者為一般物件,`BigInt64Array`、`BigUint64Array`被拒 | 收到者為原種類 | 移除自行轉回之程式;伺服端須為晚於1.0.131之`w-conver-ws`,較舊者不能讀這些型別 |
| 連不上而仍在重試 | 不發`error`事件 | 每一段連不上之期間發一次`error('can not connect')` | 收到`error`即當成已關閉(如另建用戶端)者,排除此詞彙 |

### 晚於1.0.124之版本

| 項目 | 改前 | 改後 | 使用端該怎麼改 |
| --- | --- | --- | --- |
| Web Worker內用戶端之診斷(設定警告、連線與握手之失敗) | 由Web Worker寫瀏覽器之console,`opt.funLog`收不到 | 由主執行緒輸出:給了`opt.funLog`者只交給它,未給者寫console | `opt.funLog`會多收到這些診斷;以`label`分辨 |
| `opt.funLog`給了非函數而`opt.debug`為`true` | 警告之開頭為`[w-conver-ws client]` | 開頭為`[w-conver-ws-client-webworker]` | 通常不必改 |

### 晚於1.0.123之版本

內嵌之`w-conver-ws`用戶端更新為1.0.131(原為1.0.129或更早),線上格式不變,伺服端不必同時升級;用戶端行為之改變另見該套件README〈晚於1.0.129之版本〉.

| 項目 | 改前 | 改後 | 使用端該怎麼改 |
| --- | --- | --- | --- |
| `opt.url`給了而無效(非`ws:`、`wss:`之絕對網址、含片段`#`、空字串、函數、`URL`物件) | 改連預設之`ws://localhost:8080`;`URL`物件者拋`'invalid opt: must be serializable'` | 建構時同步拋`'invalid opt.url: must be a ws: or wss: URL string without a fragment'` | 給完整之網址字串;要用預設者不給該鍵(或給`undefined`、`null`),不以空字串代替;網址來自設定或使用者輸入者,以`try`/`catch`包住建構 |
| 其餘鍵給了函數,或讀取時拋錯 | 視為未給,無訊息 | 視為給了而無效:取預設,`opt.debug`為`true`時警告;已移除之鍵(如`strSplitLength`)則發`error`事件且呼叫失敗 | 移除該鍵或改給有效之值 |
| `opt`之不可列舉之自有屬性 | 不讀(`token`因此成為空權杖) | 照讀 | 通常不必改 |
| `opt`之鍵無法列舉(如Proxy之陷阱拋錯) | 拋出原本之錯誤 | 拋`'invalid opt: must be a readable object'` | 改給一般物件 |
| 事件監聽者拋錯 | 其後之監聽者不執行,錯誤成為頁面之未捕捉錯誤 | 其餘監聽者照常,發`error('listener threw')`,細節只進診斷輸出 | 靠頁面之`error`、`unhandledrejection`收集監聽者之錯誤者,改監聽`error`事件或給`opt.funLog` |
| 進度回呼拋錯 | 錯誤成為頁面之未捕捉錯誤 | 只記診斷 | 同上,給`opt.funLog` |
| `opt.funLog` | 不作用 | 收主執行緒之診斷 | 不必改;不需要者移除該鍵 |
| `terminate()`之後,引數無效或`signal`已中止之呼叫 | 以`'invalid func: …'`、`'invalid opt.signal: …'`、`signal.reason`失敗,`signal`無效者另發`error`事件 | 一律以`'closed'`失敗,不發事件 | 不以該等訊息判斷是否已終止 |
| 於輸入之取值器內呼叫`terminate()`或中止 | 該呼叫永不落定,或未取消 | 以`'closed'`、`signal.reason`失敗,並取消該呼叫 | 不必改 |

### Upgrade Notes

本版改用`w-conver-ws` 1.0.118(協定2),介面與事件名全部改變,與舊版不相容,不留舊名之別名.**伺服端須同時升級**:協定2與舊協定無法互通;權杖改以`authorization`送出(舊版附於網址),伺服端須以`verifyConn`驗證.

| 舊版 | 本版 |
| --- | --- |
| `on('open')` | `on('connOpen')` |
| `on('openOnce')` | 移除;連線完成前之呼叫會排隊,可於建立後直接呼叫 |
| `on('close')` | `on('connClose', (reason) => …)` |
| `on('reconn')` | `on('connReconnect')` |
| `on('broadcast')`、`on('deliver')` | `on('serverPush', (data, ctx) => …)`,以`ctx.mode`分辨 |
| `broadcast(data, cb)`、`deliver(data, cb)` | `push(data, cb, { mode: 'broadcast' })`、`push(data, cb)` |
| 進度回呼收到數字 | 收到`{ prog, p, m }` |
| `execute`失敗時Promise永不落定 | reject,呼叫端須處理(`.catch`或`try`) |
| `on('error')`之值為`{ msg, err }` | 值為字串 |
| `opt.strSplitLength` | 移除;改用`opt.chunkBytes` |
| `opt.token`預設`'*'` | 預設`''` |
| `terminate()`後未完成之呼叫永不落定 | 以`'closed'`失敗 |
| 建不出Web Worker時回`null`(以`new`呼叫者得空物件) | 兩種呼叫皆拋錯`'can not create web worker'`,以`try`/`catch`處理,不再以回傳值判斷 |
| Web Worker載入失敗時呼叫永不落定 | 發`error`事件,呼叫以`'can not create web worker'`失敗 |

盤點使用端之舊用法(於使用端之專案根執行;命中者逐一改寫):

```alias
git grep -nE "\.on\([[:space:]]*['\"](open|openOnce|close|reconn|broadcast|deliver)['\"]"
git grep -nE "\.(broadcast|deliver)[[:space:]]*\("
git grep -nE "strSplitLength|openOnce"
git grep -nE "\.on\([[:space:]]*['\"]error['\"]"     # 逐一檢查是否仍讀 .msg、.err
git grep -nE "\.execute[[:space:]]*\("               # 逐一檢查失敗處理與進度回呼之參數
git grep -nE "w-conver-ws-client-webworker|WConverwsClientWebworker"  # 逐一檢查建構處以try/catch處理, 移除對回傳值之null判斷
```

前三項會一併命中其他套件之同名事件或函數(如DOM、串流),逐一辨認是否為本套件之物件.

## Documentation
To view documentation or get support, visit [docs](https://yuda-lyu.github.io/w-conver-ws-client-webworker/WConverwsClientWebworker.html).