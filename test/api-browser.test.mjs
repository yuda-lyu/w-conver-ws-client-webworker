import http from 'http'
import assert from 'assert'
import wpw from 'w-playwright'
import startServer from './tools/wsServer.mjs'
import buildFromSrc from './tools/distCheck.mjs'


//本檔以Playwright受管之無頭Chromium(headless shell)載入由現行src重產之dist(見test/tools/distCheck.mjs), 對本機起之真實w-conver-ws伺服器驗證(主執行緒、Web Worker、WebSocket皆為真實之瀏覽器行為)
//操作以page.evaluate呼叫套件介面(本套件無畫面), 故以api-為前綴
//瀏覽器只啟動一個, 每案一個新context; 頁面與伺服器皆在127.0.0.1, 瀏覽器另以host-resolver-rules使一切外部主機無法解析


//頁面: 載入dist, make(opt)建立用戶端並記錄全部事件於window.log; outcome(pm)將Promise之結果轉為可回傳之物件
let html = `<!doctype html>
<meta charset="utf-8">
<script src="/dist/w-converws-client-webworker.umd.js"></script>
<script>
window.make = function(opt) {
    let WConverwsClientWebworker = window['w-converws-client-webworker']
    let wo = new WConverwsClientWebworker(opt)
    window.log = []
    for (let name of ['connOpen', 'connClose', 'connReconnect', 'error', 'serverPush', 'open', 'openOnce', 'close', 'reconn', 'broadcast', 'deliver']) {
        wo.on(name, function(...args) {
            window.log.push({ name, args, frozen: name === 'serverPush' ? Object.isFrozen(args[1]) : undefined })
        })
    }
    window.wo = wo
}
window.outcome = function(pm) {
    return pm.then(
        (value) => ({ ok: true, value }),
        (err) => ({ ok: false, err: err instanceof DOMException ? err.name : err })
    )
}
</script>`


//waitEvent, 等頁面之事件名name累計達n次
function waitEvent(page, name, n = 1) {
    return page.waitForFunction(([name, n]) => window.log.filter((e) => e.name === name).length >= n, [name, n])
}


