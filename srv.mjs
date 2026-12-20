import WConverwsServer from 'w-conver-ws/src/WConverwsServer.mjs'

let opt = {
    port: 8080, //預設只綁定127.0.0.1; 需對外服務者明給host: '0.0.0.0'
    verifyConn: ({ apiType, authorization }) => {
        console.log(`Server: verifyConn`, apiType, authorization)
        return authorization === 'Bearer my-token' //範例用; 實際系統須查驗權杖、使用者啟用與授權
    },
}

//new
let wo = new WConverwsServer(opt)

wo.on('error', function(err) {
    console.log(`Server[port:${opt.port}]: error`, err)
})
wo.on('connChange', function(ids) {
    console.log(`Server[port:${opt.port}]: now clients: ${ids.length}`)
})
wo.on('execute', function(func, input, pm) {
    console.log(`Server[port:${opt.port}]: execute`, func, input)

    if (func === 'add') {
        pm.resolve(input.p1 + input.p2)
    }
    else {
        pm.reject(`unknown func[${func}]`)
    }

})
wo.on('clientPush', function(data, ctx) {
    console.log(`Server[port:${opt.port}]: clientPush`, ctx.mode, data)
})

let ok = await wo.ready
if (ok) {
    console.log(`Server running at: ws://localhost:${opt.port}`)

    //pushAll
    let n = 0
    setInterval(() => {
        n += 1
        let o = {
            text: `server push hi(${n})`,
            data: new Uint8Array([66, 97, 115]), //support Uint8Array data
        }
        wo.pushAll(o)
            .then(function(r) {
                console.log('pushAll', r)
            })
            .catch(function(err) {
                console.log('pushAll failed', err)
            })
    }, 1000)

}

//node srv.mjs
