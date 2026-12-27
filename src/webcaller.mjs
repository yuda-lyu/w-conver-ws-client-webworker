import genID from 'wsemi/src/genID.mjs'
import genPm from 'wsemi/src/genPm.mjs'
import Evem from 'wsemi/src/evem.mjs'
import isfun from 'wsemi/src/isfun.mjs'
import isPlainObj from 'wsemi/src/isPlainObj.mjs'
import isAbortSignal from 'wsemi/src/isAbortSignal.mjs'
//import b642u8arr from 'wsemi/src/b642u8arr.mjs'
import b642str from 'wsemi/src/b642str.mjs'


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
        return new Worker(URL.createObjectURL(blob))
    }
    catch (e) {
        //console.log('can not use BlobBuilder', e)
    }

    try {
        //blob for Chrome 8+, Firefox 6+, Safari 6.0+, Opera 15+
        blob = new Blob([code])
        return new Worker(URL.createObjectURL(blob))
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


//parseOpt, 取可交給Worker之設定(不改寫呼叫端之opt, 每鍵只讀一次; 函數不能跨執行緒, 不轉送)
function parseOpt(opt) {

    //check
    if (opt === undefined || opt === null) {
        return {}
    }
    if (!isPlainObj(opt)) {
        throw new Error('invalid opt: must be a readable object')
    }

    //o
    let o = {}
    Object.keys(opt).forEach((k) => {
        let v
        try {
            v = opt[k]
        }
        catch (err) {
            if (k === 'token' || k === 'getToken') {
                throw new Error(`invalid opt.${k}: must be a readable value`)
            }
            return //其餘鍵讀取拋錯視為未給
        }
        if (k === 'getToken' && v !== undefined && v !== null) {
            throw new Error('invalid opt.getToken: must not be given, use opt.token and setToken()')
        }
        if (k === 'token' && v !== undefined && v !== null && typeof v !== 'string') {
            throw new Error('invalid opt.token: must be a string') //含函數, 不得靜默當成未給而以空權杖連線
        }
        if (typeof v !== 'function') {
            o[k] = v
        }
    })

    return o
}


/**
 * 於瀏覽器(Browser)通過Web Worker建立WebSocket使用者端物件
 *
 * 本套件於Web Worker內執行w-conver-ws之用戶端(WConverwsClient), 事件與方法之語意同該用戶端, 資料經postMessage(structured clone)往返主執行緒與Worker。
 *
 * 與w-conver-ws用戶端之差異:
 *
 * 1. 函數不能跨執行緒: 不收opt.getToken(改給權杖字串opt.token, 執行中以setToken更換); opt.onTrace、opt.funLog不轉送至Worker。
 * 2. opt.signal仍可使用: 中止時呼叫端立即以signal.reason失敗, 並轉知Worker取消該呼叫(伺服器收到cancel)。
 * 3. 終止用terminate()(取代close()): 立即結束Worker(不發connClose事件), 全部未落定之呼叫以'closed'失敗, 其後之呼叫亦以'closed'失敗。
 * 4. 建立用戶端失敗(如給了w-conver-ws已移除之opt.strSplitLength)時, 不於建構時拋錯: 發error事件, 其後之呼叫以同一訊息失敗。
 *
 * 建構時同步拋錯者(直接呼叫與new呼叫一致): opt非一般物件、給了opt.getToken、opt.token非字串、設定含不可structured clone之值、瀏覽器建不出Web Worker('can not create web worker', 原始例外於cause)。
 *
 * Web Worker建立後載入失敗(Worker程式碼語法錯誤或頂層拋錯、內容安全政策不允許blob: worker等)於建構時無法得知: 終止Worker, 發error事件(msg為'can not create web worker'), 全部呼叫以同一訊息失敗; 載入完成(Worker回就緒訊息)後之未捕捉錯誤不處置。
 *
 * 連線時被伺服器拒絕(verifyConn不通過)後用戶端永久關閉、不再重連, setToken不能使之復原, 須terminate()後另建。
 *
 * @class
 * @param {Object} [opt={}] 輸入設定參數物件, 須為一般物件; 除函數值外之鍵皆轉交w-conver-ws之用戶端
 * @param {String} [opt.url='ws://localhost:8080'] 輸入WebSocket伺服器ws網址(ws:或wss:之絕對網址, 不得含片段'#')，預設為'ws://localhost:8080'
 * @param {String} [opt.token=''] 輸入使用者認證用token字串，預設為''
 * @param {String} [opt.tokenType='Bearer'] 輸入token類型字串，與token組成authorization(`${tokenType} ${token}`)
 * @param {Boolean} [opt.reconnection=true] 輸入是否自動重連
 * @param {Integer} [opt.reconnectionAttempts=Infinity] 輸入連續重連之次數上限
 * @param {Integer} [opt.reconnectionDelay=1000] 輸入首次重連延遲毫秒數(≥100)
 * @param {Integer} [opt.reconnectionDelayMax=5000] 輸入重連延遲上限毫秒數
 * @param {Number} [opt.randomizationFactor=0.5] 輸入重連延遲之隨機偏移比例(0～1)
 * @param {Integer} [opt.chunkBytes=524288] 輸入每片位元組數(16384～1048576)
 * @param {Integer} [opt.maxMessageBytes=104857600] 輸入接收之單一訊息位元組上限
 * @param {Integer} [opt.timeout=300000] 輸入execute與push之閒置逾時毫秒數，0為不限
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


    //o, 檢查先於任何副作用
    let o = parseOpt(opt)


    //idInit, 先於建立Worker: 執行環境不提供crypto.getRandomValues時拋出其原因, 不遺留Worker
    let idInit = genID()


    //ee
    let ee = new Evem()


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
            input: o,
        })
    }
    catch (err) {
        wk.terminate() //建構失敗不遺留Worker
        throw new Error('invalid opt: must be serializable')
    }


    function setToken(token) {

        //check
        if (typeof token !== 'string') {
            throw new Error('invalid token: must be a string')
        }
        if (wk === null) {
            return
        }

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


    //request, execute與push之共用流程
    function request(msg, cbProgress, ropt) {

        //pm
        let pm = genPm()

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
        if (signal !== null && !isAbortSignal(signal)) {
            pm.reject('invalid opt.signal: must be an AbortSignal')
            setTimeout(() => { //非同步發出, 監聽者拋錯不使呼叫端由取得Promise變為同步拋錯
                ee.emit('error', 'invalid opt.signal: must be an AbortSignal')
            }, 0)
            return pm
        }
        if (signal !== null && signal.aborted) {
            pm.reject(signal.reason)
            return pm
        }
        if (wk === null) {
            pm.reject(msgClosed)
            return pm
        }

        //_id
        let _id = genID()

        //postMessage
        try {
            wk.postMessage({
                ...msg,
                _id,
                signal: signal !== null,
            })
        }
        catch (err) {
            pm.reject('invalid input: must be serializable')
            return pm
        }

        //rec
        let onAbort = null
        let rec = {
            progress: (prog) => {
                if (isfun(cbProgress)) {
                    cbProgress(prog)
                }
            },
            settle: (ok, v) => {
                pending.delete(_id)
                if (onAbort !== null) {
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
        pending.set(_id, rec)

        //abort
        if (signal !== null) {
            onAbort = () => {
                wk.postMessage({
                    _id,
                    type: 'abort',
                })
                rec.settle(false, signal.reason)
            }
            signal.addEventListener('abort', onAbort)
        }

        return pm
    }


    function execute(func, input, cbProgress, ropt) {

        //check
        if (typeof func !== 'string' || func === '') {
            let pm = genPm()
            pm.reject('invalid func: must be a non-empty string')
            return pm
        }

        return request({ type: 'execute', func, input }, cbProgress, ropt)
    }


    function push(data, cbProgress, ropt) {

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

        if (_id === 'system') {

            //args, ctx經postMessage後不再凍結, 復原為唯讀
            let args = data.args
            if (data.func === 'serverPush') {
                args = [args[0], Object.freeze(args[1])]
            }

            //emit
            ee.emit(data.func, ...args)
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
        ee.emit('error', 'can not create web worker')
    }


    //save
    ee.execute = execute
    ee.push = push
    ee.setToken = setToken
    ee.terminate = terminate


    return ee
}


export default WConverwsClientWebworker
