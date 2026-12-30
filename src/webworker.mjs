//WConverwsClient
//self.importScripts('w-converws-client.umd.js')
//let WConverwsClient = self['w-converws-client']


//此處需引用w-conver-ws-client的iife及壓縮過的程式碼, 直接取得WConverwsClient
//此處還需要添加promise, 因為可能用於ie11環境


//wo, token, errInit, ctrls
let wo = null
let token = ''
let errInit = null //建立wo失敗時之訊息, 其後之呼叫皆以此失敗
let ctrls = new Map() //_id -> AbortController, 供呼叫端中止


//genFunLog, 產生交給用戶端之診斷輸出函數: 本執行緒不寫console, 一律以訊息轉送, 由主執行緒之出口輸出; noDetail為true(主執行緒不需細節)者不取細節
function genFunLog(noDetail) {
    let funLog = function(...args) { //args為[label, safe]或[label, safe, detail], 細節已由用戶端遮罩
        try {
            self.postMessage({ _id: 'diag', args })
        }
        catch (err) { //細節不可structured clone(如含Symbol)者只以固定詞彙表示
            sendMessage({ _id: 'diag', args: [args[0], args[1], '(unprintable)'] })
        }
    }
    funLog.noDetail = noDetail
    return funLog
}


//init
function init(opt, noDetail) {

    //check
    if (wo !== null) {
        return
    }

    //o, 權杖不可直接交給w-conver-ws-client, 改由getToken取目前值(呼叫端以setToken更換)
    let o = Object.assign({}, opt)
    token = typeof o.token === 'string' ? o.token : ''
    delete o.token
    o.getToken = () => token
    o.funLog = genFunLog(noDetail)

    //wo, 注意webworker.mjs是直接提供程式碼, 故此處WConverwsClient因無import會被eslint提示錯誤
    try {
        wo = new WConverwsClient(o) //ie11會因為websocket於webworker內, 被視為需受安全性控管, 得將伺服器加入信賴區域, 或是移除限制
    }
    catch (err) {
        errInit = String(err.message)
        sendSystemMessage('error', errInit)
        return
    }
    wo.on('connOpen', function() {
        sendSystemMessage('connOpen')
    })
    wo.on('connClose', function(reason) {
        sendSystemMessage('connClose', reason)
    })
    wo.on('connReconnect', function() {
        sendSystemMessage('connReconnect')
    })
    wo.on('error', function(msg) {
        sendSystemMessage('error', msg)
    })
    wo.on('serverPush', function(data, ctx) {
        sendSystemMessage('serverPush', data, ctx)
    })

}


//sendMessage, 送不出(如回覆之資料不可structured clone, 或通道已關閉)時, 呼叫之回覆改送固定詞彙之失敗使呼叫端得以落定; 不外拋以免worker崩潰
function sendMessage(data) {
    try {
        self.postMessage(data)
    }
    catch (err) {
        if (data.kind === 'resolve' || data.kind === 'reject') {
            try {
                self.postMessage({ _id: data._id, kind: 'reject', value: 'invalid output: must be serializable' })
            }
            catch (err2) {
                //放棄
            }
        }
    }
}


//sendSystemMessage
function sendSystemMessage(func, ...args) {

    //msg
    let msg = {
        _id: 'system',
        func,
        args,
    }

    //sendMessage
    sendMessage(msg)

}


//request, execute與push: 進度逐次轉達, 成功與失敗皆回覆
function request(data) {
    let _id = data._id

    //check
    if (wo === null) {
        sendMessage({ _id, kind: 'reject', value: errInit })
        return
    }

    //ctrl
    let ctrl = null
    if (data.signal === true) {
        ctrl = new AbortController()
        ctrls.set(_id, ctrl)
    }
    let ropt = {
        signal: ctrl === null ? null : ctrl.signal,
        mode: data.mode, //只push使用
    }

    //cbProgress
    let cbProgress = function(prog) {
        sendMessage({ _id, kind: 'progress', value: prog })
    }

    //finish
    let finish = function(kind, value) {
        if (ctrl !== null) {
            ctrls.delete(_id)
            if (ctrl.signal.aborted) {
                return //呼叫端中止時已自行落定
            }
        }
        sendMessage({ _id, kind, value })
    }

    //p
    let p = data.type === 'execute'
        ? wo.execute(data.func, data.input, cbProgress, ropt)
        : wo.push(data.input, cbProgress, ropt)
    p.then(function(output) {
        finish('resolve', output)
    }, function(error) {
        finish('reject', error)
    })

}


//onmessage
self.onmessage = function (e) {

    //input
    let data = e.data

    //type
    let type = data.type

    if (type === 'init') {
        init(data.input, data.noDetail === true)
    }
    else if (type === 'execute' || type === 'push') {
        request(data)
    }
    else if (type === 'abort') {
        let ctrl = ctrls.get(data._id)
        if (ctrl !== undefined) {
            ctrls.delete(data._id)
            ctrl.abort() //由w-conver-ws-client通知伺服器取消
        }
    }
    else if (type === 'setToken') {
        token = data.token
    }
    else {
        sendSystemMessage('error', `type error: ${type}`)
    }

}


//ready, 頂層求值完成即回就緒訊息, 呼叫端收到前之錯誤事件一律視為載入失敗(語法錯誤或頂層拋錯時本列不會執行), 故須為本檔最末
sendMessage({ _id: 'ready' })
