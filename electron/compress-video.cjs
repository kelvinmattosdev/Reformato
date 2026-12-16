const { rm, stat } = require('node:fs/promises')
const path = require('node:path')
const { video: videoFormats } = require('../shared/media-formats.json')
const { runFfmpeg } = require('./conversion.cjs')
const { videoInfo, createProgressParser } = require('./video-progress.cjs')

const attempts = 4
const minVideoRate = 12_000
const mappings = ['-map', '0:V:0', '-map', '0:a?']
const fail = () => 'Não foi possível ler ou comprimir o vídeo.'
const removeCandidate = (output) => rm(output, { force: true, maxRetries: 3 })

function unreachable() {
  return Object.assign(new Error('Não foi possível atingir o tamanho máximo sem cortar o vídeo.'),
    { code: 'LIMIT_UNREACHABLE' })
}

async function measureDuration(inputArgs, executable) {
  const probe = ['-c', 'copy', '-f', 'null', '-']
  const diagnostic = await runFfmpeg([...inputArgs, '-t', '0', ...probe], fail, executable,
    { inspect: true, threads: 1 })
  const { duration: headerDuration } = videoInfo(diagnostic)
  const audioTracks = (diagnostic.split('Stream mapping:')[0]
    .match(/^\s*Stream #0:\d+(?:\[[^\]]+\])?(?:\([^)]+\))?: Audio:/gm) ?? []).length
  if (headerDuration > 0) return { duration: headerDuration, audioTracks }

  // Alguns formatos elementares não informam duração no cabeçalho.
  let duration = 0
  const progress = createProgressParser(undefined, 'analyzing', ({ elapsed }) => {
    if (elapsed > duration) duration = elapsed
  })
  await runFfmpeg([...inputArgs, '-c:a', 'copy', '-f', 'null', '-'], fail, executable, { progress, threads: 1 })
  if (!(duration > 0)) throw new Error('Não foi possível determinar a duração do vídeo.')
  return { duration, audioTracks }
}

function videoFilter(rate) {
  // Com menos bits por quadro, reduzir a resolução antes de quantizar agressivamente.
  // Limitar o lado maior, sem ampliar a imagem nem mudar sua proporção.
  const maxSide = Math.max(160, Math.ceil(Math.sqrt(rate / 1_000) * 40))
  return `pad=ceil(iw/2)*2:ceil(ih/2)*2,scale=w='min(iw,${maxSide})':h='min(ih,${maxSide})':force_original_aspect_ratio=decrease:force_divisible_by=2`
}

async function compressVideo({ input, source, temporary, limit, executable, onProgress, target = 'mp4', fast = false }) {
  const containers = { mp4: 'mp4', m4v: 'mp4', mov: 'mov', mkv: 'matroska' }
  if (!Object.hasOwn(containers, target)) throw new Error('Saída de vídeo incompatível.')
  const inputFormat = Object.hasOwn(videoFormats, source) && videoFormats[source].input
  if (!inputFormat) throw new Error('Compressão não disponível para este formato de vídeo.')
  const ceiling = Math.min(Math.floor(limit), (await stat(input)).size - 1)
  if (!Number.isSafeInteger(ceiling) || ceiling < 512) throw unreachable()
  const inputArgs = [
    ...(Array.isArray(inputFormat) ? ['-format_whitelist', inputFormat.join(',')] : ['-f', inputFormat]),
    '-i', input, ...mappings,
  ]
  onProgress?.({ phase: 'analyzing' })
  const { duration, audioTracks } = await measureDuration(inputArgs, executable)
  const budget = ceiling * 8 / duration
  const audioRate = Math.min(128_000, Math.max(16_000, Math.floor(budget * 0.23 / Math.max(audioTracks, 1))))
  const audioOptions = ['-c:a', 'aac', '-b:a', String(audioRate),
    ...(audioRate < 32_000 ? ['-ac', '1', '-ar', '24000'] : []),
    '-af', 'aformat=sample_fmts=s32:channel_layouts=mono|stereo|5.1|7.1']
  const fixedBytes = Math.min(ceiling * 0.8, 2_048 + (audioRate * audioTracks + 5_000) * duration / 8)
  const aim = ceiling * (fast ? 0.9 : 0.97)
  let videoRate = Math.max(minVideoRate, Math.floor((aim - fixedBytes) * 8 / duration))
  let best
  let lowestOvershoot
  let keep
  const candidates = new Set()

  try {
    for (let attempt = 0; attempt < attempts; attempt++) {
      const output = path.resolve(temporary, `compressao-video-${attempt}.${target}`)
      candidates.add(output)
      const calculatePercent = (percent) => Math.floor((attempt * 100 + percent) / attempts)
      const progress = onProgress && createProgressParser(duration, 'encode', (event) => {
        onProgress({ ...event, phase: 'encode', percent: calculatePercent(event.percent ?? 0) })
      })
      onProgress?.({ phase: 'encode', mode: 'encode', total: duration, percent: calculatePercent(0) })
      await runFfmpeg(['-xerror', ...inputArgs, '-vf', videoFilter(videoRate), '-fps_mode', 'passthrough',
        '-enc_time_base:v', '-1', '-c:v', 'libx264', '-preset', fast ? 'superfast' : 'veryfast', '-pix_fmt', 'yuv420p',
        '-b:v', String(videoRate), ...audioOptions, '-map_metadata', '-1', '-map_chapters', '-1',
        '-threads', fast ? '4' : '2', '-f', containers[target], output], fail, executable, { progress })
      const { size } = await stat(output)
      const observed = { output, size, rate: videoRate }
      if (size > 0 && size <= ceiling) {
        if (!best || size > best.size) {
          if (best) {
            await removeCandidate(best.output)
            candidates.delete(best.output)
          }
          best = observed
        }
      } else if (size > ceiling && (!lowestOvershoot || videoRate < lowestOvershoot.rate)) {
        lowestOvershoot = observed
      }
      if (output !== best?.output) {
        await removeCandidate(output)
        candidates.delete(output)
      }
      if ((fast && best) || best?.size >= ceiling * 0.95) break
      if (lowestOvershoot && best && lowestOvershoot.rate <= best.rate) break

      // Corrigir o bitrate pela medição completa, não pelo tamanho estimado do encoder.
      const ratio = Math.max(0.35, Math.min(2, (aim - fixedBytes) / Math.max(1, size - fixedBytes)))
      let nextRate = Math.floor(videoRate * ratio)
      if (best) nextRate = Math.max(nextRate, Math.floor(best.rate * 1.03))
      if (lowestOvershoot) nextRate = Math.min(nextRate, Math.floor(lowestOvershoot.rate * 0.97))
      nextRate = Math.max(minVideoRate, nextRate)
      if (attempt === attempts - 2 && !best && nextRate > minVideoRate) {
        nextRate = Math.max(minVideoRate, Math.floor(nextRate * 0.8))
      }
      if (nextRate === videoRate) break
      videoRate = nextRate
    }
    if (!best) throw unreachable()
    onProgress?.({ phase: 'finalizing', mode: 'encode', percent: 99, total: duration })
    keep = best.output
    return keep
  } finally {
    await Promise.all([...candidates].filter((output) => output !== keep).map(removeCandidate))
  }
}

module.exports = { compressVideo }
