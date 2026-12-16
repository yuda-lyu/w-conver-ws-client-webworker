import fs from 'fs'
import path from 'path'
import { spawnSync } from 'child_process'


//assertDistUpToDate, 讀dist之測試於開跑前確認版控內之建置產物(dist與srcTemp之合併碼)等於由現行src重產者, 不符即拋錯並指出建置指令
//做法: 於test/_tmp/distCheck-<name>以同一組建置腳本自現行src重產(不寫入版控內之檔), 比對內容; 不依修改時間(git取出之檔時間不可靠)
//比對時去除CR: core.autocrlf下取出之檔為CRLF, 重產者為LF


//建置所需之輸入(相對套件根): package.json供打包之banner取版本
let inputs = [
    'package.json',
    'src/webworker.mjs',
    'src/webcaller.mjs',
    'srcTemp/WConverwsClient.iife.js',
    'node_modules/promise-polyfill/dist/polyfill.min.js',
]
let scripts = [
    'toolg/gMergeWorker.mjs',
    'toolg/gMergeCaller.mjs',
    'toolg/gDistRollupWorker.mjs',
]
let outputs = [
    'srcTemp/WConverwsClient_WebworkerMerge.mjs',
    'srcTemp/WConverwsClient_WebworkerMerge.b64',
    'dist/w-converws-client-webworker.umd.js',
]


function readText(fp) {
    return fs.existsSync(fp) ? fs.readFileSync(fp, 'utf8').replaceAll('\r', '') : null
}


function assertDistUpToDate(name) {
    let fdParent = path.resolve('test/_tmp')
    let fd = path.join(fdParent, `distCheck-${name}`)
    try {

        //inputs
        for (let rel of inputs) {
            let fpTo = path.join(fd, rel)
            fs.mkdirSync(path.dirname(fpTo), { recursive: true })
            fs.copyFileSync(path.resolve(rel), fpTo)
        }

        //build, 腳本以cwd相對路徑讀寫, 故以暫存資料夾為cwd, 模組仍由套件之node_modules解析
        for (let script of scripts) {
            let r = spawnSync(process.execPath, [path.resolve(script)], { cwd: fd, windowsHide: true, encoding: 'utf8', timeout: 120000 })
            if (r.status !== 0) {
                throw new Error(`無法由現行src重產建置產物: ${script} 離開碼=${r.status}, ${String(r.stderr).slice(0, 2000)}`)
            }
        }

        //compare
        let differs = outputs.filter((rel) => readText(path.resolve(rel)) !== readText(path.join(fd, rel)))
        if (differs.length > 0) {
            throw new Error(`建置產物與現行src不符(或缺檔): ${differs.join(', ')}; 請先建置再測試: ${scripts.map((s) => `node ${s}`).join(' && ')}`)
        }

    }
    finally {
        fs.rmSync(fd, { recursive: true, force: true })
        try {
            fs.rmdirSync(fdParent) //空了才移除
        }
        catch (err) {
            //ignore
        }
    }
}


export default assertDistUpToDate
