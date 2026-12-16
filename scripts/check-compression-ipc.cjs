const { _electron } = require('playwright-core')
const { mkdtemp, rm, stat, readFile } = require('node:fs/promises')
const path = require('node:path')
const assert = require('node:assert/strict')
const sharp = require('sharp')

async function check() {
  const dir = await mkdtemp(path.join(require('node:os').tmpdir(), 'reformato-ipc-'))
  let app
  try {
    const input = path.join(dir, 'teste.png')
    await sharp(require('node:crypto').randomBytes(640*480*3), { raw:{width:640,height:480,channels:3} }).png().toFile(input)
    app = await _electron.launch({ args:[`.`, `--user-data-dir=${path.join(dir,'profile')}`], timeout:20000 })
    const page = await app.firstWindow({timeout:15000})
    await page.waitForLoadState()
    await app.evaluate(({dialog}, file) => { dialog.showOpenDialog = async () => ({ canceled:false, filePaths:[file] }) }, input)
    const [file] = await page.evaluate(async () => (await window.reformato.chooseFiles()).files)
    assert.equal(file.compressionTarget, 'png')
    assert.ok(file.compressionFormats.includes('webp'))
    const results = await page.evaluate(async ({id,dir}) => {
      const messages = []
      const off = window.reformato.onProgress(msg => messages.push(msg))
      for (const value of ['0,001','70']) await window.reformato.convert([{id,target:'webp',compression:{mode:'size',unit:'KB',value}}],dir,'automatic')
      off()
      return messages.filter(m => m.state !== 'running')
    }, {id:file.id,dir})
    assert.deepEqual(results.map(m => m.state), ['error','done'])
    const output = path.join(dir, results[1].output)
    assert.equal((await stat(output)).size, results[1].outputSize)
    assert.ok(results[1].outputSize <= 70000)
    assert.equal((await sharp(await readFile(output)).metadata()).format, 'webp')
    console.log('IPC OK:', results[0].error, results[1].outputSize, '/ 70000 bytes')
  } finally {
    await app?.close()
    await rm(dir,{recursive:true,force:true,maxRetries:3})
  }
}
check().catch(error => { console.error(error); process.exitCode = 1 })
