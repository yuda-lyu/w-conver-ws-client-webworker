import genID from 'wsemi/src/genID.mjs'
import genPm from 'wsemi/src/genPm.mjs'
import Evem from 'wsemi/src/evem.mjs'
import evEmit from 'wsemi/src/evEmit.mjs'
import getDiag from 'wsemi/src/getDiag.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import isCallbackFun from 'wsemi/src/isCallbackFun.mjs'
import isAbortSignal from 'wsemi/src/isAbortSignal.mjs'
//import b642u8arr from 'wsemi/src/b642u8arr.mjs'
import b642str from 'wsemi/src/b642str.mjs'
import { authSecrets } from 'w-conver-core/src/authSecrets.mjs'


//codeB64, 此處需提供worker執行程式碼, 因有特殊符號編譯困難, 故需先轉base64再使用
let codeB64 = '{codeB64}'

//code
//let code = b642u8arr(codeB64)
let code = b642str(codeB64)


function genWebWorker(code) {

    //URL
    let URL = window.URL || window.webkitURL

    //blob
    let blob

    //fromBlob, 以Blob網址建立Worker, 不論成敗皆撤銷該網址(未撤銷者其程式碼留至頁面卸載); 建構子返回時已取得內容, 其後撤銷不影響載入
    let fromBlob = (blob) => {
        let url = URL.createObjectURL(blob)
        try {
            return new Worker(url)
        }
        finally {
            try {
                URL.revokeObjectURL(url)
            }
            catch (e) {} //撤銷失敗不影響已建立之Worker
        }
    }

    //cause, Blob方式(現行瀏覽器之主要方式)之原始例外; BlobBuilder僅IE11有, data URL方式之例外訊息可能含整份程式碼, 皆不取
    let cause

    try {
        //BlobBuilder for IE11, 依然有安全性問題
        let BlobBuilder = window.BlobBuilder ||
            window.WebKitBlobBuilder ||
            window.MozBlobBuilder ||
            window.MSBlobBuilder
        blob = new BlobBuilder()
        blob.append(code)
        blob = blob.getBlob()
        return fromBlob(blob)
    }
    catch (e) {
        //console.log('can not use BlobBuilder', e)
    }

    try {
        //blob for Chrome 8+, Firefox 6+, Safari 6.0+, Opera 15+
        blob = new Blob([code])
        return fromBlob(blob)
    }
    catch (e) {
        //console.log('can not use Blob', e)
        cause = e
    }

    try {
        //data:application/javascript for Opera 10.60 - 12
        return new Worker('data:application/javascript,' + encodeURIComponent(code))
    }
    catch (e) {
        //console.log('can not use application/javascript', e)
    }

    //建不出即於當下拋錯, 直接呼叫與new呼叫一致(回null時new呼叫者依JS語意得空物件); 本函數不接收opt, cause不含權杖
    throw new Error('can not create web worker', { cause })
}


//isWsUrl, 判定同w-conver-ws用戶端(該函數未匯出, 為免把整個用戶端打包進主執行緒而另寫; 測試以同一批輸入與WConverwsClient.parseOpt比對)
function isWsUrl(v) {
    if (typeof v !== 'string' || v.includes('#')) {
        return false
    }
    try {
        let u = new URL(v)
        return u.protocol === 'ws:' || u.protocol === 'wss:'
    }
    catch (err) {
        return false
    }
}


