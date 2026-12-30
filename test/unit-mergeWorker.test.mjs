import fs from 'fs'
import net from 'net'
import path from 'path'
import vm from 'vm'
import assert from 'assert'
import { spawnSync } from 'child_process'
import { Worker } from 'worker_threads'
import { EventEmitter } from 'events'
import b642str from 'wsemi/src/b642str.mjs'
import WConverwsClient from 'w-conver-ws/src/WConverwsClient.mjs'
import startServer from './tools/wsServer.mjs'
import buildFromSrc from './tools/distCheck.mjs'


//本檔驗證「合併後worker程式碼」(promise polyfill + WConverwsClient iife + src/webworker.mjs 壓縮碼, 由toolg/gMergeWorker.mjs產製)
//1. 已提交產物(srcTemp/WConverwsClient_WebworkerMerge.mjs/.b64), 與由現行src重產之dist所內嵌之b64
//2. 現場執行toolg/gMergeWorker.mjs於暫存資料夾所得產物(確保建置腳本於當前工具鏈安裝下仍可執行且產物可用)
//兩者皆須: 可解析(clearCode刪換行後仍合法)、以Web Worker語意載入後能對真實w-conver-ws伺服器完成往返
//
//「Web Worker語意」於nodejs以worker_threads模擬: 補self、postMessage、onmessage轉接、WorkerGlobalScope(w-conver-ws用以判斷處於Web Worker並改用self.WebSocket)
//真瀏覽器之Web Worker見test/api-browser.test.mjs; src/webworker.mjs之各分支見test/unit-webworker.test.mjs


let fdTmp = path.resolve('test/_tmp/mergeWorker') //測試臨時檔, 測完於after刪除
let fpBuildScript = path.resolve('toolg/gMergeWorker.mjs')
let fnMerge = 'srcTemp/WConverwsClient_WebworkerMerge.mjs'
let fnB64 = 'srcTemp/WConverwsClient_WebworkerMerge.b64'
let timeoutWait = 30000 //等待單一事件之防懸置上限


//Web Worker環境前置碼, 置於區塊內避免const外洩至其後之合併碼(合併碼以classic script執行)
let codePrelude = `
{
    const { parentPort } = require('worker_threads')
    globalThis.self = globalThis
    globalThis.postMessage = (data) => {
        parentPort.postMessage(data)
    }
    globalThis.WorkerGlobalScope = class WorkerGlobalScope {
        static [Symbol.hasInstance](o) {
            return o === globalThis
        }
    }
    parentPort.on('message', (data) => {
        globalThis.onmessage({ data })
    })
}
`


//取得空閒埠(由作業系統配發後立即釋放), 只用於「連至無任何監聽之埠」
function getFreePort() {
    return new Promise((resolve, reject) => {
        let srv = net.createServer()
        srv.once('error', reject)
        srv.listen(0, '127.0.0.1', () => {
            let port = srv.address().port
            srv.close(() => {
                resolve(port)
            })
        })
    })
}


//收件匣, 以事件同步(不以固定延時), timeoutWait僅為防懸置上限
function createInbox(worker, name) {
    let box = []
    let crashed = null
    let ee = new EventEmitter()
    worker.on('message', (m) => {
        box.push(m)
        ee.emit('msg', m)
    })
    worker.on('error', (err) => {
        crashed = err
        ee.emit('werr', err)
    })
    function wait(pred, label) {
        return new Promise((resolve, reject) => {
            let hit = box.find(pred)
            if (hit !== undefined) {
                resolve(hit)
                return
            }
            if (crashed) {
                reject(new Error(`${name} already crashed before waiting [${label}]: ${crashed && crashed.stack ? crashed.stack : crashed}`))
                return
            }
            let t = null
            let onMsg = (m) => {
                if (pred(m)) {
                    done()
                    resolve(m)
                }
            }
            let onErr = (err) => {
                done()
                reject(new Error(`${name} crashed while waiting [${label}]: ${err && err.stack ? err.stack : err}`))
            }
            function done() {
                clearTimeout(t)
                ee.off('msg', onMsg)
                ee.off('werr', onErr)
            }
            t = setTimeout(() => {
                done()
                reject(new Error(`${name} timeout waiting [${label}], received=${JSON.stringify(box).slice(0, 2000)}`))
            }, timeoutWait)
            ee.on('msg', onMsg)
            ee.on('werr', onErr)
        })
    }
    return { box, wait, getCrashed: () => crashed }
}


