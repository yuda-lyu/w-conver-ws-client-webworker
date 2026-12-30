import fs from 'fs'
import path from 'path'
import vm from 'vm'
import assert from 'assert'
import { MessageChannel, receiveMessageOnPort } from 'worker_threads'
import { EventEmitter } from 'events'
import genPm from 'wsemi/src/genPm.mjs'


//本檔驗證src/webworker.mjs(worker端): 以假的WConverwsClient驅動, 並以MessageChannel模擬postMessage(不可複製者同瀏覽器與worker_threads拋DataCloneError)
//真實w-conver-ws用戶端與伺服器之往返見test/unit-mergeWorker.test.mjs與test/api-browser.test.mjs


//載入src/webworker.mjs(直接提供之classic script, 未壓縮)於vm沙箱
function loadWorkerSrc(o = {}) {

    //posted: 成功送出(已structured clone)之訊息
    let posted = []

    //channel
    let { port1, port2 } = new MessageChannel()

    //ee: 假的WConverwsClient實例
    let ee = new EventEmitter()
    ee.opts = [] //每次建構收到之opt
    ee.calls = [] //execute與push之呼叫
    ee.execute = function(func, input, cbProgress, ropt) {
        let pm = genPm()
        ee.calls.push({ type: 'execute', func, input, cbProgress, ropt, pm })
        return pm
    }
    ee.push = function(data, cbProgress, ropt) {
        let pm = genPm()
        ee.calls.push({ type: 'push', data, cbProgress, ropt, pm })
        return pm
    }

    //真實Worker具有之全域(vm之沙箱預設不帶)
    let sandbox = {
        AbortController,
        setTimeout,
        clearTimeout,
        setInterval,
        clearInterval,
        WConverwsClient: function(opt) {
            ee.opts.push(opt)
            if (o.failMessage) {
                throw new Error(o.failMessage)
            }
            return ee
        },
    }
    sandbox.self = sandbox
    let onmessageAtPost = [] //各則送出時self.onmessage之型別
    sandbox.postMessage = (m) => {
        port1.postMessage(m) //不可複製者於此拋DataCloneError
        onmessageAtPost.push(typeof sandbox.onmessage)
        posted.push(receiveMessageOnPort(port2).message)
    }
    vm.createContext(sandbox)
    vm.runInContext(fs.readFileSync(path.resolve('src/webworker.mjs'), 'utf8'), sandbox, { filename: 'src/webworker.mjs' })

    //boot, 頂層求值期間送出者(就緒訊息)另存, posted只含載入後之訊息
    let boot = posted.splice(0)
    let bootOnmessage = onmessageAtPost.splice(0)

    //send, 模擬呼叫端訊息
    let send = (data) => sandbox.onmessage({ data })

    //close channel
    let close = () => {
        port1.close()
        port2.close()
    }

    return { sandbox, ee, posted, send, close, boot, bootOnmessage }
}


//init並建立wo
function loadInited(input = {}, o = {}) {
    let w = loadWorkerSrc(o)
    w.send({ _id: 'i1', type: 'init', input })
    return w
}