//parseOpt, 取可交給Worker之設定(不改寫呼叫端之opt, 每鍵只讀一次)
//主執行緒只檢查本套件自有規則之鍵(getToken、token)與連線目標(url), 其餘鍵由Worker內之w-conver-ws用戶端判定(無效取預設, debug時警告, 未宣告之鍵亦由其警告), 不另抄其鍵表
function parseOpt(opt) {

    //names, 全部自有鍵(含不可列舉者); 列舉不出者無法得知給了哪些, 不得以預設連線
    let names = []
    if (opt !== undefined && opt !== null) {
        try {
            names = Object.getOwnPropertyNames(opt)
        }
        catch (err) {
            throw new Error('invalid opt: must be a readable object')
        }
    }

    //rd
    let rd = getOptReader('w-conver-ws-client-webworker', opt).assertOpt()

    //getToken, token, url
    let getToken = rd.strictRaw('getToken')
    if (getToken !== undefined && getToken !== null) {
        throw new Error('invalid opt.getToken: must not be given, use opt.token and setToken()')
    }
    let token = rd.strictRaw('token')
    if (token !== undefined && token !== null && typeof token !== 'string') {
        throw new Error('invalid opt.token: must be a string') //含函數, 不得靜默當成未給而以空權杖連線
    }
    rd.strict('url', null, isWsUrl, 'a ws: or wss: URL string without a fragment')

    //funLog, 只供主執行緒之出口, 不轉送(Worker內之診斷一律轉送回主執行緒), 故無效者於此警告
    let funLog = rd('funLog', null, isCallbackFun, 'a function', 'none')

    //input, 函數不能跨執行緒: onTrace給了函數者不轉送; 其餘鍵給了函數或讀取拋錯者屬給了而無效, 以空物件(對各鍵皆為無效值)代之, 使用戶端之處置同直接給它
    let input = {}
    names.forEach((k) => {
        if (k === 'funLog') {
            return
        }
        let v = rd.read(k)
        let isFun = typeof v === 'function'
        if (isFun && k === 'onTrace') {
            return
        }
        input[k] = isFun || rd.status(k) === 'unreadable' ? {} : v
    })

    return {
        input,
        token: typeof token === 'string' ? token : '',
        logDetail: rd.read('logDetail'),
        funLog,
    }
}