describe('api-browser: dist於真實瀏覽器(Web Worker)', function() {
    this.timeout(120000)

    let dist = null //由現行src重產之dist內容
    let web = null
    let base = null
    let browser = null
    let context = null
    let page = null
    let servers = []
    let requests = []
    let pageErrors = []
    let pageErrorAllowed = null //案內明定容許之頁面錯誤(RegExp), 其餘仍由afterEach擋

    before(async function() {

        //取得與啟動瀏覽器: 可能遇首次安裝, 時限取啟動套件之建議常數
        assert.strict.equal(Number.isSafeInteger(wpw.LAUNCH_HOOK_TIMEOUT_MS) && wpw.LAUNCH_HOOK_TIMEOUT_MS > 0, true)
        this.timeout(wpw.LAUNCH_HOOK_TIMEOUT_MS)
        dist = buildFromSrc('apiBrowser').dist
        await wpw.ensureChromium()
        browser = await wpw.launchChromium({ headless: true, args: ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'] })

        //頁面伺服器
        web = http.createServer((req, res) => {
            if (req.url === '/' || req.url === '/csp') {
                let headers = { 'Content-Type': 'text/html; charset=utf-8' }
                if (req.url === '/csp') {
                    headers['Content-Security-Policy'] = 'worker-src \'none\'' //阻擋Web Worker之載入
                }
                res.writeHead(200, headers)
                res.end(html)
            }
            else if (req.url === '/dist/w-converws-client-webworker.umd.js') {
                res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' })
                res.end(dist)
            }
            else {
                res.writeHead(404)
                res.end()
            }
        })
        await new Promise((resolve) => web.listen(0, '127.0.0.1', resolve))
        base = `http://127.0.0.1:${web.address().port}/`

    })

    after(async function() {
        if (browser) {
            await browser.close()
        }
        if (web) {
            web.closeAllConnections()
            await new Promise((resolve) => web.close(resolve))
        }
    })

    beforeEach(async function() {
        requests = []
        pageErrors = []
        pageErrorAllowed = null
        context = await browser.newContext()
        context.on('request', (r) => requests.push(r.url()))
        page = await context.newPage()
        page.setDefaultTimeout(30000)
        page.on('pageerror', (err) => {
            if (pageErrorAllowed === null || !pageErrorAllowed.test(String(err))) {
                pageErrors.push(String(err))
            }
        })
        await page.goto(base)
    })

    afterEach(async function() {
        await context.close()
        for (let srv of servers) {
            await srv.stop()
        }
        servers = []
        assert.strict.deepEqual(requests.filter((u) => !u.startsWith(base) && !u.startsWith('blob:')), [])
        assert.strict.deepEqual(pageErrors, [])
    })

    //serve, 起一個w-conver-ws伺服器並於案末停止
    async function serve(opt) {
        let srv = await startServer(opt)
        servers.push(srv)
        return srv
    }

    //make, 於頁面建立用戶端
    let make = (opt) => page.evaluate((o) => window.make(o), opt)

    //lastLog, 取頁面之事件紀錄
    let pageLog = () => page.evaluate(() => window.log)

    it('連線與事件名: connOpen、serverPush(ctx唯讀)、伺服器停止之connClose與error、重啟後connReconnect與connOpen; 舊事件名不再發', async function() {

        //對應: README〈事件〉
        let srv = await serve()
        await make({ url: srv.url, token: 'T1', reconnectionDelay: 100, reconnectionDelayMax: 200 })
        await waitEvent(page, 'connOpen')

        //推送: pushAll之mode為broadcast, pushTo為deliver
        await srv.wss.pushAll({ a: 1 })
        await waitEvent(page, 'serverPush', 1)
        let ids = srv.logs.find((r) => r[0] === 'connChange' && r[1].length === 1)[1]
        await srv.wss.pushTo(ids[0], 'to-you')
        await waitEvent(page, 'serverPush', 2)

        //伺服器停止後重啟
        await srv.stop()
        await waitEvent(page, 'connClose')
        await waitEvent(page, 'error')
        await serve({ port: srv.port })
        await waitEvent(page, 'connOpen', 2)
        await waitEvent(page, 'connReconnect')

        let log = await pageLog()
        assert.strict.deepEqual(log.filter((e) => e.name === 'serverPush'), [
            { name: 'serverPush', args: [{ a: 1 }, { mode: 'broadcast' }], frozen: true },
            { name: 'serverPush', args: ['to-you', { mode: 'deliver' }], frozen: true },
        ])
        assert.strict.deepEqual(log.find((e) => e.name === 'connClose').args, ['disconnected by server'])
        assert.strict.deepEqual(log.find((e) => e.name === 'error').args, ['disconnected by server'])
        assert.strict.deepEqual(log.filter((e) => ['open', 'openOnce', 'close', 'reconn', 'broadcast', 'deliver'].includes(e.name)), [])

    })

    it('execute: 成功(含0、空字串、false、null)與失敗(固定詞彙、伺服器pm.reject之值)皆落定', async function() {

        //對應: README〈execute〉
        let srv = await serve({
            onExecute: (func, input, pm) => {
                if (func === 'add') {
                    pm.resolve(input.p1 + input.p2)
                }
                else if (func === 'value') {
                    pm.resolve(input)
                }
                else if (func === 'fail') {
                    pm.reject(input)
                }
            },
        })
        await make({ url: srv.url })
        let r = await page.evaluate(async () => {
            let wo = window.wo
            let o = {}
            o.add = await window.outcome(wo.execute('add', { p1: 1, p2: 2 }))
            o.values = []
            for (let v of [0, '', false, null]) {
                o.values.push(await window.outcome(wo.execute('value', v)))
            }
            o.failStr = await window.outcome(wo.execute('fail', 'bad input'))
            o.failObj = await window.outcome(wo.execute('fail', { code: 5 }))
            o.badFunc = await window.outcome(wo.execute('', 1))
            o.badInput = await window.outcome(wo.execute('value', { f: () => {} }))
            o.after = await window.outcome(wo.execute('add', { p1: 2, p2: 3 }))
            return o
        })
        assert.strict.deepEqual(r, {
            add: { ok: true, value: 3 },
            values: [{ ok: true, value: 0 }, { ok: true, value: '' }, { ok: true, value: false }, { ok: true, value: null }],
            failStr: { ok: false, err: 'bad input' },
            failObj: { ok: false, err: { code: 5 } },
            badFunc: { ok: false, err: 'invalid func: must be a non-empty string' },
            badInput: { ok: false, err: 'invalid input: must be serializable' },
            after: { ok: true, value: 5 },
        })

    })

    it('execute: 型別陣列、DataView、ArrayBuffer以原種類往返(直接、屬性值、陣列元素), 伺服器收到者亦為原種類', async function() {

        //對應: README〈函數〉, 各種型別陣列、DataView、ArrayBuffer以原種類往返
        let got = []
        let srv = await serve({
            onExecute: (func, input, pm) => {
                got.push([input.direct, input.list[0]].map((v) => Object.prototype.toString.call(v)))
                pm.resolve(input)
            },
        })
        await make({ url: srv.url })
        let r = await page.evaluate(async () => {
            let make = {
                Uint8Array: () => new Uint8Array([1, 255]),
                Int8Array: () => new Int8Array([-128, 127]),
                Uint8ClampedArray: () => new Uint8ClampedArray([0, 255]),
                Uint16Array: () => new Uint16Array([1, 65535]),
                Int16Array: () => new Int16Array([-32768, 5]),
                Uint32Array: () => new Uint32Array([4294967295]),
                Int32Array: () => new Int32Array([-2147483648]),
                Float32Array: () => new Float32Array([0.5, -2]),
                Float64Array: () => new Float64Array([0.1, NaN]),
                BigInt64Array: () => new BigInt64Array([-5n]),
                BigUint64Array: () => new BigUint64Array([18446744073709551615n]),
                DataView: () => new DataView(new Uint8Array([7, 8, 9]).buffer),
                ArrayBuffer: () => new Uint8Array([4, 5]).buffer,
            }
            let kind = (v) => Object.prototype.toString.call(v).slice(8, -1)
            let bytes = (v) => Array.from(v instanceof ArrayBuffer ? new Uint8Array(v) : new Uint8Array(v.buffer, v.byteOffset, v.byteLength)).join(',')
            let bad = []
            for (let k of Object.keys(make)) {
                let v = make[k]()
                let b = await window.wo.execute('value', { direct: v, list: [make[k]()] })
                for (let x of [b.direct, b.list[0]]) {
                    if (kind(x) !== k || bytes(x) !== bytes(v)) {
                        bad.push(`${k} -> ${kind(x)}`)
                    }
                }
            }
            return { n: Object.keys(make).length, bad }
        })
        assert.strict.deepEqual(r, { n: 13, bad: [] })
        assert.strict.equal(got.length, 13)
        assert.strict.deepEqual(got.filter(([a, b]) => a !== b || a === '[object Object]'), [])

    })


    it('進度: 上傳與下載皆由0遞增至100, 進度0不被當成結果', async function() {

        //對應: README〈execute〉「進度為{ prog, p, m }」; 原缺陷: 進度0被當成完成而以undefined結束
        let srv = await serve()
        await make({ url: srv.url, chunkBytes: 16384 })
        let r = await page.evaluate(async () => {
            let input = 'x'.repeat(3 * 1024 * 1024) //切片數逾100, 第一片之進度為0
            let progs = []
            let o = await window.outcome(window.wo.execute('echo', input, (p) => progs.push({ ...p })))
            return { ok: o.ok, same: o.value === input, progs }
        })
        assert.strict.equal(r.ok, true)
        assert.strict.equal(r.same, true)
        for (let m of ['upload', 'download']) {
            let ps = r.progs.filter((x) => x.m === m).map((x) => x.prog)
            assert.strict.equal(ps[0], 0, `${m} first`)
            assert.strict.equal(ps[ps.length - 1], 100, `${m} last`)
            assert.strict.deepEqual(ps, [...ps].sort((a, b) => a - b), `${m} non-decreasing`)
        }

    })

    it('push: 依Promise結果落定(成功與mode、被伺服器拒絕之permission denied)', async function() {

        //對應: README〈push〉; 原行為: 只在進度100時resolve, 失敗永不落定
        let deny = false
        let srv = await serve({
            verifyConn: ({ apiType }) => !(apiType === 'push' && deny),
        })
        await make({ url: srv.url })
        let r1 = await page.evaluate(async () => {
            let a = await window.outcome(window.wo.push('p-deliver'))
            let b = await window.outcome(window.wo.push('p-broadcast', null, { mode: 'broadcast' }))
            return [a, b]
        })
        assert.strict.deepEqual(r1, [{ ok: true, value: undefined }, { ok: true, value: undefined }])
        await srv.waitLog((r) => r[0] === 'clientPush' && r[1] === 'p-broadcast', 'clientPush broadcast')
        assert.strict.deepEqual(
            srv.logs.filter((r) => r[0] === 'clientPush').map((r) => [r[1], r[2].mode]),
            [['p-deliver', 'deliver'], ['p-broadcast', 'broadcast']]
        )

        deny = true
        let r2 = await page.evaluate(() => window.outcome(window.wo.push('p-denied')))
        assert.strict.deepEqual(r2, { ok: false, err: 'permission denied' })
        assert.strict.equal(srv.logs.some((r) => r[0] === 'clientPush' && r[1] === 'p-denied'), false)

    })

    it('setToken: 之後之呼叫與重連以新token驗證', async function() {

        //對應: README〈token與setToken〉
        let auths = []
        let executeToken = 'Bearer B'
        let connectTokens = ['Bearer A', 'Bearer B']
        let verifyConn = ({ apiType, authorization }) => {
            auths.push([apiType, authorization])
            return apiType === 'connect' ? connectTokens.includes(authorization) : authorization === executeToken
        }
        let srv = await serve({ verifyConn })
        await make({ url: srv.url, token: 'A', reconnectionDelay: 100, reconnectionDelayMax: 200 })
        await waitEvent(page, 'connOpen')

        let before = await page.evaluate(() => window.outcome(window.wo.execute('add', { p1: 1, p2: 1 })))
        assert.strict.deepEqual(before, { ok: false, err: 'permission denied' })
        let after = await page.evaluate(() => {
            window.wo.setToken('B')
            return window.outcome(window.wo.execute('add', { p1: 1, p2: 1 }))
        })
        assert.strict.deepEqual(after, { ok: true, value: 2 })

        //重連時之握手亦用新權杖: 重啟後之伺服器只收B
        await srv.stop()
        await waitEvent(page, 'connClose')
        connectTokens = ['Bearer B']
        auths.length = 0
        await serve({ port: srv.port, verifyConn })
        await waitEvent(page, 'connOpen', 2)
        assert.strict.deepEqual(auths, [['connect', 'Bearer B']])

    })

    it('連線驗證不通過: error與其後之呼叫皆permission denied, setToken不能復原, 另建始可', async function() {

        //對應: README〈token與setToken〉
        let srv = await serve({
            verifyConn: ({ apiType, authorization }) => apiType !== 'connect' || authorization === 'Bearer good',
        })
        await make({ url: srv.url, token: 'bad', reconnectionDelay: 100, reconnectionDelayMax: 200 })
        await waitEvent(page, 'error')
        let r1 = await page.evaluate(() => {
            window.wo.setToken('good')
            return window.outcome(window.wo.execute('add', { p1: 1, p2: 1 }))
        })
        assert.strict.deepEqual(r1, { ok: false, err: 'permission denied' })
        let log = await pageLog()
        assert.strict.deepEqual(log.filter((e) => e.name === 'error').map((e) => e.args), [['permission denied']])
        assert.strict.equal(log.some((e) => e.name === 'connOpen' || e.name === 'connReconnect'), false)

        await page.evaluate(() => window.wo.terminate())
        await make({ url: srv.url, token: 'good' })
        let r2 = await page.evaluate(() => window.outcome(window.wo.execute('add', { p1: 1, p2: 1 })))
        assert.strict.deepEqual(r2, { ok: true, value: 2 })

    })

    it('取消: 中止時立即以signal.reason失敗、伺服器收到取消; 呼叫前已中止者不送出', async function() {

        //對應: README〈取消〉
        let held = []
        let srv = await serve({
            onExecute: (func, input, pm) => {
                if (func === 'hold') {
                    held.push(pm)
                }
                else {
                    pm.resolve(input)
                }
            },
        })
        await make({ url: srv.url })
        await page.evaluate(() => {
            window.ac = new AbortController()
            window.held = window.outcome(window.wo.execute('hold', 1, null, { signal: window.ac.signal }))
        })
        await srv.waitLog((r) => r[0] === 'execute' && r[1] === 'hold', 'execute hold')
        let r = await page.evaluate(() => {
            window.ac.abort()
            return window.held
        })
        assert.strict.deepEqual(r, { ok: false, err: 'AbortError' })

        //同一連線之訊息有序: 其後之呼叫完成時取消已到達伺服器, 之後才回覆之結果被丟棄
        let next = await page.evaluate(() => window.outcome(window.wo.execute('echo', 'after')))
        assert.strict.deepEqual(next, { ok: true, value: 'after' })
        held[0].resolve('late')
        await srv.waitLog((r) => r[0] === 'trace' && r[1].type === 'reply-dropped', 'reply-dropped')

        //呼叫前已中止, 自訂reason
        let r2 = await page.evaluate(() => {
            let ac = new AbortController()
            ac.abort('why')
            return window.outcome(window.wo.execute('hold', 2, null, { signal: ac.signal }))
        })
        assert.strict.deepEqual(r2, { ok: false, err: 'why' })
        await page.evaluate(() => window.outcome(window.wo.execute('echo', 'sync')))
        assert.strict.equal(held.length, 1)

    })

    it('terminate: 全部未落定之呼叫以closed失敗, 其後呼叫亦然; Worker之連線結束', async function() {

        //對應: README〈terminate〉; 原行為: 未落定者永不落定, 其後呼叫拋TypeError
        let srv = await serve({
            onExecute: () => {}, //不回覆
            verifyConn: ({ apiType }) => apiType === 'push' ? new Promise(() => {}) : true, //push之驗證永不完成, 使其停在途中
        })
        await make({ url: srv.url })
        await waitEvent(page, 'connOpen')
        await page.evaluate(() => {
            window.a = window.outcome(window.wo.execute('hold', 1))
            window.b = window.outcome(window.wo.push('x'))
        })
        await srv.waitLog((r) => r[0] === 'execute', 'execute')
        let r = await page.evaluate(async () => {
            window.wo.terminate()
            let o = {}
            o.a = await window.a
            o.b = await window.b
            o.c = await window.outcome(window.wo.execute('hold', 2))
            o.d = await window.outcome(window.wo.push('y'))
            window.wo.setToken('z')
            window.wo.terminate()
            return o
        })
        let closed = { ok: false, err: 'closed' }
        assert.strict.deepEqual(r, { a: closed, b: closed, c: closed, d: closed })
        await srv.waitLog((r) => r[0] === 'connChange' && r[1].length === 0, 'connChange empty')

    })

    it('建不出Worker(頁面內移除或替換Worker): 直接呼叫與new呼叫皆同步拋固定訊息, 還原後可建立', async function() {

        //對應: README〈失敗訊息〉「瀏覽器建不出Web Worker時, 建構同步拋錯」; 改前: 直接呼叫得null, new呼叫得空物件
        let r = await page.evaluate(() => {
            let WConverwsClientWebworker = window['w-converws-client-webworker']
            let native = window.Worker
            let run = (build) => {
                try {
                    let wo = build()
                    return { returned: wo === null ? 'null' : Object.keys(wo).length }
                }
                catch (err) {
                    return { message: err.message, cause: err.cause.name }
                }
            }
            let both = () => [
                run(() => WConverwsClientWebworker({ token: 't' })),
                run(() => new WConverwsClientWebworker({ token: 't' })),
            ]
            let o = {}
            window.Worker = undefined
            o.undefined = both()
            delete window.Worker
            o.removed = both()
            window.Worker = class {
                constructor() {
                    throw new DOMException('native text', 'SecurityError')
                }
            }
            o.throws = both()
            window.Worker = native
            o.restored = typeof new WConverwsClientWebworker().execute
            return o
        })
        let fail = (cause) => ({ message: 'can not create web worker', cause })
        assert.strict.deepEqual(r, {
            undefined: [fail('TypeError'), fail('TypeError')],
            removed: [fail('ReferenceError'), fail('ReferenceError')],
            throws: [fail('SecurityError'), fail('SecurityError')],
            restored: 'function',
        })

    })

    it('Worker載入失敗(內容安全政策worker-src none): 建構不拋錯, 進行中與其後之呼叫以固定訊息失敗並發error事件', async function() {

        //對應: README〈失敗訊息〉「Worker建立後載入失敗者…」; 改前: 呼叫永不落定且無事件
        await page.goto(`${base}csp`)
        await page.evaluate(() => {
            window.make({ url: 'ws://127.0.0.1:1' })
            window.a = window.outcome(window.wo.execute('add', {}))
        })
        await waitEvent(page, 'error')
        let r = await page.evaluate(async () => [await window.a, await window.outcome(window.wo.push('x'))])
        let failed = { ok: false, err: 'can not create web worker' }
        assert.strict.deepEqual(r, [failed, failed])
        assert.strict.deepEqual((await pageLog()).map((e) => [e.name, e.args]), [['error', ['can not create web worker']]])

    })

    //tamper, 不改dist: 於頁面包住Blob使Worker程式碼之首尾加料, 包住Worker以記錄其error事件之訊息(先於套件之onerror掛上)與terminate次數
    let tamper = (head, tail) => page.evaluate(([head, tail]) => {
        let NativeBlob = window.Blob
        let NativeWorker = window.Worker
        window.terminated = 0
        window.workerErrors = []
        window.Blob = function(parts, opt) {
            return new NativeBlob([head, ...parts, tail], opt)
        }
        window.Worker = function(url) {
            let wk = new NativeWorker(url)
            wk.addEventListener('error', (e) => window.workerErrors.push(String(e.message)))
            let terminate = wk.terminate.bind(wk)
            wk.terminate = () => {
                window.terminated += 1
                terminate()
            }
            return wk
        }
    }, [head, tail])

    for (let [title, head, tail, pattern] of [
        ['語法錯誤', '', '\n)(', /SyntaxError/],
        ['頂層拋錯', 'throw new Error("boom at top level");', '', /boom at top level/],
    ]) {

        it(`Worker腳本${title}: 建構不拋錯, 進行中與其後之呼叫以固定訊息失敗, error事件恰一次, Worker已終止`, async function() {

            //對應: README〈失敗訊息〉「Worker建立後載入失敗者…」; 改前: error事件有message被當執行中之錯誤, 呼叫永不落定
            //套件於處理器內terminate後Chromium通常不再把該錯誤傳到頁面, 時序上仍可能傳到, 故容許而不要求
            pageErrorAllowed = pattern
            await tamper(head, tail)
            await page.evaluate(() => {
                window.make({ url: 'ws://127.0.0.1:1' })
                window.a = window.outcome(window.wo.execute('add', {}))
            })
            await waitEvent(page, 'error')
            let r = await page.evaluate(async () => [await window.a, await window.outcome(window.wo.push('x'))])
            let failed = { ok: false, err: 'can not create web worker' }
            assert.strict.deepEqual(r, [failed, failed])
            assert.strict.deepEqual((await pageLog()).map((e) => [e.name, e.args]), [['error', ['can not create web worker']]])
            assert.strict.equal(await page.evaluate(() => window.terminated), 1)

            //正向證據: Worker確實是因該腳本錯誤而發帶訊息之error事件(恰一次)
            let errs = await page.evaluate(() => window.workerErrors)
            assert.strict.equal(errs.length, 1)
            assert.match(errs[0], pattern)

        })

    }

    it('Worker就緒後之未捕捉錯誤(執行中): 不處置, 進行中之呼叫照常落定, Worker續用', async function() {

        //對應: README〈失敗訊息〉(只有載入失敗者由本套件處置); 加料之監聽器於收到execute時拋未捕捉錯誤
        let held = []
        let srv = await serve({
            onExecute: (func, input, pm) => {
                if (func === 'hold') {
                    held.push(pm)
                }
                else {
                    pm.resolve(input)
                }
            },
        })
        await tamper('', ';self.addEventListener("message",function(e){if(e.data&&e.data.type==="execute"&&e.data.func==="hold"){setTimeout(function(){throw new Error("boom at runtime")},0)}})')
        await make({ url: srv.url })
        await waitEvent(page, 'connOpen')
        let pe = page.waitForEvent('pageerror')
        await page.evaluate(() => {
            window.a = window.outcome(window.wo.execute('hold', 1))
        })
        assert.match(String(await pe), /boom at runtime/)
        assert.strict.equal(pageErrors.length, 1)
        pageErrors.length = 0

        await srv.waitLog((r) => r[0] === 'execute' && r[1] === 'hold', 'execute hold')
        held[0].resolve('done')
        let r = await page.evaluate(async () => [await window.a, await window.outcome(window.wo.execute('echo', 'next'))])
        assert.strict.deepEqual(r, [{ ok: true, value: 'done' }, { ok: true, value: 'next' }])
        assert.strict.equal((await pageLog()).some((e) => e.name === 'error'), false)
        assert.strict.equal(await page.evaluate(() => window.terminated), 0)

    })

    it('Blob網址: 連續建立與終止200次, 每個Worker皆載入完成, 建立與撤銷之網址逐一相同', async function() {

        //對應: rulebook R12; 撤銷於建立當下即為之, 以真實之Worker確認不影響載入
        let r = await page.evaluate(async () => {
            let created = []
            let revoked = []
            let create = URL.createObjectURL.bind(URL)
            let revoke = URL.revokeObjectURL.bind(URL)
            URL.createObjectURL = (blob) => {
                created.push(create(blob))
                return created[created.length - 1]
            }
            URL.revokeObjectURL = (url) => {
                revoked.push(url)
                revoke(url)
            }
            let NativeWorker = window.Worker
            let readies = []
            window.Worker = function(url) {
                let wk = new NativeWorker(url)
                readies.push(new Promise((resolve) => {
                    wk.addEventListener('message', (e) => e.data._id === 'ready' && resolve('ready'))
                    wk.addEventListener('error', () => resolve('error'))
                }))
                return wk
            }
            let WConverwsClientWebworker = window['w-converws-client-webworker']
            for (let i = 0; i < 10; i++) {
                let wos = Array.from({ length: 20 }, () => new WConverwsClientWebworker({ url: 'ws://127.0.0.1:1' }))
                await Promise.all(readies)
                wos.forEach((wo) => wo.terminate())
            }
            let states = await Promise.all(readies)
            return { states: states.filter((s) => s === 'ready').length, created: created.length, same: JSON.stringify(created) === JSON.stringify(revoked) }
        })
        assert.strict.deepEqual(r, { states: 200, created: 200, same: true })

    })

    it('送出時執行輸入之取值器: 其內terminate以closed失敗; 其內中止以signal.reason失敗且伺服器收到取消', async function() {

        //對應: README〈函數〉terminate、〈取消〉; structured clone同步執行取值器為真實瀏覽器之行為
        let held = []
        let srv = await serve({
            onExecute: (func, input, pm) => {
                if (func === 'hold') {
                    held.push(pm)
                }
                else {
                    pm.resolve(input)
                }
            },
        })
        await make({ url: srv.url })
        await waitEvent(page, 'connOpen')
        let r = await page.evaluate(async () => {
            window.inputOf = (fn) => Object.defineProperty({}, 'x', {
                enumerable: true,
                get() {
                    fn()
                    return 1
                },
            })
            let ac = new AbortController()
            let a = await window.outcome(window.wo.execute('hold', window.inputOf(() => ac.abort('why')), null, { signal: ac.signal }))
            let b = await window.outcome(window.wo.execute('echo', 'after'))
            return [a, b]
        })
        assert.strict.deepEqual(r, [{ ok: false, err: 'why' }, { ok: true, value: 'after' }])

        //該呼叫已送達伺服器者, 取消亦已送達(同一連線之訊息有序): 其後之回覆被丟棄
        for (let pm of held) {
            pm.resolve('late')
            await srv.waitLog((r) => r[0] === 'trace' && r[1].type === 'reply-dropped', 'reply-dropped')
        }

        let c = await page.evaluate(() => window.outcome(window.wo.execute('echo', window.inputOf(() => window.wo.terminate()))))
        assert.strict.deepEqual(c, { ok: false, err: 'closed' })

    })

    it('監聽者與進度回呼拋錯: 其餘監聽者照常並發error「listener threw」, 呼叫照常落定, 頁面無未捕捉錯誤', async function() {

        //對應: README〈事件〉、〈函數〉(同w-conver-ws用戶端); 頁面錯誤由afterEach擋
        let srv = await serve()
        await page.evaluate((url) => {
            window.diags = []
            let WConverwsClientWebworker = window['w-converws-client-webworker']
            let wo = new WConverwsClientWebworker({ url, funLog: (label, safe) => window.diags.push([label, safe]) })
            window.log = []
            wo.on('connOpen', () => {
                throw new Error('boom')
            })
            wo.on('connOpen', () => window.log.push({ name: 'second' }))
            wo.on('error', (msg) => window.log.push({ name: 'error', args: [msg] }))
            window.wo = wo
        }, srv.url)
        await waitEvent(page, 'second')
        let r = await page.evaluate(() => window.outcome(window.wo.execute('add', { p1: 1, p2: 2 }, async () => {
            throw new Error('cb boom')
        })))
        assert.strict.deepEqual(r, { ok: true, value: 3 })
        assert.strict.deepEqual((await pageLog()).filter((e) => e.name === 'error').map((e) => e.args), [['listener threw']])
        assert.strict.deepEqual(await page.evaluate(() => window.diags), [['listener threw', { code: 'connOpen' }], ['cbProgress threw', undefined]])

    })

    it('設定: url無效即同步拋錯; opt.debug為true時Worker內之用戶端對無效值與未宣告之鍵各警告一次, 不含值', async function() {

        //對應: README〈設定〉
        let srv = await serve()
        let msgs = []
        page.on('console', (m) => msgs.push([m.type(), m.text()]))
        let thrown = await page.evaluate(() => {
            try {
                window.make({ url: () => 'ws://127.0.0.1:1' })
                return null
            }
            catch (err) {
                return err.message
            }
        })
        assert.strict.equal(thrown, 'invalid opt.url: must be a ws: or wss: URL string without a fragment')

        await page.evaluate((url) => window.make({ url, debug: true, token: 'tok-SECRET-1', chunkBytes: () => 'secret-value', reconnectDelay: 1, onTrace: () => {} }), srv.url)
        await waitEvent(page, 'connOpen')
        let r = await page.evaluate(() => window.outcome(window.wo.execute('add', { p1: 1, p2: 2 })))
        assert.strict.deepEqual(r, { ok: true, value: 3 })
        assert.strict.deepEqual(msgs.map((m) => m[0]), ['warning', 'warning'])
        assert.strict.equal(msgs.filter((m) => /invalid opt\.reconnectDelay: unknown option, ignored/.test(m[1])).length, 1)
        assert.strict.equal(msgs.filter((m) => /invalid opt\.chunkBytes: must be an integer from 16384 to 1048576, using default 524288/.test(m[1])).length, 1)
        assert.strict.equal(msgs.some((m) => /secret/i.test(m[1])), false)

    })

    it('診斷: 給了opt.funLog者, Web Worker內用戶端之設定警告與連線失敗皆交給它, 瀏覽器之console無任何輸出', async function() {

        //對應: README〈設定〉funLog; rulebook R15
        let srv = await serve()
        let msgs = []
        page.on('console', (m) => msgs.push(m.text()))
        await page.evaluate((url) => {
            window.diags = []
            window.log = []
            let WConverwsClientWebworker = window['w-converws-client-webworker']
            let wo = new WConverwsClientWebworker({ url, debug: true, window: 99, reconnection: false, token: 'tok-SECRET-1'.repeat(2000), funLog: (label, safe, detail) => window.diags.push([label, safe, String(detail && detail.message)]) })
            wo.on('error', (msg) => window.log.push({ name: 'error', args: [msg] }))
        }, srv.url)
        await waitEvent(page, 'error')
        let diags = await page.evaluate(() => window.diags)
        assert.strict.equal(diags.length >= 2, true)
        assert.strict.equal(diags[0][1].key, 'window')
        assert.strict.equal(/invalid opt\.window: must be /.test(diags[0][0]), true)
        assert.strict.equal(JSON.stringify(diags).includes('tok-SECRET'), false)
        assert.strict.deepEqual(msgs, [])

    })

    it('舊用法: 給opt.getToken即拋錯; 給已移除之opt.strSplitLength則發error且呼叫以同一訊息失敗', async function() {

        //對應: README〈Upgrade Notes〉
        let srv = await serve()
        let thrown = await page.evaluate(() => {
            try {
                window.make({ getToken: () => 'x' })
                return null
            }
            catch (err) {
                return err.message
            }
        })
        assert.strict.equal(thrown, 'invalid opt.getToken: must not be given, use opt.token and setToken()')

        await make({ url: srv.url, strSplitLength: 1000 })
        await waitEvent(page, 'error')
        let msg = 'invalid opt.strSplitLength: removed, use opt.chunkBytes'
        assert.strict.deepEqual((await pageLog()).find((e) => e.name === 'error').args, [msg])
        let r = await page.evaluate(() => window.outcome(window.wo.execute('add', {})))
        assert.strict.deepEqual(r, { ok: false, err: msg })

    })

})
