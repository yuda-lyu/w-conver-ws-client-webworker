import assert from 'assert'
import b642str from 'wsemi/src/b642str.mjs'
import WConverwsClientWebworker from '../src/webcaller.mjs'


//本檔驗證src/webcaller.mjs(呼叫端): 以假的Worker記錄送出之訊息(經structuredClone, 函數同postMessage拋DataCloneError)並注入回覆
//真實Worker之往返見test/api-browser.test.mjs


class FakeWorker {

    constructor(url) {
        this.url = url
        this.posted = []
        this.terminated = 0
        FakeWorker.instances.push(this)
    }

    postMessage(m) {
        this.posted.push(structuredClone(m))
    }

    terminate() {
        this.terminated += 1
    }

    //reply, 模擬worker回訊
    reply(data) {
        this.onmessage({ data: structuredClone(data) })
    }

}


//tick, 讓已排定之setTimeout(0)回呼先執行
function tick() {
    return new Promise((resolve) => setTimeout(resolve, 0))
}


//state, 取得promise目前狀態(不落定者回pending)
async function state(pm) {
    let r = { s: 'pending' }
    pm.then((v) => {
        r = { s: 'resolved', v }
    }, (e) => {
        r = { s: 'rejected', v: e }
    })
    await tick()
    return r
}