/**
 * 於瀏覽器(Browser)通過Web Worker建立WebSocket使用者端物件
 *
 * 本套件於Web Worker內執行w-conver-ws之用戶端(WConverwsClient), 事件與方法之語意同該用戶端, 資料經postMessage(structured clone)往返主執行緒與Worker。
 *
 * 與w-conver-ws用戶端之差異:
 *
 * 1. 函數不能跨執行緒: 不收opt.getToken(改給權杖字串opt.token, 執行中以setToken更換); opt.onTrace不支援(給了函數者略過); opt.funLog於主執行緒呼叫, Worker內用戶端之診斷(設定警告與失敗)以訊息送回後一併交給它, 其細節之錯誤物件只保留名稱、訊息與堆疊; 其餘鍵給了函數者視為給了而無效。
 * 2. opt.signal仍可使用: 中止時呼叫端立即以signal.reason失敗, 並轉知Worker取消該呼叫(伺服器收到cancel)。
 * 3. 終止用terminate()(取代close()): 立即結束Worker(不發connClose事件), 全部未落定之呼叫以'closed'失敗, 其後之呼叫不論引數是否有效皆以'closed'失敗且不發事件(close()之後, func、signal無效或signal已中止者仍以其自身之原因失敗)。
 * 4. 建立用戶端失敗(如給了w-conver-ws已移除之opt.strSplitLength)時, 不於建構時拋錯: 發error事件, 其後之呼叫以同一訊息失敗。
 *
 * 設定: 只讀opt之自有屬性(含不可列舉者), 每鍵只讀一次, 不改寫opt; undefined與null為未給。opt.token、opt.getToken、opt.url、opt.funLog以外之鍵由Worker內之w-conver-ws用戶端判定, 給了而無效(含給了函數、讀取拋錯)者取預設, opt.debug為true時對無效者與未宣告之鍵各警告一次(不含值)。
 *
 * 建構時同步拋錯者(直接呼叫與new呼叫一致): opt非一般物件或其鍵無法列舉、給了opt.getToken、opt.token非字串、opt.url給了而無效、設定含不可structured clone之值(函數除外)、瀏覽器建不出Web Worker('can not create web worker', 原始例外於cause)。
 *
 * Web Worker建立後載入失敗(Worker程式碼語法錯誤或頂層拋錯、內容安全政策不允許blob: worker等)於建構時無法得知: 終止Worker, 發error事件(msg為'can not create web worker'), 全部呼叫以同一訊息失敗; 載入完成(Worker回就緒訊息)後之未捕捉錯誤不處置。
 *
 * 連線時被伺服器拒絕(verifyConn不通過)後用戶端永久關閉、不再重連, setToken不能使之復原, 須terminate()後另建。
 *
 * @class
 * @param {Object} [opt={}] 輸入設定參數物件, 須為一般物件; 除funLog與給了函數之onTrace外, 各鍵皆轉交w-conver-ws之用戶端
 * @param {String} [opt.url='ws://localhost:8080'] 輸入WebSocket伺服器ws網址(ws:或wss:之絕對網址, 不得含片段'#')，預設為'ws://localhost:8080'，給了而無效時同步拋錯
 * @param {String} [opt.token=''] 輸入使用者認證用token字串，預設為''
 * @param {String} [opt.tokenType='Bearer'] 輸入token類型字串，與token組成authorization(`${tokenType} ${token}`)
 * @param {Boolean} [opt.reconnection=true] 輸入是否自動重連
 * @param {Integer} [opt.reconnectionAttempts=Infinity] 輸入連續重連之次數上限
 * @param {Integer} [opt.reconnectionDelay=1000] 輸入首次重連延遲毫秒數(≥100)
 * @param {Integer} [opt.reconnectionDelayMax=max(5000, reconnectionDelay)] 輸入重連延遲上限毫秒數(≥reconnectionDelay)
 * @param {Number} [opt.randomizationFactor=0.5] 輸入重連延遲之隨機偏移比例(0～1)
 * @param {Integer} [opt.chunkBytes=524288] 輸入每片位元組數(16384～1048576)
 * @param {Integer} [opt.maxMessageBytes=104857600] 輸入接收之單一訊息位元組上限
 * @param {Integer} [opt.timeout=300000] 輸入execute與push之閒置逾時毫秒數，0為不限
 * @param {Function} [opt.funLog] 輸入診斷輸出函數(label, safe, detail)=>{}，於主執行緒呼叫，含Web Worker內用戶端之診斷，未給時寫console(設定警告為warn，失敗為error)；細節經遮罩，不含權杖
 * @param {Boolean} [opt.logDetail=false] 輸入console是否輸出遮罩後之細節
 * @param {Boolean} [opt.debug=false] 輸入設定無效或有未宣告之鍵時是否警告(不含值)
 * @returns {Object} 回傳通訊物件，事件connOpen、connClose(reason)、connReconnect、error(msg)、serverPush(data, ctx)，函數execute(func, input, cbProgress, { signal })、push(data, cbProgress, { mode, signal })、setToken(token)、terminate()
 * @example
 *
 * <script src="dist/w-converws-client-webworker.umd.js"></script>
 *
 * let opt = {
 *     url: 'ws://localhost:8080',
 *     token: 'my-token',
 * }
 *
 * //new
 * let WConverwsClient = window['w-converws-client-webworker']
 * let wo = new WConverwsClient(opt)
 *
 * wo.on('connOpen', function() {
 *     console.log('client web: connOpen')
 *
 *     //execute
 *     wo.execute('add', { p1: 1, p2: 2 },
 *         function ({ prog, m }) {
 *             console.log('client web: execute', m, prog)
 *         })
 *         .then(function(r) {
 *             console.log('client web: execute: add=', r)
 *         })
 *         .catch(function(err) {
 *             console.log('client web: execute failed=', err)
 *         })
 *
 *     //push
 *     wo.push('client web push hi', function ({ prog }) {
 *         console.log('client web: push prog=', prog)
 *     })
 *         .then(function() {
 *             console.log('client web: push done')
 *         })
 *
 * })
 * wo.on('connClose', function(reason) {
 *     console.log('client web: connClose', reason)
 * })
 * wo.on('connReconnect', function() {
 *     console.log('client web: connReconnect')
 * })
 * wo.on('serverPush', function(data, ctx) {
 *     console.log('client web: serverPush', ctx.mode, data)
 * })
 * wo.on('error', function(msg) {
 *     console.log('client web: error', msg)
 * })
 *
 * //換權杖, 其後之呼叫與重連使用新權杖
 * wo.setToken('new-token')
 *
 * //中止
 * let ac = new AbortController()
 * wo.execute('longTask', {}, null, { signal: ac.signal })
 *     .catch(function(err) {
 *         console.log('client web: aborted', err)
 *     })
 * ac.abort()
 *
 * //結束
 * wo.terminate()
 *
 */