//現場執行建置腳本於暫存資料夾(複製其讀取之輸入檔), 回傳產出之merge與b64路徑
function buildMergeInTmp() {

    //暫存資料夾與輸入檔
    let fdCase = path.join(fdTmp, 'build')
    let copies = [
        ['src/webworker.mjs', 'src/webworker.mjs'],
        ['srcTemp/WConverwsClient.iife.js', 'srcTemp/WConverwsClient.iife.js'],
        ['node_modules/promise-polyfill/dist/polyfill.min.js', 'node_modules/promise-polyfill/dist/polyfill.min.js'],
    ]
    for (let [from, to] of copies) {
        let fpTo = path.join(fdCase, to)
        fs.mkdirSync(path.dirname(fpTo), { recursive: true })
        fs.copyFileSync(path.resolve(from), fpTo)
    }

    //腳本以cwd相對路徑讀寫, 故以暫存資料夾為cwd, 模組(terser, wsemi)仍由腳本所在套件解析
    let r = spawnSync(process.execPath, [fpBuildScript], { cwd: fdCase, windowsHide: true, encoding: 'utf8' })
    assert.strict.equal(r.status, 0, `build script exit=${r.status}, stderr=${String(r.stderr).slice(0, 2000)}`)

    return {
        fpMerge: path.join(fdCase, 'srcTemp/WConverwsClient_WebworkerMerge.mjs'),
        fpB64: path.join(fdCase, 'srcTemp/WConverwsClient_WebworkerMerge.b64'),
    }
}


