const test = require('node:test')
const assert = require('node:assert/strict')
const { mkdtemp, rm, stat, readdir, readFile } = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const sharp = require('sharp')
const compression = require('../electron/compression.cjs')

test('comprime sem sobrescrever, respeita o teto e descarta tentativas impossíveis', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'compress-'))
  t.after(() => rm(dir, {recursive:true, force:true}))
  const input = path.join(dir, 'foto.jpg')
  await sharp(require('node:crypto').randomBytes(480*360*3), {raw:{width:480,height:360,channels:3}}).jpeg({quality:98}).toFile(input)
  const original = await readFile(input)
  for (const spec of [size('48','KB'), {mode:'percent',value:'95'}, {mode:'level',value:'medium'}]) {
    const { output, outputSize } = await compression.compressFile(input, spec, dir)
    const file = path.join(dir, output)
    assert.equal((await stat(file)).size, outputSize)
    assert.ok(outputSize <= compression.byteLimit(original.length, spec))
    if (spec.mode === 'size') assert.ok(outputSize > 42000)
    assert.equal((await sharp(file).metadata()).format, 'jpeg')
  }
  await assert.rejects(compression.compressFile(input, size('0.001','KB'), dir), {code:'LIMIT_UNREACHABLE'})
  assert.deepEqual(await readFile(input), original)
  assert.equal((await readdir(dir)).length, 4)
})

test('seleção de saída inclui mesmo formato e exclui áudio', () => {
  assert.equal(compression.compressionTarget('jpg'), 'jpg')
  assert.equal(compression.compressionTarget('png'), 'png')
  assert.equal(compression.compressionTarget('jpeg'), 'jpeg')
  assert.equal(compression.compressionTarget('mov'), 'mov')
  assert.equal(compression.compressionTarget('mp4'), 'mp4')
  assert.equal(compression.compressionTarget('mp3'), undefined)
})
const size = (value, unit = 'MB') => ({ mode: 'size', value, unit })

test('mantém PNG com alfa e codifica formatos escolhidos sem trocar apenas o sufixo', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'reformato-formats-'))
  t.after(() => rm(dir, {recursive:true, force:true}))
  const input = path.join(dir, 'arte.png')
  await sharp(require('node:crypto').randomBytes(300*200*4), {raw:{width:300,height:200,channels:4}}).png().toFile(input)
  for (const [target,format] of [[undefined,'png'],['webp','webp'],['jpg','jpeg'],['avif','heif']]) {
    const {output,outputSize} = await compression.compressFile(input,size('60','KB'),dir,undefined,undefined,target)
    const info = await sharp(await readFile(path.join(dir,output))).metadata()
    assert.equal(info.format,format)
    assert.ok(outputSize <= 60000)
    if(format !== 'jpeg') assert.ok(info.hasAlpha)
  }
  await assert.rejects(compression.compressFile(input,size('60','KB'),dir,undefined,undefined,'mp4'))
})

test('teto decimal por arquivo, sem arredondamento para cima', () => {
  const { byteLimit } = compression
  assert.equal(byteLimit(25000000, size('10')), 10000000)
  assert.equal(byteLimit(25000000, size('0,010001','GB')), 10001000)
  assert.equal(byteLimit(25000000, size('1.001999','KB')), 1001)
  assert.equal(byteLimit(1001, { mode:'percent', value:'33,33' }), 667)
  for (const [value, expected] of Object.entries({ low:850, medium:650, high:450, extreme:250 })) {
    assert.equal(byteLimit(1001, { mode:'level', value }), expected)
  }
  for (const spec of [size('-2'),size('1e3'),size('10','TB'),size('0'),size('1.2345678'),{mode:'level',value:'constructor'},{mode:'percent',value:'100'},null]) {
    assert.throws(() => byteLimit(25000000, spec))
  }
})