function WConverwsClientWebworker(opt) {


    //po, 檢查先於任何副作用
    let po = parseOpt(opt)


    //idInit, 先於建立Worker: 執行環境不提供crypto.getRandomValues時拋出其原因, 不遺留Worker
    let idInit = genID()


    //ee
    let ee = new Evem()


    //token, 目前之權杖, 只供診斷輸出之遮罩
    let token = po.token


    //diag, 診斷輸出之唯一出口(主執行緒之監聽者與進度回呼之失敗, 及Worker內用戶端轉送者), 輸出當下遮罩目前之權杖; safeKeys含用戶端之各鍵與其設定警告之fn、reason、key
    let diag = getDiag({ logDetail: po.logDetail, funLog: po.funLog }, { safeKeys: ['code', 'apiType', 'count', 'fn', 'reason', 'key'], secrets: () => authSecrets(token) })


    //diagWorker, 輸出Worker內用戶端轉送之診斷(原等級不隨訊息而來): 設定警告(safe帶fn)用console.warn且只輸出訊息(safe之內容已在其中), 其餘為失敗用console.error
    function diagWorker(args) {
        let [label, safe] = args
        if (safe && safe.fn !== undefined) {
            diag(label, po.funLog === null ? undefined : safe, undefined, 'warn') //設定警告沒有細節
            return
        }
        diag(label, safe, args.length > 2 ? () => args[2] : undefined, 'error')
    }


    //emitSafe, 同w-conver-ws用戶端(w-conver-core之emitSafe): 逐一呼叫監聽者並各自隔離, 失敗者記診斷並發error('listener threw'); error事件之監聽者失敗只隔離(防遞迴)
    function emitSafe(name, ...args) {
        evEmit(ee, name, args, {
            funError: (err) => {
                if (name !== 'error') {
                    diag('listener threw', { code: name }, () => err, 'error')
                    emitSafe('error', 'listener threw')
                }
            },
        })
    }


    //makeProgress, 同w-conver-ws用戶端(w-conver-core之makeProgress): 進度回呼之拋錯與拒絕只記一次診斷, 不中斷; 另遮罩呼叫當時之權杖(其後可能已更換)
    function makeProgress(cbProgress) {
        if (!isCallbackFun(cbProgress)) {
            return () => {}
        }
        let values = authSecrets(token)
        let warned = false
        let warn = (err) => {
            if (!warned) {
                warned = true
                diag.with({ values })('cbProgress threw', undefined, () => err, 'warn')
            }
        }
        return (prog) => {
            try {
                let v = cbProgress(prog)
                if (v && typeof v.then === 'function') {
                    v.then(null, warn)
                }
            }
            catch (err) {
                warn(err)
            }
        }
    }


    //wk
    // let blob = new Blob([code], { type: 'text/javascript' })
    // let url = URL.createObjectURL(blob)
    // let wk = new Worker(url)
    // let wk = new Worker('./wkapi/wscs_webworker.mjs')
    let wk = genWebWorker(code) //IE11安全性問題等建不出者拋錯


    //pending, _id -> 未落定之呼叫
    let pending = new Map()


    //msgClosed, Worker已結束時呼叫之失敗訊息
    let msgClosed = 'closed'


    //postMessage
    try {
        wk.postMessage({
            _id: idInit,
            type: 'init',
            input: po.input,
            noDetail: po.funLog === null && po.logDetail !== true, //無人收細節者, Worker不取亦不送
        })
    }
    catch (err) {
        wk.terminate() //建構失敗不遺留Worker
        throw new Error('invalid opt: must be serializable')
    }


    function setToken(tokenNew) {

        //check
        if (typeof tokenNew !== 'string') {
            throw new Error('invalid token: must be a string')
        }
        if (wk === null) {
            return
        }

        //token
        token = tokenNew

        //postMessage
        wk.postMessage({
            type: 'setToken',
            token,
        })

    }


    //close, 結束Worker並使全部未落定之呼叫以msg失敗, 其後之呼叫亦以msg失敗
    function close(msg) {

        //msgClosed
        msgClosed = msg

        //terminate
        if (wk !== null) {
            wk.terminate()
            wk = null
        }

        //settle
        pending.forEach((rec) => {
            rec.settle(false, msg)
        })

    }


    function terminate() {
        close('closed')
    }


    //refuse, 不送出而以v失敗
    function refuse(v) {
        let pm = genPm()
        pm.reject(v)
        return pm
    }


    //request, execute與push之共用流程
    //讀取ropt、postMessage(structured clone)皆會同步執行使用端之取值器, 其內可終止、中止或再次呼叫: 其後一律以現行之狀態為準
    function request(msg, cbProgress, ropt) {

        //progress
        let progress = makeProgress(cbProgress)

        //signal
        let signal = null
        try {
            signal = ropt ? ropt.signal : null //只讀一次
        }
        catch (err) {
            signal = false
        }
        if (signal === undefined) {
            signal = null
        }
        if (wk === null) {
            return refuse(msgClosed) //讀取signal(或push之mode)時已終止
        }
        if (signal !== null && !isAbortSignal(signal)) {
            setTimeout(() => { //非同步發出, 呼叫端先取得Promise
                if (wk !== null) {
                    emitSafe('error', 'invalid opt.signal: must be an AbortSignal')
                }
            }, 0)
            return refuse('invalid opt.signal: must be an AbortSignal')
        }
        if (signal !== null && signal.aborted) {
            return refuse(signal.reason)
        }

        //pm, _id
        let pm = genPm()
        let _id = genID()

        //sendAbort, 轉知Worker取消該呼叫
        let sendAbort = () => {
            wk.postMessage({
                _id,
                type: 'abort',
            })
        }

        //onAbort, 送出之前中止者由送出後之重查轉知(Worker須先收到呼叫才認得取消)
        let posted = false
        let onAbort = () => {
            rec.settle(false, signal.reason)
            if (posted) {
                sendAbort()
            }
        }

        //rec, 落定以首次為準
        let rec = {
            progress,
            settle: (ok, v) => {
                if (!pending.delete(_id)) {
                    return
                }
                if (signal !== null) {
                    signal.removeEventListener('abort', onAbort)
                }
                if (ok) {
                    pm.resolve(v)
                }
                else {
                    pm.reject(v)
                }
            },
        }

        //登記與監聽先於送出: 序列化期間之終止與中止方能使本呼叫落定
        pending.set(_id, rec)
        if (signal !== null) {
            signal.addEventListener('abort', onAbort)
        }

        //postMessage
        try {
            wk.postMessage({
                ...msg,
                _id,
                signal: signal !== null,
            })
        }
        catch (err) {
            rec.settle(false, 'invalid input: must be serializable') //序列化期間已落定者不改寫
            return pm
        }
        posted = true

        //序列化期間已中止而未終止者, 補送取消
        if (wk !== null && !pending.has(_id)) {
            sendAbort()
        }

        return pm
    }


    function execute(func, input, cbProgress, ropt) {

        //check, 已終止者先於引數之檢查
        if (wk === null) {
            return refuse(msgClosed)
        }
        if (typeof func !== 'string' || func === '') {
            return refuse('invalid func: must be a non-empty string')
        }

        return request({ type: 'execute', func, input }, cbProgress, ropt)
    }


    function push(data, cbProgress, ropt) {

        //check, 已終止者先於引數之讀取
        if (wk === null) {
            return refuse(msgClosed)
        }

        //mode
        let mode
        try {
            mode = ropt ? ropt.mode : undefined //只讀一次
        }
        catch (err) {
            mode = undefined
        }
        if (mode !== 'broadcast') {
            mode = 'deliver'
        }

        return request({ type: 'push', input: data, mode }, cbProgress, ropt)
    }


    //ready, Worker程式碼之頂層求值完成時回就緒訊息; 收到前為載入階段, 其後為執行中
    let ready = false


    wk.onmessage = function (e) {

        //data
        let data = e.data

        //_id
        let _id = data._id

        if (_id === 'ready') {
            ready = true
            return
        }

        if (_id === 'diag') {
            diagWorker(data.args)
            return
        }

        if (_id === 'system') {

            //args, ctx經postMessage後不再凍結, 復原為唯讀
            let args = data.args
            if (data.func === 'serverPush') {
                args = [args[0], Object.freeze(args[1])]
            }

            //emit
            emitSafe(data.func, ...args)
            return

        }

        //rec, 已落定(中止、終止)者之遲到訊息丟棄
        let rec = pending.get(_id)
        if (rec === undefined) {
            return
        }

        if (data.kind === 'progress') {
            rec.progress(data.value)
        }
        else {
            rec.settle(data.kind === 'resolve', data.value)
        }

    }


    //Worker載入失敗(程式碼語法錯誤、頂層拋錯、內容安全政策不允許blob: worker等)於建構後始得知: 就緒前之任何錯誤事件皆屬之(有無message皆然);
    //就緒後帶message之ErrorEvent為執行中之錯誤, 不處置
    wk.onerror = function (e) {
        if (wk === null || (ready && typeof e.message === 'string')) {
            return
        }
        close('can not create web worker')
        emitSafe('error', 'can not create web worker')
    }


    //save
    ee.execute = execute
    ee.push = push
    ee.setToken = setToken
    ee.terminate = terminate


    return ee
}


export default WConverwsClientWebworker