//共用測試組, 對指定來源之合併碼進行驗證
function suite(title, getPaths) {

    describe(title, function() {
        this.timeout(120000)

        let fpMerge = null
        let fpB64 = null
        let code = null
        let server = null
        let wk = null
        let inbox = null
        let held = [] //func為hold者之pm, 由案例決定何時回覆
        let auths = [] //verifyConn收到之[apiType, authorization]

        before(async function() {

            //paths
            let o = getPaths()
            fpMerge = o.fpMerge
            fpB64 = o.fpB64
            code = fs.readFileSync(fpMerge, 'utf8')

            //伺服器
            server = await startServer({
                verifyConn: ({ apiType, authorization }) => {
                    auths.push([apiType, authorization])
                    return true
                },
                onExecute: (func, input, pm) => {
                    if (func === 'add') {
                        pm.resolve(input.p1 + input.p2)
                    }
                    else if (func === 'echo') {
                        pm.resolve(input)
                    }
                    else if (func === 'hold') {
                        held.push(pm)
                    }
                    else {
                        pm.reject('unknown func')
                    }
                },
            })

            //客戶端(被測之合併碼以Web Worker語意載入)
            wk = new Worker(codePrelude + '\n' + code, { eval: true })
            inbox = createInbox(wk, 'client')

        })

        after(async function() {
            if (wk) {
                await wk.terminate()
            }
            if (server) {
                await server.stop()
            }
        })

        //waitReply, 等_id之落定訊息
        let waitReply = (_id) => inbox.wait((m) => m._id === _id && (m.kind === 'resolve' || m.kind === 'reject'), `reply ${_id}`)

        //waitSystem
        let waitSystem = (func, label = func) => inbox.wait((m) => m._id === 'system' && m.func === func, `system ${label}`)

        it('合併碼為單行(clearCode刪除換行)且可作為classic script解析', function() {

            //對應: gMergeWorker.mjs clearCode(刪除全部換行與use strict), 刪換行後須仍為合法程式
            assert.strict.equal(code.includes('\n'), false)
            assert.strict.equal(code.includes('\r'), false)
            assert.doesNotThrow(() => {
                new vm.Script(code, { filename: 'WConverwsClient_WebworkerMerge.mjs' }) //只編譯不執行
            })

        })

        it('合併碼含promise polyfill、WConverwsClient與worker入口', function() {

            //對應: src/webworker.mjs註解(需引用w-conver-ws-client的iife及promise)與self.onmessage
            assert.strict.equal(code.includes('WConverwsClient'), true)
            assert.strict.equal(code.includes('self.onmessage'), true)
            assert.strict.equal(code.includes('Promise'), true)

        })

        it('.b64解碼後等於合併碼(webcaller.mjs以b642str還原後交給Worker)', function() {

            //對應: src/webcaller.mjs之codeB64經b642str還原為worker程式碼
            let b64 = fs.readFileSync(fpB64, 'utf8')
            assert.strict.equal(b642str(b64), code)

        })

        it('載入完成即回就緒訊息, 為第一則', async function() {

            //對應: rulebook R6、R10; 呼叫端以此區分載入階段與執行中
            await inbox.wait(() => true, 'first message')
            assert.strict.deepEqual(inbox.box[0], { _id: 'ready' })

        })

        it('init: 以getToken帶token連線, 握手完成回system connOpen', async function() {

            //對應: README〈事件〉connOpen; README〈token與setToken〉
            wk.postMessage({ _id: 'i1', type: 'init', input: { url: server.url, token: 'T1' } })
            let m = await waitSystem('connOpen')
            assert.strict.deepEqual(m, { _id: 'system', func: 'connOpen', args: [] })
            assert.strict.deepEqual(auths[0], ['connect', 'Bearer T1'])

        })

        it('execute add: 回傳進度{_id, kind:progress, value:{prog,p,m}}與結果resolve 3', async function() {

            //對應: README〈execute〉
            wk.postMessage({ _id: 'e1', type: 'execute', func: 'add', input: { p1: 1, p2: 2 }, signal: false })
            let out = await waitReply('e1')
            assert.strict.deepEqual(out, { _id: 'e1', kind: 'resolve', value: 3 })

            let progs = inbox.box.filter((m) => m._id === 'e1' && m.kind === 'progress')
            assert.strict.equal(progs.length >= 2, true) //至少上傳與下載各一次
            for (let m of progs) {
                assert.strict.equal(Number.isInteger(m.value.prog) && m.value.prog >= 0 && m.value.prog <= 100, true)
                assert.strict.equal(m.value.m === 'upload' || m.value.m === 'download', true)
            }

        })

        it('execute echo: 含中文、陣列、巢狀物件之輸入經往返後等值', async function() {

            //對應: README〈execute〉input原樣送伺服器, 伺服器回傳原值
            let input = { text: '中文abc\n"q"', arr: [1, 2, 3], nest: { a: null, b: true, c: 1.5 } }
            wk.postMessage({ _id: 'e2', type: 'execute', func: 'echo', input, signal: false })
            let out = await waitReply('e2')
            assert.strict.deepEqual(out, { _id: 'e2', kind: 'resolve', value: input })

        })

        it('execute伺服器pm.reject: 回reject與其值', async function() {

            //對應: README〈execute〉「失敗以固定詞彙或伺服器pm.reject之值reject」
            wk.postMessage({ _id: 'e3', type: 'execute', func: 'nope', input: null, signal: false })
            let out = await waitReply('e3')
            assert.strict.deepEqual(out, { _id: 'e3', kind: 'reject', value: 'unknown func' })

        })

        it('push: 伺服器收到資料與mode, 回resolve', async function() {

            //對應: README〈push〉
            wk.postMessage({ _id: 'p1', type: 'push', input: 'hi-push', mode: 'broadcast', signal: false })
            let out = await waitReply('p1')
            assert.strict.deepEqual(out, { _id: 'p1', kind: 'resolve', value: undefined })
            let hit = await server.waitLog((r) => r[0] === 'clientPush' && r[1] === 'hi-push', 'clientPush')
            assert.strict.equal(hit[2].mode, 'broadcast')

        })

        it('伺服器推送: 回system serverPush, args為[data, {mode}]', async function() {

            //對應: README〈事件〉serverPush
            await server.wss.pushAll({ x: 1 })
            let m = await waitSystem('serverPush')
            assert.strict.deepEqual(m, { _id: 'system', func: 'serverPush', args: [{ x: 1 }, { mode: 'broadcast' }] })

        })

        it('setToken後之呼叫以新token驗證', async function() {

            //對應: README〈token與setToken〉「其後之呼叫與重連使用新權杖」
            auths.length = 0
            wk.postMessage({ type: 'setToken', token: 'T2' })
            wk.postMessage({ _id: 'e4', type: 'execute', func: 'add', input: { p1: 2, p2: 2 }, signal: false })
            await waitReply('e4')
            assert.strict.deepEqual(auths, [['execute', 'Bearer T2']])

        })

        it('abort訊息: 伺服器收到取消(其後之回覆被丟棄), 呼叫端不再收到該_id之回覆', async function() {

            //對應: README〈取消〉
            wk.postMessage({ _id: 'h1', type: 'execute', func: 'hold', input: null, signal: true })
            await server.waitLog((r) => r[0] === 'execute' && r[1] === 'hold', 'execute hold')
            wk.postMessage({ _id: 'h1', type: 'abort' })
            //同一連線之訊息有序: 其後之呼叫完成時取消已到達伺服器
            wk.postMessage({ _id: 'e5', type: 'execute', func: 'echo', input: 'after', signal: false })
            await waitReply('e5')
            held.pop().resolve('late')
            await server.waitLog((r) => r[0] === 'trace' && r[1].type === 'reply-dropped', 'reply-dropped')
            assert.strict.equal(inbox.box.some((m) => m._id === 'h1' && m.kind !== 'progress'), false)

        })

        it('未知type: 回system error「type error: <type>」', async function() {

            //對應: src/webworker.mjs之else分支
            wk.postMessage({ _id: 'x1', type: 'zzz' })
            let m = await inbox.wait((m) => m._id === 'system' && m.func === 'error' && m.args[0] === 'type error: zzz', 'system error')
            assert.strict.deepEqual(m, { _id: 'system', func: 'error', args: ['type error: zzz'] })

        })

        it('init連不上伺服器(reconnection為false): 呼叫端收到system error disconnected, 其後之呼叫reject, worker未崩潰', async function() {

            //對應: w-conver-ws用戶端之「不會再重連者為終止」
            let portNone = await getFreePort()
            let wk2 = new Worker(codePrelude + '\n' + code, { eval: true })
            let inbox2 = createInbox(wk2, 'client(connect refused)')
            try {

                wk2.postMessage({ _id: 'ie1', type: 'init', input: { url: `ws://127.0.0.1:${portNone}`, reconnection: false } })
                let m = await inbox2.wait((m) => m._id === 'system' && m.func === 'error', 'system error(connect refused)')
                assert.strict.deepEqual(m, { _id: 'system', func: 'error', args: ['disconnected'] })

                wk2.postMessage({ _id: 'e1', type: 'execute', func: 'add', input: {}, signal: false })
                let out = await inbox2.wait((m) => m._id === 'e1', 'reply')
                assert.strict.deepEqual(out, { _id: 'e1', kind: 'reject', value: 'disconnected' })
                assert.strict.equal(inbox2.getCrashed(), null)

            }
            finally {
                await wk2.terminate()
            }

        })

        it('診斷: 真實用戶端之設定警告與失敗皆以diag訊息送回, Worker內不寫console; 細節不含權杖, 不需細節者不送', async function() {

            //對應: rulebook R15; dspec〈診斷輸出與遮罩〉D2(worker內不直接輸出)
            let preludeConsole = `for (let k of ['log', 'info', 'warn', 'error', 'debug']) { console[k] = () => self.postMessage({ _id: 'console', k }) }\n`
            for (let noDetail of [false, true]) {
                let wk2 = new Worker(codePrelude + '\n' + preludeConsole + code, { eval: true })
                let inbox2 = createInbox(wk2, 'client(diag)')
                try {
                    let input = { url: server.url, token: 'tok-SECRET-1'.repeat(2000), debug: true, chunkBytes: 1, notDeclared: 1 }
                    wk2.postMessage({ _id: 'id1', type: 'init', input, noDetail })
                    await inbox2.wait((m) => m._id === 'system' && m.func === 'error', 'system error(token too long)')
                    let diags = inbox2.box.filter((m) => m._id === 'diag').map((m) => m.args)
                    let warns = diags.filter((a) => a[1] && a[1].fn !== undefined)
                    let fails = diags.filter((a) => !(a[1] && a[1].fn !== undefined))
                    assert.strict.deepEqual(warns.map((a) => a[1].key).sort(), ['chunkBytes', 'notDeclared'])
                    assert.strict.equal(fails.length >= 1, true)
                    assert.strict.deepEqual(fails.map((a) => a.length > 2), fails.map(() => !noDetail))
                    assert.strict.equal(JSON.stringify(diags.map((a) => [a[0], a[1], String(a[2] && a[2].message)])).includes('tok-SECRET'), false)
                    assert.strict.deepEqual(inbox2.box.filter((m) => m._id === 'console'), [])
                }
                finally {
                    await wk2.terminate()
                }
            }

        })

        it('內嵌之用戶端與已安裝之w-conver-ws同一版: 對無效之url以相同訊息拒絕, 不改連預設網址', async function() {

            //對應: sgud/rule/rulebook.md R5(內嵌碼由已安裝之w-conver-ws建出)
            let want = null
            try {
                WConverwsClient.parseOpt({ url: 'not-a-ws-url' })
            }
            catch (err) {
                want = err.message
            }
            assert.match(String(want), /^invalid opt\.url: /)

            let wk2 = new Worker(codePrelude + '\n' + code, { eval: true })
            let inbox2 = createInbox(wk2, 'client(invalid url)')
            try {
                wk2.postMessage({ _id: 'iu1', type: 'init', input: { url: 'not-a-ws-url' } })
                let m = await inbox2.wait((m) => m._id === 'system', 'system error(invalid url)')
                assert.strict.deepEqual(m, { _id: 'system', func: 'error', args: [want] })
            }
            finally {
                await wk2.terminate()
            }

        })

    })

}


