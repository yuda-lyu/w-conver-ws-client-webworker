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
| WConverwsClientWebworker | [opt], [opt.url], [opt.token], [opt.tokenType], [opt.reconnection], [opt.reconnectionAttempts], [opt.reconnectionDelay], [opt.reconnectionDelayMax], [opt.randomizationFactor], [opt.chunkBytes], [opt.maxMessageBytes], [opt.timeout] | 於瀏覽器(Browser)通過Web Worker建立WebSocket使用者端物件 |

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

### 事件

| 事件 | 參數 | 發生時機 |
| --- | --- | --- |
| `connOpen` | 無 | 連線(含重連)完成握手 |
| `connClose` | `reason`字串 | 已開啟之連線結束 |
| `connReconnect` | 無 | 重連成功;與該次重連之`connOpen`先後順序不保證 |
| `error` | `msg`字串 | 錯誤 |
| `serverPush` | `data`, `ctx` | 伺服端推送;`ctx`為唯讀之`{ mode }`,`pushAll`為`'broadcast'`,`pushTo`為`'deliver'` |

語意與發出時機同`w-conver-ws`之用戶端.

### 函數

| 函數 | 回傳 | 說明 |
| --- | --- | --- |
| `execute(func, input, cbProgress, { signal })` | Promise | 呼叫伺服端函數;成功resolve伺服端之回覆(含`0`、`false`、`''`、`null`),失敗reject |
| `push(data, cbProgress, { mode, signal })` | Promise | 推送資料給伺服端;伺服端收妥後resolve `undefined`,失敗reject;`mode`為`'deliver'`(預設)或`'broadcast'` |
| `setToken(token)` | 無 | 更換權杖;非字串即拋錯 |
| `terminate()` | 無 | 立即結束Web Worker(取代`w-conver-ws`用戶端之`close()`);全部未落定之呼叫與其後之呼叫以`'closed'`失敗 |

- 進度回呼`cbProgress`收到`{ prog, p, m }`:`prog`為0～100之整數,`p`為已傳位元組數,`m`為`'upload'`或`'download'`.
- `func`、`input`、`data`與回覆經`postMessage`(structured clone)與二進位封包往返;不可複製之輸入(如函數)使呼叫reject `'invalid input: must be serializable'`.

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

reject值與`error`事件值為`w-conver-ws`用戶端之固定詞彙(如`'disconnected'`、`'closed'`、`'timeout'`、`'permission denied'`、`'handler error'`)或伺服端`pm.reject`之值;中止者為`signal.reason`.本套件另有:`'invalid func: must be a non-empty string'`、`'invalid input: must be serializable'`、`'invalid output: must be serializable'`、`'invalid opt.signal: must be an AbortSignal'`;`'type error: <type>'`為Web Worker收到不明訊息型別時之`error`事件值(經本套件之介面不會發生).
建立用戶端失敗(如給了`w-conver-ws`已移除之`opt.strSplitLength`)時不於建構時拋錯:發`error`事件,其後之呼叫以同一訊息失敗.
以下於建構時同步拋錯:`'invalid opt: must be a readable object'`、`'invalid opt.token: must be a readable value'`、`'invalid opt.getToken: must be a readable value'`(讀取該鍵時拋錯)、`'invalid opt.getToken: must not be given, use opt.token and setToken()'`、`'invalid opt.token: must be a string'`、`'invalid opt: must be serializable'`(設定含不可structured clone之值,如`URL`物件)、`'can not create web worker'`、`'crypto.getRandomValues is not available'`(執行環境不提供亂數來源,瀏覽器皆有).`setToken`之引數非字串時同步拋`'invalid token: must be a string'`.
`'can not create web worker'`表示Web Worker無法使用:瀏覽器建不出Web Worker(`Worker`不存在、建構拋錯)時,直接呼叫與`new`呼叫皆於建構時同步拋出此訊息之`Error`(瀏覽器之原始例外於`err.cause`).Web Worker建立後才載入失敗者(Worker程式碼語法錯誤、頂層求值拋錯、內容安全政策之`worker-src`不允許`blob:`等)建構時無法得知:終止Web Worker,發一次`error`事件,進行中與其後之呼叫皆以此訊息失敗.以Web Worker是否已回報載入完成區分兩階段,載入完成後之未捕捉錯誤本套件不處置(Web Worker續用).

## Breaking changes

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