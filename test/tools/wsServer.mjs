import WConverwsServer from 'w-conver-ws/src/WConverwsServer.mjs'


//起一個真實之w-conver-ws伺服器(port=0由系統配發, 實際埠取自funLog之'listening'事件), 並提供以事件同步之等待工具
//opt轉交WConverwsServer; onExecute(func, input, pm, ctx)未給時提供add、echo
async function startServer(opt = {}) {
    let { port: portWant = 0, onExecute = null, ...rest } = opt

    let port = null
    let logs = [] //[事件名, ...參數], 依發生序
    let waiters = []

    //record
    function record(name, ...args) {
        logs.push([name, ...args])
        waiters = waiters.filter((w) => !w())
    }

    let wss = new WConverwsServer({
        ...rest,
        port: portWant,
        funLog: (label, safe) => {
            if (label === 'listening') {
                port = safe.port
            }
        },
        onTrace: (e) => record('trace', e),
    })
    let ok = await wss.ready
    if (!ok) {
        throw new Error('server not ready')
    }

    wss.on('execute', (func, input, pm, ctx) => {
        record('execute', func, input, ctx)
        if (onExecute) {
            onExecute(func, input, pm, ctx)
        }
        else if (func === 'add') {
            pm.resolve(input.p1 + input.p2)
        }
        else if (func === 'echo') {
            pm.resolve(input)
        }
        else {
            pm.reject(`unknown func`)
        }
    })
    wss.on('clientPush', (data, ctx) => record('clientPush', data, ctx))
    wss.on('connChange', (ids) => record('connChange', ids))

    //waitLog, 等到符合pred之紀錄出現(已出現者立即回傳); 逾時僅為防懸置上限
    function waitLog(pred, label, timeout = 30000) {
        return new Promise((resolve, reject) => {
            let timer = null
            let check = () => {
                let hit = logs.find((r) => pred(r))
                if (hit === undefined) {
                    return false
                }
                clearTimeout(timer)
                resolve(hit)
                return true
            }
            if (check()) {
                return
            }
            timer = setTimeout(() => {
                reject(new Error(`timeout waiting [${label}], logs=${JSON.stringify(logs.map((r) => r[0]))}`))
            }, timeout)
            waiters.push(check)
        })
    }

    return {
        wss,
        port,
        url: `ws://127.0.0.1:${port}`,
        logs,
        waitLog,
        stop: () => wss.stop(),
    }
}


export default startServer