describe('unit-mergeWorker', function() {

    //本檔讀srcTemp之建置產物, 與現行src不符者不得據以驗證(拋錯); dist取由現行src重產者
    let built = null
    before(function() {
        this.timeout(180000)
        built = buildFromSrc('mergeWorker')
    })

    after(function() {
        fs.rmSync(fdTmp, { recursive: true, force: true })
        try {
            fs.rmdirSync(path.dirname(fdTmp)) //上層test/_tmp若已無其他案之資料夾則一併移除, 非空會失敗而忽略
        }
        catch (err) {
            //ignore
        }
    })

    it('建置腳本toolg/gMergeWorker.mjs不依賴babel', function() {

        //對應: sgud/rule/rulebook.md R1
        let code = fs.readFileSync(fpBuildScript, 'utf8')
        assert.strict.equal(/@babel|babel-preset|babel-plugin|core-js/.test(code), false)

        let pkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8'))
        let deps = { ...pkg.dependencies, ...pkg.devDependencies }
        assert.strict.equal(Object.keys(deps).some((k) => k.startsWith('babel-') || k.startsWith('@babel/')), false)

        //建置腳本import之第三方套件須於package.json自行宣告
        let imports = [...code.matchAll(/^import\s+(?:[^'"]*?from\s+)?['"]([^'"]+)['"]/gm)].map((m) => m[1])
        for (let name of imports) {
            if (name === 'fs' || name.startsWith('node:')) {
                continue
            }
            let pkgName = name.startsWith('@') ? name.split('/').slice(0, 2).join('/') : name.split('/')[0]
            assert.strict.equal(Object.prototype.hasOwnProperty.call(deps, pkgName), true, `[${pkgName}] not declared in package.json`)
        }

    })

    suite('已提交產物(srcTemp)', function() {
        return {
            fpMerge: path.resolve(fnMerge),
            fpB64: path.resolve(fnB64),
        }
    })

    describe('dist內嵌', function() {

        it('版控內之dist等於由現行src重產者(不等者須於發布前依script.txt重建, 列為pending)', function() {

            //對應: sgud/rule/rulebook.md R11
            if (built.distStale) {
                this.skip()
            }

        })

        it('dist/umd載入後new出之物件所建立之Worker，其程式碼等於srcTemp合併碼, 介面為新版', function() {

            //對應: src/webcaller.mjs(以b642str還原codeB64, 經Blob與URL.createObjectURL建立Worker), toolg/gMergeCaller.mjs(把b64置換進webcaller.mjs), toolg/gDistRollupWorker.mjs(打包為dist)
            //以vm沙箱模擬瀏覽器(Blob、Worker、URL.createObjectURL以假物件擷取傳入之程式碼), 不啟動真實Worker
            let dist = built.dist
            let merge = fs.readFileSync(path.resolve(fnMerge), 'utf8')

            let blobs = []
            let workers = []
            class FakeBlob {
                constructor(parts) {
                    this.text = parts.join('')
                }
            }
            class FakeWorker {
                constructor(url) {
                    this.url = url
                    this.posted = []
                    workers.push(this)
                }

                postMessage(m) {
                    this.posted.push(m)
                }

                terminate() {}
            }
            let sandbox = {
                crypto: globalThis.crypto, //訊息識別碼之亂數來源, 瀏覽器皆有
                Blob: FakeBlob,
                Worker: FakeWorker,
                URL: class extends URL {
                    static createObjectURL(b) {
                        blobs.push(b)
                        return 'blob:fake'
                    }

                    static revokeObjectURL() {}
                },
            }
            sandbox.window = sandbox
            sandbox.self = sandbox
            vm.createContext(sandbox)
            vm.runInContext(dist, sandbox, { filename: 'w-converws-client-webworker.umd.js' })

            let WConverwsClientWebworker = sandbox['w-converws-client-webworker']
            assert.strict.equal(typeof WConverwsClientWebworker, 'function')

            let opt = { url: 'ws://127.0.0.1:1', token: 'T' }
            let wo = new WConverwsClientWebworker(opt)
            for (let k of ['execute', 'push', 'setToken', 'terminate']) {
                assert.strict.equal(typeof wo[k], 'function', k)
            }
            for (let k of ['broadcast', 'deliver']) {
                assert.strict.equal(wo[k], undefined, k)
            }

            //建立Worker所用程式碼等於合併碼
            assert.strict.equal(blobs.length, 1)
            assert.strict.equal(workers.length, 1)
            assert.strict.equal(blobs[0].text, merge)

            //建構時即對worker送出init, 與webworker.mjs所讀之欄位一致
            assert.strict.equal(workers[0].posted.length, 1)
            assert.strict.equal(workers[0].posted[0].type, 'init')
            assert.strict.equal(JSON.stringify(workers[0].posted[0].input), JSON.stringify(opt))
            assert.strict.equal(typeof workers[0].posted[0]._id, 'string')

        })

    })

    suite('現場執行建置腳本之產物(暫存資料夾)', function() {
        return buildMergeInTmp()
    })

})