describe('unit-webworker: src/webworker.mjs', function() {

    let opened = []
    function track(w) {
        opened.push(w)
        return w
    }

    afterEach(function() {
        opened.forEach((w) => w.close())
        opened = []
    })

    it('頂層求值完成即回就緒訊息一次: 此時onmessage已設; 其後之訊息不再回就緒', function() {

        //對應: rulebook R6、R10(呼叫端以收到就緒訊息與否區分載入階段與執行中)
        let w = track(loadWorkerSrc())
        assert.strict.deepEqual(w.boot, [{ _id: 'ready' }])
        assert.strict.deepEqual(w.bootOnmessage, ['function'])
        w.send({ _id: 'i1', type: 'init', input: {} })
        w.send({ _id: 'i2', type: 'init', input: {} })
        assert.strict.deepEqual(w.posted, [])

    })

    it('init: 權杖不直接交給WConverwsClient而改給getToken; 其餘設定原樣轉交; 不改寫傳入之物件', function() {

        //對應: README〈token與setToken〉「init不傳函數, worker以getToken取目前權杖」; w-conver-ws用戶端給了opt.token即拋錯
        let input = { url: 'ws://x:1', token: 'T1', chunkBytes: 16384 }
        let w = track(loadInited(input))

        assert.strict.equal(w.ee.opts.length, 1)
        let o = w.ee.opts[0]
        assert.strict.equal(Object.prototype.hasOwnProperty.call(o, 'token'), false)
        assert.strict.equal(typeof o.getToken, 'function')
        assert.strict.equal(o.getToken(), 'T1')
        assert.strict.equal(o.url, 'ws://x:1')
        assert.strict.equal(o.chunkBytes, 16384)
        assert.strict.deepEqual(input, { url: 'ws://x:1', token: 'T1', chunkBytes: 16384 })

        //init訊息本身不回覆
        assert.strict.deepEqual(w.posted, [])

        //重複init不重建
        w.send({ _id: 'i2', type: 'init', input })
        assert.strict.equal(w.ee.opts.length, 1)

    })

    it('setToken訊息: 其後getToken回新權杖; 未給token或null時getToken回空字串', function() {

        //對應: README〈token與setToken〉「setToken更換權杖, 其後之呼叫與重連使用新權杖」
        for (let token of [undefined, null]) {
            let w = track(loadInited({ token }))
            assert.strict.equal(w.ee.opts[0].getToken(), '')
            w.send({ type: 'setToken', token: 'T2' })
            assert.strict.equal(w.ee.opts[0].getToken(), 'T2')
            w.send({ type: 'setToken', token: '' })
            assert.strict.equal(w.ee.opts[0].getToken(), '')
        }

        //input未給
        let w = track(loadInited(undefined))
        assert.strict.equal(w.ee.opts[0].getToken(), '')

    })

    it('事件connOpen、connClose、connReconnect、error、serverPush轉送呼叫端, 參數原樣; 舊事件名不再轉送', function() {

        //對應: README〈事件〉
        let w = track(loadInited())
        w.ee.emit('connOpen')
        w.ee.emit('connClose', 'disconnected by server')
        w.ee.emit('connReconnect')
        w.ee.emit('error', 'disconnected')
        w.ee.emit('serverPush', { a: 1 }, Object.freeze({ mode: 'broadcast' }))
        assert.strict.deepEqual(w.posted, [
            { _id: 'system', func: 'connOpen', args: [] },
            { _id: 'system', func: 'connClose', args: ['disconnected by server'] },
            { _id: 'system', func: 'connReconnect', args: [] },
            { _id: 'system', func: 'error', args: ['disconnected'] },
            { _id: 'system', func: 'serverPush', args: [{ a: 1 }, { mode: 'broadcast' }] },
        ])
        assert.strict.deepEqual(
            ['open', 'openOnce', 'close', 'reconn', 'broadcast', 'deliver'].map((n) => w.ee.listenerCount(n)),
            [0, 0, 0, 0, 0, 0]
        )

    })

    it('建立WConverwsClient拋錯: 以error事件回報訊息, 其後之execute、push以同一訊息失敗(不懸置)', function() {

        //對應: README〈與w-conver-ws用戶端之差異〉第4點
        let msg = 'invalid opt.strSplitLength: removed, use opt.chunkBytes'
        let w = track(loadInited({ strSplitLength: 1 }, { failMessage: msg }))
        w.send({ _id: 'e1', type: 'execute', func: 'add', input: {}, signal: false })
        w.send({ _id: 'p1', type: 'push', input: 'hi', mode: 'deliver', signal: false })
        assert.strict.deepEqual(w.posted, [
            { _id: 'system', func: 'error', args: [msg] },
            { _id: 'e1', kind: 'reject', value: msg },
            { _id: 'p1', kind: 'reject', value: msg },
        ])

    })

    it('execute: func、input原樣交給用戶端; 進度逐次轉送(含0); 成功回resolve、失敗回reject', async function() {

        //對應: README〈execute〉「進度為{ prog, p, m }」「失敗以固定詞彙或伺服器pm.reject之值reject」
        let w = track(loadInited())

        w.send({ _id: 'e1', type: 'execute', func: 'add', input: { p1: 1 }, signal: false })
        let c = w.ee.calls[0]
        assert.strict.equal(c.type, 'execute')
        assert.strict.equal(c.func, 'add')
        assert.strict.deepEqual(c.input, { p1: 1 })
        assert.strict.equal(c.ropt.signal, null)
        c.cbProgress({ prog: 0, p: 0, m: 'upload' })
        c.cbProgress({ prog: 100, p: 10, m: 'upload' })
        c.pm.resolve(0)
        await c.pm

        w.send({ _id: 'e2', type: 'execute', func: 'add', input: null, signal: false })
        w.ee.calls[1].pm.reject({ code: 7 })
        await w.ee.calls[1].pm.catch(() => {})

        assert.strict.deepEqual(w.posted, [
            { _id: 'e1', kind: 'progress', value: { prog: 0, p: 0, m: 'upload' } },
            { _id: 'e1', kind: 'progress', value: { prog: 100, p: 10, m: 'upload' } },
            { _id: 'e1', kind: 'resolve', value: 0 },
            { _id: 'e2', kind: 'reject', value: { code: 7 } },
        ])

    })

    it('push: data與mode交給用戶端, 依其Promise落定(不以進度100當完成)', async function() {

        //對應: README〈push〉「全部片段經伺服器確認即resolve」
        let w = track(loadInited())

        w.send({ _id: 'p1', type: 'push', input: 'hi', mode: 'broadcast', signal: false })
        let c = w.ee.calls[0]
        assert.strict.equal(c.type, 'push')
        assert.strict.equal(c.data, 'hi')
        assert.strict.equal(c.ropt.mode, 'broadcast')
        c.cbProgress({ prog: 100, p: 5, m: 'upload' })
        assert.strict.deepEqual(w.posted, [{ _id: 'p1', kind: 'progress', value: { prog: 100, p: 5, m: 'upload' } }])
        c.pm.resolve(undefined)
        await c.pm
        assert.strict.deepEqual(w.posted[1], { _id: 'p1', kind: 'resolve', value: undefined })

        //失敗
        w.send({ _id: 'p2', type: 'push', input: 'x', mode: 'deliver', signal: false })
        w.ee.calls[1].pm.reject('permission denied')
        await w.ee.calls[1].pm.catch(() => {})
        assert.strict.deepEqual(w.posted[2], { _id: 'p2', kind: 'reject', value: 'permission denied' })

    })

    it('abort訊息: 中止該呼叫之signal, 其後該呼叫不再回覆; 未知或已落定之_id忽略', async function() {

        //對應: README〈取消〉「signal改以取消訊息轉達」
        let w = track(loadInited())

        w.send({ _id: 'e1', type: 'execute', func: 'hold', input: {}, signal: true })
        w.send({ _id: 'e2', type: 'execute', func: 'hold', input: {}, signal: true })
        let [c1, c2] = w.ee.calls
        assert.strict.equal(c1.ropt.signal.aborted, false)

        w.send({ _id: 'e1', type: 'abort' })
        assert.strict.equal(c1.ropt.signal.aborted, true)
        assert.strict.equal(c2.ropt.signal.aborted, false)
        //被中止之呼叫當下即不再保留控制器, 不依賴用戶端之Promise是否落定
        assert.strict.equal(vm.runInContext('Array.from(ctrls.keys()).join()', w.sandbox), 'e2')
        c1.pm.reject('aborted')
        await c1.pm.catch(() => {})
        assert.strict.deepEqual(w.posted, [])

        //已落定者: abort不再作用
        c2.pm.resolve(1)
        await c2.pm
        w.send({ _id: 'e2', type: 'abort' })
        assert.strict.equal(c2.ropt.signal.aborted, false)
        assert.strict.deepEqual(w.posted, [{ _id: 'e2', kind: 'resolve', value: 1 }])

        //未知_id
        assert.doesNotThrow(() => w.send({ _id: 'zz', type: 'abort' }))
        assert.strict.equal(w.posted.length, 1)

    })

    it('回覆之資料不可structured clone: 改回固定詞彙之失敗(呼叫端不懸置); 進度與事件送不出時放棄; 皆不外拋', async function() {

        //對應: README〈與w-conver-ws用戶端之差異〉「資料經structured clone往返」; 不使worker崩潰
        let w = track(loadInited())

        w.send({ _id: 'e1', type: 'execute', func: 'f', input: {}, signal: false })
        let c = w.ee.calls[0]
        assert.doesNotThrow(() => c.cbProgress(() => {}))
        c.pm.resolve({ f: () => {} })
        await c.pm
        assert.strict.deepEqual(w.posted, [{ _id: 'e1', kind: 'reject', value: 'invalid output: must be serializable' }])

        assert.doesNotThrow(() => w.ee.emit('serverPush', () => {}, {}))
        assert.strict.equal(w.posted.length, 1)

        //失敗值不可複製同理
        w.send({ _id: 'e2', type: 'execute', func: 'f', input: {}, signal: false })
        w.ee.calls[1].pm.reject(Symbol('s'))
        await w.ee.calls[1].pm.catch(() => {})
        assert.strict.deepEqual(w.posted[1], { _id: 'e2', kind: 'reject', value: 'invalid output: must be serializable' })

        //通道已關閉(postMessage一律拋錯)
        w.sandbox.postMessage = () => {
            throw new Error('port closed')
        }
        assert.doesNotThrow(() => {
            w.ee.emit('connOpen')
            w.send({ _id: 'x', type: 'zzz' })
        })
        w.send({ _id: 'e3', type: 'execute', func: 'f', input: {}, signal: false })
        w.ee.calls[2].pm.resolve(1)
        await w.ee.calls[2].pm
        assert.strict.equal(w.posted.length, 2)

    })

    it('診斷: 用戶端之funLog一律轉送主執行緒(本執行緒無console可用), 引數個數與內容原樣; 細節不可複製者改為(unprintable); 送不出時不外拋', function() {

        //對應: README〈設定〉funLog「含Web Worker內之診斷」; rulebook R15
        let w = track(loadInited({ url: 'ws://x:1', logDetail: true }))
        let funLog = w.ee.opts[0].funLog
        let ctx = Object.freeze({ fn: 'f1', reason: 'r1', key: 'k1' })
        funLog('two args', ctx)
        funLog('three args', undefined, new TypeError('d1'))
        funLog('symbol detail', { code: 'c1' }, { a: Symbol('s') })
        assert.strict.deepEqual(w.posted.map((m) => m._id), ['diag', 'diag', 'diag'])
        assert.strict.deepEqual(w.posted[0], { _id: 'diag', args: ['two args', { fn: 'f1', reason: 'r1', key: 'k1' }] })
        assert.strict.deepEqual(w.posted[1].args.slice(0, 2), ['three args', undefined])
        assert.strict.equal(w.posted[1].args[2] instanceof TypeError, true)
        assert.strict.equal(w.posted[1].args[2].message, 'd1')
        assert.strict.deepEqual(w.posted[2], { _id: 'diag', args: ['symbol detail', { code: 'c1' }, '(unprintable)'] })

        w.sandbox.postMessage = () => {
            throw new Error('port closed')
        }
        assert.doesNotThrow(() => funLog('after close', undefined, 1))
        assert.strict.equal(w.posted.length, 3)

    })

    it('診斷: 主執行緒不需細節(init帶noDetail)時, 以noDetail告知用戶端不取細節; 其餘值皆為要取', function() {

        //對應: rulebook R15
        for (let [msg, want] of [[{ noDetail: true }, true], [{ noDetail: false }, false], [{}, false], [{ noDetail: 1 }, false]]) {
            let w = track(loadWorkerSrc())
            w.send({ _id: 'i1', type: 'init', input: {}, ...msg })
            assert.strict.equal(w.ee.opts[0].funLog.noDetail, want, JSON.stringify(msg))
        }

    })

    it('未知type: 回error事件「type error: <type>」', function() {

        //對應: README〈事件〉error訊息
        let w = track(loadInited())
        w.send({ _id: 'x1', type: 'zzz' })
        assert.strict.deepEqual(w.posted, [{ _id: 'system', func: 'error', args: ['type error: zzz'] }])

    })

})
