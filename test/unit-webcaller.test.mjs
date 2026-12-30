import assert from 'assert'
import b642str from 'wsemi/src/b642str.mjs'
import WConverwsClient from 'w-conver-ws/src/WConverwsClient.mjs'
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


//msgUrl, url給了而無效之訊息(同w-conver-ws用戶端)
let msgUrl = 'invalid opt.url: must be a ws: or wss: URL string without a fragment'


//caughtMessage, 取fn同步拋出之訊息, 未拋錯回null
function caughtMessage(fn) {
    try {
        fn()
        return null
    }
    catch (err) {
        return err.message
    }
}


describe('unit-webcaller: src/webcaller.mjs', function() {

    let keep = {}
    let urls = null //本案所建立與撤銷之Blob網址

    before(function() {
        keep = { window: globalThis.window, Worker: globalThis.Worker }
    })

    beforeEach(function() {
        FakeWorker.instances = []
        urls = { created: [], revoked: [] }
        globalThis.window = {
            URL: {
                createObjectURL: () => {
                    urls.created.push(`blob:fake${urls.created.length}`)
                    return urls.created[urls.created.length - 1]
                },
                revokeObjectURL: (url) => {
                    urls.revoked.push(url)
                },
            },
        }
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
            revokeObjectURL: () => {},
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
        for (let opt of [{ chunkBytes: Symbol('s') }, { extra: { f: () => 'secret' } }]) {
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

    it('讀取即拋錯之鍵: token、getToken、url拒絕; 其餘視為給了而無效(交由用戶端取預設); 每鍵只讀一次', function() {

        //對應: dspec V11(每鍵讀一次, 讀取拋錯即無效; 安全鍵與連線目標拒絕, 一般鍵取預設); README〈設定〉
        let boom = () => {
            throw new Error('boom')
        }
        for (let k of ['token', 'getToken']) {
            let opt = {}
            Object.defineProperty(opt, k, { enumerable: true, get: boom })
            assert.throws(() => make(opt), { message: `invalid opt.${k}: must be a readable value` })
        }
        assert.throws(() => make(Object.defineProperty({}, 'url', { enumerable: true, get: boom })), { message: msgUrl })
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
        assert.strict.deepEqual(wk.posted[0].input, { url: 'ws://x:1', timeout: {}, chunkBytes: 16384 })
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

    describe('Blob網址之撤銷', function() {

        it('建立Worker後即撤銷: 連續建立與終止200次, 建立與撤銷之網址逐一相同', function() {

            //對應: rulebook R12
            for (let i = 0; i < 200; i++) {
                let { wo } = make()
                assert.strict.equal(urls.revoked.length, i + 1) //不待terminate
                wo.terminate()
            }
            assert.strict.equal(urls.created.length, 200)
            assert.strict.deepEqual(urls.revoked, urls.created)

        })

        it('建構Worker拋錯: 已建立之網址亦撤銷', function() {
            globalThis.Worker = class {
                constructor() {
                    throw new Error('native text')
                }
            }
            assert.throws(() => make(), { message: 'can not create web worker' })
            assert.strict.equal(urls.created.length, 1)
            assert.strict.deepEqual(urls.revoked, urls.created)
        })

        it('以BlobBuilder建立者(舊瀏覽器): 成功與建構拋錯皆撤銷', function() {
            let built = {} //getBlob所回之物件
            let given = []
            let create = globalThis.window.URL.createObjectURL
            globalThis.window.URL.createObjectURL = (b) => {
                given.push(b)
                return create(b)
            }
            globalThis.window.BlobBuilder = class {
                append() {}

                getBlob() {
                    return built
                }
            }
            make()
            assert.strict.equal(given.length, 1)
            assert.ok(given[0] === built, '網址須由BlobBuilder所建之Blob產生')
            assert.strict.deepEqual(urls.revoked, ['blob:fake0'])

            globalThis.Worker = class {
                constructor() {
                    throw new Error('native text')
                }
            }
            assert.throws(() => make(), { message: 'can not create web worker' })
            assert.strict.deepEqual(urls.created, ['blob:fake0', 'blob:fake1', 'blob:fake2']) //BlobBuilder與Blob各一
            assert.strict.deepEqual(urls.revoked, urls.created)
        })

        it('撤銷本身拋錯: 不影響已建立之Worker, 不另建一個', function() {
            globalThis.window.URL.revokeObjectURL = () => {
                throw new Error('native text')
            }
            let { wo } = make()
            assert.strict.equal(typeof wo.execute, 'function')
            assert.strict.equal(FakeWorker.instances.length, 1)
        })

    })

    describe('設定之讀取與檢查', function() {

        //workerInput, 內嵌用戶端實際收到之設定: 送出之init經src/webworker.mjs去除token、改給getToken
        function workerInput(posted) {
            let o = { ...posted.input }
            delete o.token
            o.getToken = () => ''
            return o
        }

        //parsed, WConverwsClient.parseOpt之結果(函數以其有無表示); 拋錯者為訊息
        function parsed(opt) {
            try {
                let r = WConverwsClient.parseOpt(opt)
                return { r: { ...r, getToken: 'fun', onTrace: r.onTrace === null, funLog: r.funLog === null } }
            }
            catch (err) {
                return { message: err.message }
            }
        }

        let boom = () => {
            throw new Error('boom')
        }

        it('url: 有效與無效之輸入逐一與WConverwsClient.parseOpt相同; 無效者同步拋錯且不建立Worker', function() {

            //對應: README〈設定〉「url給了而無效即同步拋錯, 規則與訊息同w-conver-ws」
            let valids = [undefined, null, 'ws://localhost:8080', 'wss://example.com', 'WS://EXAMPLE.com/a?b=1', 'ws://127.0.0.1:1/', 'ws://[::1]:8080/p', 'wss://u:p@example.com/x', ' ws://example.com ', 'ws:example.com', 'ws://例子.測試/路徑']
            let invalids = [
                '', ' ', 'localhost:8080', '//example.com', '/ws', 'example.com', 'http://example.com', 'https://example.com', 'ftp://example.com', 'file:///a',
                'ws://', 'wss://', 'ws://a b', 'ws://example.com:99999', 'ws://example.com#', 'ws://example.com/#f', 'ws://[::1', 'javascript:1', 'blob:ws://x',
                0, 1, NaN, true, false, {}, [], ['ws://example.com'], new URL('ws://example.com'), Object('ws://example.com'), () => 'ws://example.com', Symbol('ws://example.com'), 10n,
            ]
            assert.strict.equal(invalids.length >= 20, true)
            for (let url of valids) {
                assert.strict.equal(parsed({ url }).message, undefined, String(url)) //前提: 上游視為有效
                let { wk } = make({ url })
                assert.strict.equal(wk.posted[0].input.url, url)
                assert.strict.deepEqual(parsed(workerInput(wk.posted[0])), parsed({ url }))
            }
            let n = FakeWorker.instances.length
            for (let url of invalids) {
                assert.strict.equal(parsed({ url }).message, msgUrl, String(url)) //前提: 上游視為無效
                assert.strict.equal(caughtMessage(() => make({ url })), msgUrl, String(url))
            }
            assert.strict.equal(FakeWorker.instances.length, n)

        })

        it('其餘各鍵: 每鍵給有效值、無效值、函數與讀取拋錯者, Worker內用戶端所得之結果與直接給WConverwsClient.parseOpt相同', function() {

            //對應: README〈設定〉「其餘鍵由w-conver-ws之用戶端判定」
            let keys = ['chunkBytes', 'maxMessageBytes', 'maxPendingPerConn', 'maxPendingBytesPerConn', 'window', 'ackTimeoutMs', 'partialTtlMs', 'timeout', 'tokenType', 'logDetail', 'debug', 'reconnection', 'reconnectionAttempts', 'reconnectionDelay', 'reconnectionDelayMax', 'randomizationFactor', 'strSplitLength', 'maxPending', 'maxPayload', 'notDeclared']
            let values = [undefined, null, 0, 1, 0.25, 2, -1, 16384, '16384', 200000000, NaN, Infinity, '', ' ', 'x', 'Basic', true, false, {}, [], [1], () => 1, async () => 1]
            let warn = console.warn
            console.warn = () => {} //debug為true者之警告不屬本案
            let n = 0
            let rejected = 0
            try {
                for (let k of keys) {
                    for (let v of values) {
                        let want = parsed({ [k]: v })
                        assert.strict.deepEqual(parsed(workerInput(make({ [k]: v }).wk.posted[0])), want, `${k}: ${String(v)}`)
                        n += 1
                        rejected += want.message === undefined ? 0 : 1
                    }
                    let bad = () => Object.defineProperty({}, k, { enumerable: true, get: boom })
                    assert.strict.deepEqual(parsed(workerInput(make(bad()).wk.posted[0])), parsed(bad()), `${k}: unreadable`)
                }
            }
            finally {
                console.warn = warn
            }
            assert.strict.equal(n, keys.length * values.length)
            assert.strict.equal(rejected, 3 * (values.length - 2)) //前提: 已移除之3鍵給了值即拒, 其餘鍵不拒

        })

        it('只讀自有屬性且含不可列舉者: 不可列舉之token、url照用, 繼承之鍵不讀', function() {

            //對應: dspec V4; README〈設定〉
            let opt = {}
            Object.defineProperty(opt, 'token', { value: 'T-hidden', enumerable: false })
            Object.defineProperty(opt, 'url', { value: 'ws://x:1', enumerable: false })
            Object.defineProperty(opt, 'chunkBytes', { value: 16384, enumerable: false })
            assert.strict.deepEqual(make(opt).wk.posted[0].input, { token: 'T-hidden', url: 'ws://x:1', chunkBytes: 16384 })

            assert.throws(() => make(Object.defineProperty({}, 'token', { value: 1, enumerable: false })), { message: 'invalid opt.token: must be a string' })
            assert.throws(() => make(Object.defineProperty({}, 'url', { value: 'x', enumerable: false })), { message: msgUrl })
            assert.throws(() => make(Object.defineProperty({}, 'getToken', { value: () => 'x', enumerable: false })), { message: 'invalid opt.getToken: must not be given, use opt.token and setToken()' })

            //無原型之物件亦為一般物件
            assert.strict.deepEqual(make(Object.assign(Object.create(null), { token: 'T' })).wk.posted[0].input, { token: 'T' })

        })

        it('鍵無法列舉或本身不可讀(Proxy之陷阱拋錯、已撤銷之Proxy): 同步拋固定訊息, 不外洩原訊息, 不建立Worker', function() {

            //對應: README〈失敗訊息〉; 本套件須轉交全部之鍵, 列舉不出即無法得知給了哪些
            let revoked = Proxy.revocable({}, {})
            revoked.revoke()
            for (let opt of [new Proxy({ token: 'T' }, { ownKeys: boom }), new Proxy({ token: 'T' }, { getPrototypeOf: boom }), revoked.proxy]) {
                assert.strict.equal(caughtMessage(() => make(opt)), 'invalid opt: must be a readable object')
            }
            assert.strict.equal(FakeWorker.instances.length, 0)

        })

        it('onTrace為函數者與funLog(不論何值)不轉送; 其餘鍵給了函數者以無效值轉送, 不當成未給', function() {

            //對應: README〈設定〉; rulebook R8
            let f = () => {}
            assert.strict.deepEqual(make({ onTrace: f, funLog: f, timeout: f, notDeclared: f }).wk.posted[0].input, { timeout: {}, notDeclared: {} })
            assert.strict.deepEqual(make({ onTrace: 'x', funLog: 1 }).wk.posted[0].input, { onTrace: 'x' })

        })

        it('funLog給了非函數: 視為未給, debug為true時由主執行緒警告一次(不含值)', function() {

            //對應: README〈設定〉; rulebook R8、R15
            for (let [debug, n] of [[true, 1], [false, 0]]) {
                let warns = []
                let keepWarn = console.warn
                console.warn = (...args) => warns.push(args)
                try {
                    make({ debug, funLog: 'secret-value' })
                    make({ debug, funLog: null })
                    make({ debug, funLog: () => {} })
                }
                finally {
                    console.warn = keepWarn
                }
                assert.strict.equal(warns.length, n)
                assert.strict.equal(warns.every((r) => /invalid opt\.funLog: must be a function, using default none$/.test(r[0]) && !/secret/.test(JSON.stringify(r))), true)
            }

        })

        it('函數型設定鍵之全集: w-conver-ws用戶端只有getToken、onTrace、funLog三鍵收函數(多出者本套件須另定處置)', function() {

            //對應: rulebook R8(三鍵各有規則, 其餘鍵給了函數者屬無效)
            let f = () => 1
            let accepts = (k) => {
                try {
                    return WConverwsClient.parseOpt({ [k]: f })[k] === f
                }
                catch (err) {
                    return false //url等給了無效值即拋錯者
                }
            }
            let names = Object.keys(WConverwsClient.parseOpt({}))
            assert.strict.equal(names.length >= 15, true)
            assert.strict.deepEqual(names.filter(accepts).sort(), ['funLog', 'getToken', 'onTrace'])

        })

    })

    describe('監聽者與進度回呼之隔離', function() {

        let logs = []
        let funLog = (label, safe, detail) => logs.push({ label, safe, detail })
        let rejections = []
        let onRejection = (err) => rejections.push(err)

        beforeEach(function() {
            logs = []
            rejections = []
            process.on('unhandledRejection', onRejection)
        })

        afterEach(function() {
            process.off('unhandledRejection', onRejection)
        })

        it('監聽者同步拋錯或回傳之Promise被拒: 其餘監聽者照常, 各發一次error「listener threw」, 不外拋', async function() {

            //對應: README〈事件〉(同w-conver-ws用戶端)
            let { wo, wk } = make({ funLog })
            let ran = []
            let errs = []
            wo.on('connClose', () => {
                ran.push('a')
                throw new Error('boom')
            })
            wo.on('connClose', async () => {
                ran.push('b')
                throw new Error('later')
            })
            wo.on('connClose', (reason) => ran.push(reason))
            wo.on('error', (m) => errs.push(m))
            assert.doesNotThrow(() => wk.reply({ _id: 'system', func: 'connClose', args: ['disconnected'] }))
            assert.strict.deepEqual(ran, ['a', 'b', 'disconnected'])
            await tick()
            assert.strict.deepEqual(errs, ['listener threw', 'listener threw'])
            assert.strict.deepEqual(logs.map((r) => [r.label, r.safe]), [['listener threw', { code: 'connClose' }], ['listener threw', { code: 'connClose' }]])
            assert.strict.deepEqual(rejections, [])

        })

        it('error事件之監聽者拋錯: 其餘error監聽者照常, 不再發error事件', async function() {
            let { wo, wk } = make({ funLog })
            let errs = []
            wo.on('error', () => {
                throw new Error('boom')
            })
            wo.on('error', async () => {
                throw new Error('later')
            })
            wo.on('error', (m) => errs.push(m))
            assert.doesNotThrow(() => wk.reply({ _id: 'system', func: 'error', args: ['disconnected'] }))
            await tick()
            assert.strict.deepEqual(errs, ['disconnected'])
            assert.strict.deepEqual(logs, [])
            assert.strict.deepEqual(rejections, [])
        })

        it('Worker載入失敗與signal無效之error事件: 監聽者拋錯不外拋, 其餘監聽者照常', async function() {
            let { wo, wk } = make({ funLog })
            let errs = []
            wo.on('error', () => {
                throw new Error('boom')
            })
            wo.on('error', (m) => errs.push(m))
            let uncaught = []
            let onUncaught = (err) => uncaught.push(err)
            let before = process.listeners('uncaughtException')
            process.removeAllListeners('uncaughtException')
            process.on('uncaughtException', onUncaught)
            try {
                assert.strict.deepEqual(await state(wo.push(1, null, { signal: {} })), { s: 'rejected', v: 'invalid opt.signal: must be an AbortSignal' })
                await tick()
            }
            finally {
                process.off('uncaughtException', onUncaught)
                before.forEach((fn) => process.on('uncaughtException', fn))
            }
            assert.strict.deepEqual(uncaught, [])
            assert.doesNotThrow(() => wk.onerror({ type: 'error' }))
            assert.strict.deepEqual(errs, ['invalid opt.signal: must be an AbortSignal', 'can not create web worker'])
        })

        it('進度回呼拋錯或回傳之Promise被拒: 每次呼叫只記一次診斷, 不發error事件, 照常落定', async function() {

            //對應: README〈函數〉(同w-conver-ws用戶端)
            for (let cb of [
                () => {
                    throw new Error('cb boom')
                },
                async () => {
                    throw new Error('cb boom')
                },
            ]) {
                logs = []
                let { wo, wk, posted } = make({ funLog })
                let errs = []
                wo.on('error', (m) => errs.push(m))
                let p = wo.execute('f', 1, cb)
                let _id = posted()[0]._id
                assert.doesNotThrow(() => wk.reply({ _id, kind: 'progress', value: { prog: 1 } }))
                assert.doesNotThrow(() => wk.reply({ _id, kind: 'progress', value: { prog: 2 } }))
                await tick()
                wk.reply({ _id, kind: 'resolve', value: 7 })
                assert.strict.deepEqual(await state(p), { s: 'resolved', v: 7 })
                assert.strict.deepEqual(logs.map((r) => [r.label, r.safe]), [['cbProgress threw', undefined]])
                assert.match(String(logs[0].detail.message), /cb boom/)
                assert.strict.deepEqual(errs, [])
                assert.strict.deepEqual(rejections, [])
            }

        })

        it('進度回呼正常返回(不論回傳何值): 不記診斷', async function() {

            //對應: README〈函數〉「回呼拋錯(或回傳之Promise被拒)…只記一次診斷」
            for (let v of [undefined, null, 0, 1, 'x', {}, { then: 1 }, Promise.resolve(1)]) {
                logs = []
                let { wo, wk, posted } = make({ funLog })
                let progs = []
                let p = wo.execute('f', 1, (m) => {
                    progs.push(m)
                    return v
                })
                let _id = posted()[0]._id
                wk.reply({ _id, kind: 'progress', value: { prog: 1 } })
                await tick()
                wk.reply({ _id, kind: 'resolve', value: 7 })
                assert.strict.deepEqual(await state(p), { s: 'resolved', v: 7 })
                assert.strict.deepEqual(progs, [{ prog: 1 }])
                assert.strict.deepEqual(logs, [])
            }

        })

        it('診斷之細節不含權杖: 目前之權杖, 以及呼叫當時之權杖', async function() {

            //對應: README〈事件〉「診斷輸出不含權杖」
            let { wo, wk, posted } = make({ token: 'tok-OLD-123456', funLog })
            wo.on('connOpen', () => {
                throw new Error('listener saw tok-NEW-654321')
            })
            wo.execute('f', 1, () => {
                throw new Error('cb saw tok-OLD-123456 and tok-NEW-654321')
            })
            wo.setToken('tok-NEW-654321')
            wk.reply({ _id: posted()[0]._id, kind: 'progress', value: { prog: 1 } })
            wk.reply({ _id: 'system', func: 'connOpen', args: [] })
            assert.strict.deepEqual(logs.map((r) => r.label), ['cbProgress threw', 'listener threw'])
            assert.match(logs[0].detail.message, /cb saw/)
            assert.match(logs[1].detail.message, /listener saw/)
            for (let r of logs) {
                assert.strict.equal(/tok-(OLD|NEW)/.test(`${r.label}${JSON.stringify(r.safe)}${r.detail.message}${r.detail.stack}`), false)
            }

        })

        it('Worker轉送之診斷: 交給funLog者為(label, safe, detail), 細節另遮罩目前之權杖; 不發事件', function() {

            //對應: README〈設定〉funLog; rulebook R15
            let { wo, wk } = make({ token: 'tok-NOW-123456', funLog })
            assert.strict.equal(wk.posted[0].noDetail, false)
            let fired = []
            for (let name of ['error', 'diag', 'connClose']) {
                wo.on(name, () => fired.push(name))
            }
            wk.reply({ _id: 'diag', args: ['[w-conver-ws client] invalid opt.window: x', { fn: 'w-conver-ws client', reason: 'r', key: 'window' }] })
            wk.reply({ _id: 'diag', args: ['hello failed', undefined, new Error('bad Bearer tok-NOW-123456')] })
            wk.reply({ _id: 'diag', args: ['handshake timeout', { code: 'timeout', notDeclared: 1 }] })
            assert.strict.deepEqual(logs.map((r) => r.label), ['[w-conver-ws client] invalid opt.window: x', 'hello failed', 'handshake timeout'])
            assert.strict.deepEqual(logs.map((r) => r.safe), [{ fn: 'w-conver-ws client', reason: 'r', key: 'window' }, undefined, { code: 'timeout' }])
            assert.strict.deepEqual([logs[0].detail, logs[2].detail], [undefined, undefined])
            assert.strict.equal(logs[1].detail instanceof Error, true)
            assert.strict.equal(/^bad /.test(logs[1].detail.message), true)
            assert.strict.equal(/tok-NOW/.test(`${logs[1].detail.message}${logs[1].detail.stack}`), false)
            assert.strict.deepEqual(fired, [])

        })

        it('Worker轉送之診斷: 未給funLog者寫console一次, 設定警告為warn且只有訊息, 其餘為error; logDetail為true者含細節', function() {

            //對應: README〈設定〉; rulebook R15
            for (let [logDetail, noDetail] of [[undefined, true], [false, true], ['true', true], [true, false]]) {
                let errs = []
                let warns = []
                let keepError = console.error
                let keepWarn = console.warn
                console.error = (...args) => errs.push(args)
                console.warn = (...args) => warns.push(args)
                try {
                    let { wk } = make({ logDetail })
                    assert.strict.equal(wk.posted[0].noDetail, noDetail, String(logDetail))
                    wk.reply({ _id: 'diag', args: ['invalid opt.window: x', { fn: 'f', reason: 'r', key: 'window' }] })
                    wk.reply({ _id: 'diag', args: ['connect failed', { code: 'c1' }, new Error('detail text')] })
                }
                finally {
                    console.error = keepError
                    console.warn = keepWarn
                }
                assert.strict.deepEqual(warns, [['invalid opt.window: x']])
                assert.strict.equal(errs.length, 1)
                assert.strict.equal(errs[0][0], 'connect failed')
                if (noDetail) {
                    assert.strict.deepEqual(errs[0][1], { code: 'c1' })
                }
                else {
                    assert.strict.equal(errs[0][1].message, 'detail text')
                }
            }

        })

        it('未給funLog: 診斷寫console, 預設只有固定詞彙與安全摘要; logDetail為true者輸出細節', function() {
            for (let [logDetail, hasDetail] of [[undefined, false], [true, true]]) {
                let out = []
                let warns = []
                let keepError = console.error
                let keepWarn = console.warn
                console.error = (...args) => out.push(args)
                console.warn = (...args) => warns.push(args)
                try {
                    let { wo, wk, posted } = make({ logDetail })
                    let boom = () => {
                        throw new Error('detail text')
                    }
                    wo.on('connOpen', boom)
                    wk.reply({ _id: 'system', func: 'connOpen', args: [] })
                    wo.execute('f', 1, boom)
                    wk.reply({ _id: posted()[0]._id, kind: 'progress', value: { prog: 1 } })
                }
                finally {
                    console.error = keepError
                    console.warn = keepWarn
                }

                //監聽者之失敗為error等級, 進度回呼者為warn等級(同w-conver-ws用戶端)
                for (let [rows, label] of [[out, 'listener threw'], [warns, 'cbProgress threw']]) {
                    assert.strict.equal(rows.length, 1, label)
                    assert.strict.equal(rows[0][0], label)
                    assert.strict.equal(rows[0].slice(1).some((v) => /detail text/.test(String(v && v.message))), hasDetail, label)
                }
            }
        })

    })

    describe('送出時執行使用端之取值器', function() {

        //inputOf, 序列化時同步執行fn之輸入(同瀏覽器之postMessage)
        let inputOf = (fn) => Object.defineProperty({}, 'x', {
            enumerable: true,
            get() {
                fn()
                return 1
            },
        })

        it('取值器內terminate(): 該呼叫以closed失敗, execute與push皆然, 之後中止signal不送訊息亦不拋錯', async function() {

            //對應: README〈函數〉terminate「全部未落定之呼叫以closed失敗」
            for (let kind of ['execute', 'push']) {
                let { wo, wk, posted } = make()
                let ac = new AbortController()
                let input = inputOf(() => wo.terminate())
                let p = kind === 'execute' ? wo.execute('f', input, null, { signal: ac.signal }) : wo.push(input, null, { signal: ac.signal })
                assert.strict.deepEqual(await state(p), { s: 'rejected', v: 'closed' })
                assert.strict.equal(wk.terminated, 1)
                let n = posted().length
                assert.doesNotThrow(() => ac.abort())
                assert.strict.equal(posted().length, n)
            }

        })

        it('取值器內abort(): 立即以signal.reason失敗, 並於該呼叫送出之後轉知Worker取消一次', async function() {

            //對應: README〈取消〉; 取消須在呼叫之後送出, Worker才認得該呼叫
            let { wo, wk, posted } = make()
            let ac = new AbortController()
            let p = wo.execute('f', inputOf(() => ac.abort('why')), null, { signal: ac.signal })
            assert.strict.deepEqual(await state(p), { s: 'rejected', v: 'why' })
            let [m, ...rest] = posted()
            assert.strict.equal(m.type, 'execute')
            assert.strict.deepEqual(rest, [{ _id: m._id, type: 'abort' }])
            assert.doesNotThrow(() => wk.reply({ _id: m._id, kind: 'resolve', value: 1 }))
        })

        it('取值器內先abort()再terminate(): 以先發生之原因失敗, 終止後不再送訊息', async function() {
            let { wo, posted } = make()
            let ac = new AbortController()
            let p = wo.execute('f', inputOf(() => {
                ac.abort('why')
                wo.terminate()
            }), null, { signal: ac.signal })
            assert.strict.deepEqual(await state(p), { s: 'rejected', v: 'why' })
            assert.strict.deepEqual(posted().map((m) => m.type).filter((t) => t === 'abort'), [])
        })

        it('取值器內abort()後序列化失敗: 以signal.reason失敗, 未送出者不送取消', async function() {
            let { wo, posted } = make()
            let ac = new AbortController()
            let input = Object.assign(inputOf(() => ac.abort('why')), { fn: () => {} })
            assert.strict.deepEqual(await state(wo.execute('f', input, null, { signal: ac.signal })), { s: 'rejected', v: 'why' })
            assert.strict.deepEqual(posted(), [])
        })

        it('取值器內再次execute()與setToken(): 內外兩呼叫各自落定, 訊息依發生順序送出', async function() {
            let { wo, wk, posted } = make()
            let inner = null
            let outer = wo.execute('outer', inputOf(() => {
                inner = wo.execute('inner', 1)
                wo.setToken('T2')
            }))
            assert.strict.deepEqual(posted().map((m) => m.func || m.type), ['inner', 'setToken', 'outer'])
            let states = [state(inner), state(outer)]
            wk.reply({ _id: posted()[2]._id, kind: 'resolve', value: 'o' })
            wk.reply({ _id: posted()[0]._id, kind: 'resolve', value: 'i' })
            assert.strict.deepEqual(await Promise.all(states), [{ s: 'resolved', v: 'i' }, { s: 'resolved', v: 'o' }])
        })

        it('序列化失敗: 撤銷登記與signal之監聽, 之後中止不送訊息', async function() {
            let { wo, posted } = make()
            let ac = new AbortController()
            let p = wo.execute('f', { fn: () => {} }, null, { signal: ac.signal })
            assert.strict.deepEqual(await state(p), { s: 'rejected', v: 'invalid input: must be serializable' })
            ac.abort()
            assert.strict.deepEqual(posted(), [])
        })

        it('讀取signal、mode時terminate(): 以closed失敗, 不送出、不發事件', async function() {
            for (let k of ['signal', 'mode']) {
                for (let v of [undefined, {}, AbortSignal.abort('why')]) {
                    let { wo, posted } = make()
                    let errs = []
                    wo.on('error', (m) => errs.push(m))
                    let ropt = Object.defineProperty({}, k, {
                        get() {
                            wo.terminate()
                            return v
                        },
                    })
                    assert.strict.deepEqual(await state(wo.push(1, null, ropt)), { s: 'rejected', v: 'closed' })
                    assert.strict.deepEqual(posted(), [])
                    assert.strict.deepEqual(errs, [])
                }
            }
        })

    })

    it('terminate之後: 引數無效、signal無效或已中止者亦以closed失敗, 不讀引數、不發事件', async function() {

        //對應: README〈函數〉terminate(與w-conver-ws用戶端close()之差異)
        let { wo } = make()
        let errs = []
        wo.on('error', (m) => errs.push(m))
        wo.terminate()
        let reads = 0
        let ropt = {
            get signal() {
                reads += 1
                return {}
            },
            get mode() {
                reads += 1
                return 'broadcast'
            },
        }
        for (let call of [
            () => wo.execute('', 1),
            () => wo.execute(1, 1),
            () => wo.execute('f', 1, null, { signal: AbortSignal.abort('why') }),
            () => wo.execute('f', 1, null, { signal: {} }),
            () => wo.push(1, null, { signal: AbortSignal.abort('why') }),
            () => wo.push(1, null, ropt),
        ]) {
            assert.strict.deepEqual(await state(call()), { s: 'rejected', v: 'closed' })
        }
        assert.strict.equal(reads, 0)
        assert.strict.deepEqual(errs, [])

    })

    it('signal無效後隨即terminate(): 已排定之error事件不再發', async function() {

        //對應: README〈函數〉terminate「其後不再發事件」
        let { wo } = make()
        let errs = []
        wo.on('error', (m) => errs.push(m))
        let p = wo.execute('f', 1, null, { signal: {} })
        wo.terminate()
        assert.strict.deepEqual(await state(p), { s: 'rejected', v: 'invalid opt.signal: must be an AbortSignal' })
        await tick()
        assert.strict.deepEqual(errs, [])

    })

})