describe('unit-webcaller: src/webcaller.mjs', function() {

    let keep = {}

    before(function() {
        keep = { window: globalThis.window, Worker: globalThis.Worker }
    })

    beforeEach(function() {
        FakeWorker.instances = []
        globalThis.window = { URL: { createObjectURL: () => 'blob:fake' } }
        globalThis.Worker = FakeWorker
    })

    after(function() {
        globalThis.window = keep.window
        globalThis.Worker = keep.Worker
    })

    //make
    function make(opt) {
        let wo = new WConverwsClientWebworker(opt)
        let wk = FakeWorker.instances[FakeWorker.instances.length - 1]
        let posted = () => wk.posted.slice(1) //第0則為init
        return { wo, wk, posted }
    }

    it('建構: 建立Worker並送出init; 函數值不轉送、其餘鍵原樣; 不改寫呼叫端之opt; 回傳之介面', function() {

        //對應: README〈API〉; init不以postMessage傳函數
        let opt = { url: 'ws://x:1', token: 'T', tokenType: 'Basic', onTrace: () => {}, funLog: () => {}, chunkBytes: 16384, reconnectionAttempts: Infinity, getToken: undefined }
        let keys = Object.keys(opt)
        let { wo, wk } = make(opt)

        assert.strict.equal(wk.posted.length, 1)
        assert.strict.equal(wk.posted[0].type, 'init')
        assert.strict.equal(typeof wk.posted[0]._id, 'string')
        assert.strict.deepEqual(wk.posted[0].input, { url: 'ws://x:1', token: 'T', tokenType: 'Basic', chunkBytes: 16384, reconnectionAttempts: Infinity, getToken: undefined })
        assert.strict.deepEqual(Object.keys(opt), keys)
        assert.strict.equal(typeof opt.onTrace, 'function')
        for (let k of ['execute', 'push', 'setToken', 'terminate', 'on']) {
            assert.strict.equal(typeof wo[k], 'function', k)
        }
        for (let k of ['broadcast', 'deliver']) {
            assert.strict.equal(wo[k], undefined, k)
        }

    })

    it('建構: 以內嵌之程式碼建立Worker', async function() {

        //對應: rulebook R5(Worker之程式碼須為內嵌之合併碼; src內為建置時置換之占位字串)
        let blobs = []
        let URL = {
            createObjectURL: (blob) => {
                blobs.push(blob)
                return 'blob:code'
            },
        }
        globalThis.window = { URL }
        let { wk } = make()
        assert.strict.equal(wk.url, 'blob:code')
        assert.strict.equal(blobs.length, 1)
        assert.strict.equal(await blobs[0].text(), b642str('{codeB64}'))

    })

    it('opt未給或null: init帶空設定', function() {
        for (let opt of [undefined, null]) {
            let { wk } = make(opt)
            assert.strict.deepEqual(wk.posted[0].input, {})
        }
    })

    it('opt非一般物件、給了getToken、token非字串: 同步throw且不建立Worker', function() {

        //對應: dspec〈輸入參數之檢測機制〉V4(安全鍵所在之opt非一般物件即拒)、V19(訊息格式); README〈token與setToken〉
        class Opt {}
        for (let opt of [[], 'ws://x', 1, true, new Opt(), new Map()]) {
            assert.throws(() => make(opt), { message: 'invalid opt: must be a readable object' })
        }
        assert.throws(() => make({ getToken: () => 'x' }), { message: 'invalid opt.getToken: must not be given, use opt.token and setToken()' })
        assert.throws(() => make({ getToken: 'x' }), { message: 'invalid opt.getToken: must not be given, use opt.token and setToken()' })
        for (let token of [1, true, {}, [], () => 'x']) { //函數亦拒絕, 不得靜默當成未給而以空權杖連線
            assert.throws(() => make({ token }), { message: 'invalid opt.token: must be a string' })
        }
        assert.strict.equal(FakeWorker.instances.length, 0)

        //可用之值
        for (let token of ['', 'a', null, undefined]) {
            make({ token })
        }
        assert.strict.equal(FakeWorker.instances.length, 4)

    })

    it('設定含不可structured clone之值: 同步throw固定訊息, 已建立之Worker即終止', function() {

        //對應: README〈失敗訊息〉
        for (let opt of [{ url: new URL('ws://x:1') }, { extra: { f: () => 'secret' } }]) {
            assert.throws(() => make(opt), { message: 'invalid opt: must be serializable' })
        }
        assert.strict.deepEqual(FakeWorker.instances.map((wk) => wk.terminated), [1, 1])

    })

    it('執行環境不提供crypto.getRandomValues: 建構時同步throw其原因(不得報成設定不可序列化)且不建立Worker', function() {

        //對應: README〈失敗訊息〉
        let desc = Object.getOwnPropertyDescriptor(globalThis, 'crypto')
        Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true, writable: true })
        try {
            assert.throws(() => make({ url: 'ws://x:1' }), { message: 'crypto.getRandomValues is not available' })
        }
        finally {
            Object.defineProperty(globalThis, 'crypto', desc)
        }
        assert.strict.equal(FakeWorker.instances.length, 0)

    })

    it('讀取即拋錯之鍵: token、getToken拒絕; 其餘視為未給', function() {

        //對應: dspec V11(每鍵讀一次, 讀取拋錯即無效; 安全鍵拒絕, 一般鍵取預設)
        let boom = () => {
            throw new Error('boom')
        }
        for (let k of ['token', 'getToken']) {
            let opt = {}
            Object.defineProperty(opt, k, { enumerable: true, get: boom })
            assert.throws(() => make(opt), { message: `invalid opt.${k}: must be a readable value` })
        }
        assert.strict.equal(FakeWorker.instances.length, 0)

        let reads = 0
        let opt = { url: 'ws://x:1' }
        Object.defineProperty(opt, 'timeout', { enumerable: true, get: boom })
        Object.defineProperty(opt, 'chunkBytes', {
            enumerable: true,
            get: () => {
                reads += 1
                return 16384
            },
        })
        let { wk } = make(opt)
        assert.strict.deepEqual(wk.posted[0].input, { url: 'ws://x:1', chunkBytes: 16384 })
        assert.strict.equal(reads, 1)

    })

    //caught, 取fn同步拋出之值, 未拋錯即失敗
    function caught(fn) {
        let r = null
        assert.throws(fn, (err) => {
            r = err
            return true
        })
        return r
    }

    //builds, 直接呼叫與new呼叫
    let builds = [
        ['直接呼叫', (opt) => WConverwsClientWebworker(opt)],
        ['new呼叫', (opt) => new WConverwsClientWebworker(opt)],
    ]

    it('無法建立Worker(各方式皆拋錯): 直接呼叫與new呼叫皆同步throw固定訊息; cause為Blob方式之原始例外, 不含權杖', function() {

        //對應: README〈失敗訊息〉「瀏覽器建不出Web Worker時, 建構同步拋錯」
        let errs = []
        globalThis.Worker = class {
            constructor(url) {
                errs.push(new Error(`native text for ${url.slice(0, 5)}`))
                throw errs[errs.length - 1]
            }
        }
        for (let [name, build] of builds) {
            errs.length = 0
            let err = caught(() => build({ token: 'SECRET-TOKEN' }))
            assert.strict.equal(err.message, 'can not create web worker', name)
            assert.strict.equal(errs.length, 2, name) //Blob與data URL二方式(BlobBuilder僅IE11有)
            assert.strict.equal(err.cause, errs[0], name)
            assert.strict.equal(`${err.stack}${err.cause.stack}`.includes('SECRET-TOKEN'), false, name)
        }

    })

    it('Worker不存在(undefined或未定義): 直接呼叫與new呼叫皆同步throw固定訊息', function() {

        //對應: README〈失敗訊息〉
        for (let remove of [() => (globalThis.Worker = undefined), () => delete globalThis.Worker]) {
            remove()
            for (let [name, build] of builds) {
                assert.strict.equal(caught(() => build()).message, 'can not create web worker', name)
            }
        }

    })

    it('設定錯誤先於Worker之建立: 無法建立Worker時仍拋設定之訊息', function() {

        //對應: README〈失敗訊息〉(建構之檢查先於任何副作用)
        globalThis.Worker = undefined
        assert.throws(() => new WConverwsClientWebworker({ token: 1 }), { message: 'invalid opt.token: must be a string' })

    })

    it('Worker載入失敗(error事件無message, 如內容安全政策阻擋): 終止Worker, 進行中與其後之呼叫以固定訊息失敗並發error事件', async function() {

        //對應: README〈失敗訊息〉「Worker建立後載入失敗者…」
        let msg = 'can not create web worker'
        let { wo, wk, posted } = make()
        let errs = []
        wo.on('error', (m) => errs.push(m))
        let ac = new AbortController()
        let a = state(wo.execute('f', 1))
        let b = state(wo.push('d', null, { signal: ac.signal }))
        wk.onerror({ type: 'error' })
        assert.strict.deepEqual(await a, { s: 'rejected', v: msg })
        assert.strict.deepEqual(await b, { s: 'rejected', v: msg })
        assert.strict.equal(wk.terminated, 1)
        assert.strict.deepEqual(errs, [msg])

        //其後之呼叫不送出, 監聽已移除
        let n = posted().length
        ac.abort()
        wo.setToken('T2')
        assert.strict.deepEqual(await state(wo.execute('f', 1)), { s: 'rejected', v: msg })
        assert.strict.deepEqual(await state(wo.push('d')), { s: 'rejected', v: msg })
        assert.strict.equal(posted().length, n)

        //重複之錯誤事件不重發
        wk.onerror({ type: 'error' })
        assert.strict.deepEqual(errs, [msg])

        //terminate之後同終止
        wo.terminate()
        assert.strict.equal(wk.terminated, 1)
        assert.strict.deepEqual(await state(wo.execute('f', 1)), { s: 'rejected', v: 'closed' })

    })

    it('Worker就緒前之錯誤事件(有message, 如語法錯誤或頂層拋錯): 同載入失敗, 終止Worker, 全部呼叫以固定訊息失敗並發error事件一次', async function() {

        //對應: README〈失敗訊息〉「Worker建立後載入失敗者…」; rulebook R10: 就緒前之任何錯誤事件皆為載入失敗
        let msg = 'can not create web worker'
        let { wo, wk, posted } = make()
        let errs = []
        wo.on('error', (m) => errs.push(m))
        let a = state(wo.execute('f', 1))
        let b = state(wo.push('d'))
        wk.onerror({ type: 'error', message: 'Uncaught SyntaxError: Unexpected token \')\'' })
        assert.strict.deepEqual(await a, { s: 'rejected', v: msg })
        assert.strict.deepEqual(await b, { s: 'rejected', v: msg })
        assert.strict.equal(wk.terminated, 1)
        assert.strict.deepEqual(errs, [msg])

        //其後之呼叫不送出; 重複之錯誤事件不重發
        let n = posted().length
        wk.onerror({ type: 'error', message: 'Uncaught Error: again' })
        assert.strict.deepEqual(await state(wo.execute('f', 1)), { s: 'rejected', v: msg })
        assert.strict.equal(posted().length, n)
        assert.strict.equal(wk.terminated, 1)
        assert.strict.deepEqual(errs, [msg])

    })

    it('Worker就緒後之無message事件(載入成功之瀏覽器不發此類事件): 維持原處置', async function() {

        //對應: rulebook R10(就緒後只有帶message者不處置)
        let msg = 'can not create web worker'
        let { wo, wk } = make()
        let errs = []
        wo.on('error', (m) => errs.push(m))
        wk.reply({ _id: 'ready' })
        wk.onerror({ type: 'error' })
        assert.strict.equal(wk.terminated, 1)
        assert.strict.deepEqual(errs, [msg])
        assert.strict.deepEqual(await state(wo.execute('f', 1)), { s: 'rejected', v: msg })

    })

    it('Worker就緒後(執行中)之錯誤(ErrorEvent, 有message)與終止後之錯誤事件: 不處置; 就緒訊息不發事件', async function() {

        //對應: README〈失敗訊息〉(只有載入失敗者由本套件處置); rulebook R10
        let { wo, wk, posted } = make()
        let errs = []
        wo.on('error', (m) => errs.push(m))
        wo.on('ready', () => errs.push('ready event'))
        let p = state(wo.execute('f', 1))
        wk.reply({ _id: 'ready' })
        wk.onerror({ type: 'error', message: 'Uncaught Error: x' })
        wk.onerror({ type: 'error', message: '' })
        assert.strict.equal(wk.terminated, 0)
        wk.reply({ _id: posted()[0]._id, kind: 'resolve', value: 1 })
        assert.strict.deepEqual(await p, { s: 'resolved', v: 1 })

        wo.terminate()
        wk.onerror({ type: 'error' })
        assert.strict.deepEqual(errs, [])
        assert.strict.deepEqual(await state(wo.execute('f', 1)), { s: 'rejected', v: 'closed' })

    })

    it('execute: 送出func、input; 進度逐次回呼(含0); 成功以值resolve(含0、空字串、false、null、undefined)', async function() {

        //對應: README〈execute〉
        let { wo, wk, posted } = make()
        let progs = []
        let pm = wo.execute('add', { p1: 1 }, (p) => progs.push(p))
        let msg = posted()[0]
        assert.strict.deepEqual(Object.keys(msg).sort(), ['_id', 'func', 'input', 'signal', 'type'])
        assert.strict.equal(msg.type, 'execute')
        assert.strict.equal(msg.func, 'add')
        assert.strict.deepEqual(msg.input, { p1: 1 })
        assert.strict.equal(msg.signal, false)

        wk.reply({ _id: msg._id, kind: 'progress', value: { prog: 0, p: 0, m: 'upload' } })
        assert.strict.deepEqual(await state(pm), { s: 'pending' })
        wk.reply({ _id: msg._id, kind: 'progress', value: { prog: 100, p: 9, m: 'upload' } })
        assert.strict.deepEqual(progs, [{ prog: 0, p: 0, m: 'upload' }, { prog: 100, p: 9, m: 'upload' }])
        assert.strict.deepEqual(await state(pm), { s: 'pending' }) //進度100不等於完成
        wk.reply({ _id: msg._id, kind: 'resolve', value: 3 })
        assert.strict.deepEqual(await state(pm), { s: 'resolved', v: 3 })

        for (let v of [0, '', false, null, undefined, { a: [1] }]) {
            let p = wo.execute('f', 1)
            let m = posted()[posted().length - 1]
            wk.reply({ _id: m._id, kind: 'resolve', value: v })
            assert.strict.deepEqual(await state(p), { s: 'resolved', v })
        }

        //落定後同_id之遲到訊息丟棄, 未知_id亦然
        assert.doesNotThrow(() => {
            wk.reply({ _id: msg._id, kind: 'progress', value: { prog: 1 } })
            wk.reply({ _id: 'no-such-id', kind: 'resolve', value: 1 })
        })
        assert.strict.equal(progs.length, 2)

    })

    it('execute: 失敗以worker回傳之值reject', async function() {

        //對應: README〈execute〉「失敗以固定詞彙或伺服器pm.reject之值reject」
        let { wo, wk, posted } = make()
        for (let v of ['timeout', { code: 1 }, 0, '']) {
            let p = wo.execute('f', 1)
            let m = posted()[posted().length - 1]
            wk.reply({ _id: m._id, kind: 'reject', value: v })
            assert.strict.deepEqual(await state(p), { s: 'rejected', v })
        }

    })

    it('execute之進度回呼未給或非函數: 進度略過, 照常落定', async function() {
        let { wo, wk, posted } = make()
        for (let cb of [undefined, null, 'x', {}]) {
            let p = wo.execute('f', 1, cb)
            let m = posted()[posted().length - 1]
            assert.doesNotThrow(() => wk.reply({ _id: m._id, kind: 'progress', value: { prog: 5 } }))
            wk.reply({ _id: m._id, kind: 'resolve', value: 1 })
            assert.strict.deepEqual(await state(p), { s: 'resolved', v: 1 })
        }
    })

    it('execute之func非非空字串: reject固定詞彙, 不送出', async function() {

        //對應: README〈execute〉(同w-conver-ws用戶端之錯誤詞彙)
        let { wo, posted } = make()
        for (let func of [undefined, null, '', 1, {}, () => {}]) {
            assert.strict.deepEqual(await state(wo.execute(func, 1)), { s: 'rejected', v: 'invalid func: must be a non-empty string' })
        }
        assert.strict.equal(posted().length, 0)

    })

    it('input不可structured clone: reject固定詞彙, 不影響其後之呼叫', async function() {

        //對應: README〈與w-conver-ws用戶端之差異〉「資料經structured clone往返」
        let { wo, wk, posted } = make()
        let p = wo.execute('f', { fn: () => {} })
        assert.strict.deepEqual(await state(p), { s: 'rejected', v: 'invalid input: must be serializable' })
        assert.strict.equal(posted().length, 0)
        let q = wo.push(Symbol('s'))
        assert.strict.deepEqual(await state(q), { s: 'rejected', v: 'invalid input: must be serializable' })
        let r = wo.execute('f', 1)
        wk.reply({ _id: posted()[0]._id, kind: 'resolve', value: 1 })
        assert.strict.deepEqual(await state(r), { s: 'resolved', v: 1 })
        //終止時未建立等待者, 不重複落定
        wo.terminate()

    })

    it('push: 送出input與mode(預設deliver, 只認broadcast), 以回覆落定', async function() {

        //對應: README〈push〉
        let { wo, wk, posted } = make()
        let ropts = [undefined, null, {}, { mode: 'deliver' }, { mode: 'broadcast' }, { mode: 'x' }, { mode: 1 }]
        let expected = ['deliver', 'deliver', 'deliver', 'deliver', 'broadcast', 'deliver', 'deliver']
        ropts.forEach((ropt) => wo.push('d', undefined, ropt))
        assert.strict.deepEqual(posted().map((m) => m.mode), expected)
        assert.strict.deepEqual(Object.keys(posted()[0]).sort(), ['_id', 'input', 'mode', 'signal', 'type'])
        assert.strict.equal(posted()[0].type, 'push')
        assert.strict.equal(posted()[0].input, 'd')

        //mode讀取拋錯視為deliver
        let bad = {}
        Object.defineProperty(bad, 'mode', {
            get() {
                throw new Error('boom')
            },
        })
        wo.push('d', undefined, bad)
        assert.strict.equal(posted()[posted().length - 1].mode, 'deliver')

        let progs = []
        let p = wo.push('d', (x) => progs.push(x))
        let m = posted()[posted().length - 1]
        wk.reply({ _id: m._id, kind: 'progress', value: { prog: 100 } })
        assert.strict.deepEqual(progs, [{ prog: 100 }])
        assert.strict.deepEqual(await state(p), { s: 'pending' }) //以resolve落定, 不以進度100
        wk.reply({ _id: m._id, kind: 'resolve', value: undefined })
        assert.strict.deepEqual(await state(p), { s: 'resolved', v: undefined })

    })

    it('opt.signal非AbortSignal(含讀取拋錯): reject固定詞彙並發error事件, 不送出', async function() {

        //對應: README〈取消〉(同w-conver-ws用戶端: reject並發error)
        let { wo, posted } = make()
        let errs = []
        wo.on('error', (m) => errs.push(m))
        let bad = {}
        Object.defineProperty(bad, 'signal', {
            get() {
                throw new Error('boom')
            },
        })
        for (let ropt of [{ signal: {} }, { signal: 0 }, { signal: false }, bad]) {
            let p = wo.execute('f', 1, null, ropt)
            assert.strict.deepEqual(await state(p), { s: 'rejected', v: 'invalid opt.signal: must be an AbortSignal' })
        }
        let q = wo.push(1, null, { signal: {} })
        assert.strict.deepEqual(await state(q), { s: 'rejected', v: 'invalid opt.signal: must be an AbortSignal' })
        assert.strict.equal(errs.length, 5)
        assert.strict.equal(errs.every((m) => m === 'invalid opt.signal: must be an AbortSignal'), true)
        assert.strict.equal(posted().length, 0)

    })

    it('opt.signal未給、null、undefined: 不帶signal照常送出', function() {
        let { wo, posted } = make()
        for (let ropt of [undefined, null, {}, { signal: null }, { signal: undefined }]) {
            wo.execute('f', 1, null, ropt)
        }
        assert.strict.deepEqual(posted().map((m) => m.signal), [false, false, false, false, false])
    })

    it('呼叫前已中止: 以signal.reason reject, 不送出', async function() {

        //對應: README〈取消〉
        let { wo, posted } = make()
        let ac = new AbortController()
        ac.abort('why')
        assert.strict.deepEqual(await state(wo.execute('f', 1, null, { signal: ac.signal })), { s: 'rejected', v: 'why' })
        assert.strict.deepEqual(await state(wo.push(1, null, { signal: ac.signal })), { s: 'rejected', v: 'why' })
        assert.strict.equal(posted().length, 0)

    })

    it('進行中中止: 立即以signal.reason reject並送取消訊息; 遲到回覆丟棄', async function() {

        //對應: README〈取消〉「中止時呼叫端立即以signal.reason失敗, 並轉知Worker取消該呼叫」
        let { wo, wk, posted } = make()
        let ac = new AbortController()
        let p = wo.execute('f', 1, null, { signal: ac.signal })
        let m = posted()[0]
        assert.strict.equal(m.signal, true)
        assert.strict.deepEqual(await state(p), { s: 'pending' })
        ac.abort('stop')
        assert.strict.deepEqual(await state(p), { s: 'rejected', v: 'stop' })
        assert.strict.deepEqual(posted()[1], { _id: m._id, type: 'abort' })
        assert.doesNotThrow(() => wk.reply({ _id: m._id, kind: 'resolve', value: 1 }))

    })

    it('呼叫落定後移除signal之監聽: 之後中止不再送取消訊息', async function() {
        let { wo, wk, posted } = make()
        let ac = new AbortController()
        let p = wo.execute('f', 1, null, { signal: ac.signal })
        let q = wo.push(1, null, { signal: ac.signal })
        let sp = state(p) //先掛監聽再回覆
        let sq = state(q)
        wk.reply({ _id: posted()[0]._id, kind: 'resolve', value: 1 })
        wk.reply({ _id: posted()[1]._id, kind: 'reject', value: 'permission denied' })
        assert.strict.deepEqual(await sp, { s: 'resolved', v: 1 })
        assert.strict.deepEqual(await sq, { s: 'rejected', v: 'permission denied' })
        ac.abort()
        assert.strict.equal(posted().length, 2)
    })

    it('setToken: 送出新權杖; 非字串同步throw且不送出; 終止後忽略', function() {

        //對應: README〈token與setToken〉
        let { wo, posted } = make()
        wo.setToken('T2')
        wo.setToken('')
        assert.strict.deepEqual(posted(), [{ type: 'setToken', token: 'T2' }, { type: 'setToken', token: '' }])
        for (let v of [undefined, null, 1, {}, () => {}]) {
            assert.throws(() => wo.setToken(v), { message: 'invalid token: must be a string' })
        }
        assert.strict.equal(posted().length, 2)
        wo.terminate()
        assert.doesNotThrow(() => wo.setToken('T3'))
        assert.strict.equal(posted().length, 2)

    })

    it('terminate: 終止Worker一次; 全部未落定之呼叫reject closed; 其後之呼叫亦reject closed; 之後中止signal不送訊息', async function() {

        //對應: README〈terminate〉
        let { wo, wk, posted } = make()
        let ac = new AbortController()
        let a = wo.execute('f', 1)
        let b = wo.push('d')
        let c = wo.execute('f', 1, null, { signal: ac.signal })
        let states = [a, b, c].map(state) //先掛監聽再終止
        wo.terminate()
        assert.strict.equal(wk.terminated, 1)
        for (let s of states) {
            assert.strict.deepEqual(await s, { s: 'rejected', v: 'closed' })
        }
        let n = posted().length
        ac.abort()
        assert.strict.deepEqual(await state(wo.execute('f', 1)), { s: 'rejected', v: 'closed' })
        assert.strict.deepEqual(await state(wo.push('d')), { s: 'rejected', v: 'closed' })
        assert.strict.equal(posted().length, n)
        assert.doesNotThrow(() => wo.terminate())
        assert.strict.equal(wk.terminated, 1)

    })

    it('系統訊息轉為事件: 參數依序傳給監聽者; serverPush之ctx為唯讀', function() {

        //對應: README〈事件〉serverPush(data, ctx)
        let { wo, wk } = make()
        let log = []
        for (let name of ['connOpen', 'connClose', 'connReconnect', 'error', 'serverPush']) {
            wo.on(name, (...args) => log.push([name, ...args]))
        }
        wk.reply({ _id: 'system', func: 'connOpen', args: [] })
        wk.reply({ _id: 'system', func: 'connClose', args: ['disconnected'] })
        wk.reply({ _id: 'system', func: 'connReconnect', args: [] })
        wk.reply({ _id: 'system', func: 'error', args: ['type error: zzz'] })
        wk.reply({ _id: 'system', func: 'serverPush', args: [{ a: 1 }, { mode: 'deliver' }] })
        assert.strict.deepEqual(log, [
            ['connOpen'],
            ['connClose', 'disconnected'],
            ['connReconnect'],
            ['error', 'type error: zzz'],
            ['serverPush', { a: 1 }, { mode: 'deliver' }],
        ])
        assert.strict.equal(Object.isFrozen(log[4][2]), true)

    })

})
