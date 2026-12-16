const { test } = require('node:test')
const assert = require('node:assert/strict')
const { execFile } = require('node:child_process')
const { mkdtemp, mkdir, readdir, rm, stat } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const path = require('node:path')
const { promisify } = require('node:util')
const ffmpeg = require('ffmpeg-static')
const { compressVideo } = require('../electron/compress-video.cjs')
const { videoInfo } = require('../electron/video-progress.cjs')

const run = (...args) => promisify(execFile)(ffmpeg, args, { timeout: 30_000, windowsHide: true })

async function fixture(t) {
  const folder = await mkdtemp(path.join(process.env.TMPDIR || tmpdir(), 'reformato-compress-video-'))
  t.after(() => rm(folder, { recursive: true, force: true, maxRetries: 4 }))
  const temporary = path.join(folder, 'saída temporária')
  await mkdir(temporary)
  return { folder, temporary }
}

async function inspect(file) {
  const { stderr } = await run('-hide_banner', '-i', file, '-c', 'copy', '-t', '0', '-f', 'null', '-')
  return videoInfo(stderr)
}

async function frames(file) {
  const { stdout } = await run('-v', 'error', '-xerror', '-i', file, '-map', '0:v:0', '-f', 'framehash', '-')
  return stdout.split(/\r?\n/).filter((line) => /^\d+,/.test(line)).length
}

test('comprime MOV em MP4 próximo ao teto e preserva todos os quadros e o áudio', async (t) => {
  const { folder, temporary } = await fixture(t)
  const input = path.join(folder, 'câmera.mov')
  // Áudio termina depois do vídeo: o processo não pode usar -shortest.
  await run('-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=480x270:rate=25:duration=3',
    '-f', 'lavfi', '-i', 'sine=sample_rate=48000:duration=3.4',
    '-c:v', 'libx264', '-threads', '2', '-crf', '10', '-c:a', 'pcm_s16le', input)
  const limit = 130_000
  const initial = await stat(input)
  assert.ok(initial.size > limit)
  const events = []
  const output = await compressVideo({ input, source: 'mov', temporary, limit, executable: ffmpeg,
    onProgress: (event) => events.push(event) })
  assert.equal(path.dirname(output), temporary)
  assert.equal(path.extname(output), '.mp4')
  const { size } = await stat(output)
  assert.ok(size <= limit && size >= limit * 0.8, `saída ${size} bytes, limite ${limit} bytes`)
  t.diagnostic(`MOV: ${size} bytes de um teto de ${limit}`)
  assert.equal((await stat(input)).size, initial.size)
  const sourceInfo = await inspect(input)
  const outputInfo = await inspect(output)
  assert.equal(outputInfo.video, 'h264')
  assert.equal(outputInfo.audio, 'aac')
  assert.ok(Math.abs(outputInfo.duration - sourceInfo.duration) < 0.06, `duração ${outputInfo.duration} s`)
  assert.equal(await frames(output), await frames(input))
  assert.equal(events[0].phase, 'analyzing')
  const starts = events.filter(({ phase, elapsed }) => phase === 'encode' && elapsed === undefined)
  assert.ok(starts.length >= 1 && starts.length <= 4)
  assert.ok(events.every(({ percent }) => percent === undefined || (percent >= 0 && percent < 100)))
  for (const target of ['mov', 'mkv', 'm4v']) {
    const file = await compressVideo({input, source:'mov', target, temporary, limit, executable: ffmpeg, fast:true})
    assert.equal(path.extname(file), '.' + target)
    assert.ok((await stat(file)).size <= limit)
    assert.equal((await inspect(file)).audio, 'aac')
    assert.equal(await frames(file), await frames(input))
  }
})

test('comprime fluxo H.264 sem duração no cabeçalho nem trilha de áudio', async (t) => {
  const { folder, temporary } = await fixture(t)
  const input = path.join(folder, 'gravação.h264')
  await run('-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25:duration=2',
    '-c:v', 'libx264', '-threads', '2', '-qp', '0', '-f', 'h264', input)
  const limit = 34_000
  assert.equal((await inspect(input)).duration, null)
  const output = await compressVideo({ input, source: 'h264', temporary, limit, executable: ffmpeg })
  const { size } = await stat(output)
  assert.ok(size <= limit && size >= limit * 0.8, `saída ${size} bytes, limite ${limit} bytes`)
  const info = await inspect(output)
  t.diagnostic(`H.264 sem áudio: ${size} bytes de um teto de ${limit}`)
  assert.equal(info.audio, undefined)
  assert.ok(Math.abs(info.duration - 2) < 0.06, `duração ${info.duration} s`)
  assert.equal(await frames(output), 50)
})

test('preserva todas as trilhas de áudio e mantém o vídeo decodificável', async (t) => {
  const { folder, temporary } = await fixture(t)
  const input = path.join(folder, 'dois-idiomas.mov')
  await run('-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25:duration=2',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=2.25',
    '-map', '0:v', '-map', '1:a', '-map', '2:a', '-c:v', 'libx264', '-threads', '2', '-crf', '12', '-c:a', 'pcm_s16le', input)
  const output = await compressVideo({ input, source: 'mov', temporary, limit: 80_000, executable: ffmpeg })
  await run('-v', 'error', '-xerror', '-i', output, '-map', '0:v:0', '-map', '0:a:0', '-map', '0:a:1', '-f', 'null', '-')
  assert.ok(Math.abs((await inspect(output)).duration - 2.25) < 0.06)
})

test('recusa um teto impossível sem deixar MP4 parcial ou alterar o original', async (t) => {
  const { folder, temporary } = await fixture(t)
  const input = path.join(folder, 'pequeno.mp4')
  await run('-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=25:duration=0.5',
    '-c:v', 'libx264', '-threads', '2', input)
  const initial = await stat(input)
  await assert.rejects(compressVideo({ input, source: 'mp4', temporary, limit: 120, executable: ffmpeg }),
    { code: 'LIMIT_UNREACHABLE' })
  assert.deepEqual(await readdir(temporary), [])
  assert.equal((await stat(input)).size, initial.size)
})

test('limita a saída ao original mesmo quando o teto solicitado é maior', async (t) => {
  const { folder, temporary } = await fixture(t)
  const input = path.join(folder, 'pequeno.mp4')
  await run('-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25:duration=1.5',
    '-c:v', 'libx264', '-threads', '2', '-crf', '20', input)
  const { size: initialSize } = await stat(input)
  const output = await compressVideo({ input, source: 'mp4', temporary, limit: initialSize * 2, executable: ffmpeg })
  assert.ok((await stat(output)).size < initialSize)
  assert.deepEqual(await readdir(temporary), [path.basename(output)])
})

test('rejeita conteúdo AVI renomeado para MOV pela lista de formatos de entrada', async (t) => {
  const { folder, temporary } = await fixture(t)
  const input = path.join(folder, 'divergente.mov')
  await run('-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=25:duration=0.5',
    '-c:v', 'mpeg4', '-threads', '2', '-f', 'avi', input)
  await assert.rejects(compressVideo({ input, source: 'mov', temporary, limit: 20_000, executable: ffmpeg }),
    { message: 'Não foi possível ler ou comprimir o vídeo.' })
  assert.deepEqual(await readdir(temporary), [])
})
