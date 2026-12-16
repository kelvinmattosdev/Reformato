const levels = new Map([['low', 15], ['medium', 35], ['high', 55], ['extreme', 75]])
const units = new Map([['KB', 1000n], ['MB', 1000000n], ['GB', 1000000000n]])

// Trabalhar em milionésimos inteiros: mesmo em limites fracionários, truncar só no fim.
function byteLimit(bytes, spec) {
  const invalid = () => { throw new Error('Valor de compressão inválido.') }
  if (!Number.isSafeInteger(bytes) || bytes < 1 || !spec) invalid()
  const { mode, value, unit } = spec
  const original = BigInt(bytes)
  if (mode === 'level' && levels.has(value)) return Number(original * BigInt(100 - levels.get(value)) / 100n)
  if (typeof value !== 'string' || !/^\d{1,16}([.,]\d{1,6})?$/.test(value)) invalid()
  const [integer, fraction = ''] = value.split(/[.,]/)
  const n = BigInt(integer + fraction.padEnd(6, '0'))
  if (!n) invalid()
  if (mode === 'percent' && n < 100000000n) return Number(original * (100000000n - n) / 100000000n)
  if (mode !== 'size' || !units.has(unit)) invalid()
  const limit = n * units.get(unit) / 1000000n
  if (limit > BigInt(Number.MAX_SAFE_INTEGER)) invalid()
  return Number(limit)
}

const { mkdtemp, stat, rm } = require('node:fs/promises')
const path = require('node:path')
const { openImage, sourceFormat, saveWithoutOverwrite } = require('./conversion.cjs')
const media = require('../shared/media-formats.json')

const images = ['png', 'jpg', 'jpeg', 'webp', 'avif', 'tiff', 'tif', 'gif']
const videos = ['mp4', 'mov', 'mkv', 'm4v']
function compressionFormats(source) {
  if (Object.hasOwn(media.video, source)) return videos
  return images.includes(source) || source === 'bmp' ? images : []
}

function compressionTarget(source) {
  const targets = compressionFormats(source)
  return targets.includes(source) ? source : targets[0]
}

function unreachable() {
  throw Object.assign(new Error('Limite de tamanho inviável.'), { code: 'LIMIT_UNREACHABLE' })
}

function encode(frame, target, quality) {
  switch (target) {
    case 'jpg': case 'jpeg': return frame.flatten({background:'#fff'}).jpeg({quality})
    case 'webp': return frame.webp({quality, effort: 1})
    case 'avif': return frame.avif({quality, effort: 1})
    case 'png': return frame.png({compressionLevel: 4})
    case 'gif': return frame.gif({effort: 1, dither: 0})
    case 'tif': case 'tiff': return frame.tiff({compression: 'deflate'})
    default: throw new Error('Formato incompatível.')
  }
}

async function compressImage({input, source, temporary, limit, executable, fast}, target) {
  const { image, metadata } = await openImage(input, source, temporary, executable)
  const variable = ['jpg', 'jpeg', 'webp', 'avif'].includes(target)
  let edge = Math.min(Math.max(metadata.width, metadata.height), target === 'webp' ? 16383 : 65535)
  // Cada tentativa parte da imagem original. Só reduzir dimensões se a qualidade mínima não couber.
  for (let step = 0; step < 7; step++) {
    let best, low = 20, high = 99, smallest = Infinity
    let quality = target === 'avif' ? 65 : 90
    while (low <= high) {
      const file = path.join(temporary, `${quality}.${target}`)
      const frame = image.clone().resize(edge, edge, { fit: 'inside', withoutEnlargement: true })
      const { size } = await encode(frame, target, quality).toFile(file)
      if (size <= limit) {
        if (best) await rm(best)
        best = file
        if (!variable || fast || size >= limit * 0.96) return file
        low = quality + 1
      } else {
        await rm(file)
        smallest = Math.min(size, smallest)
        if (!variable) break
        high = quality - 1
      }
      quality = fast && size > limit
        ? Math.max(low, Math.floor(quality * Math.max(0.25, limit / size)))
        : Math.floor((low + high) / 2)
    }
    if (best) return best
    if (edge <= 16) break
    edge = Math.max(16, Math.floor(edge * Math.min(0.98, 0.98 * Math.sqrt(limit / smallest))))
  }
  unreachable()
}

async function compressFile(input, spec, destination, executable, onProgress, requested) {
  const source = sourceFormat(input)
  const target = requested ?? compressionTarget(path.extname(input).slice(1).toLowerCase()) ?? compressionTarget(source)
  if (!compressionFormats(source).includes(target)) throw new Error('Tipo não suportado.')
  const bytes = (await stat(input)).size
  const limit = byteLimit(bytes, spec)
  if (limit >= bytes) throw Object.assign(new Error('Arquivo dentro do limite.'), { code: 'ALREADY_FITS' })
  if (limit < 1) unreachable()
  const temporary = await mkdtemp(path.join(destination, '.reformato-'))
  try {
    const options = {input, source, temporary, limit, executable, onProgress, target, fast: spec.mode === 'level'}
    const file = videos.includes(target) ? await require('./compress-video.cjs').compressVideo(options) : await compressImage(options, target)
    const outputSize = (await stat(file)).size
    if (!outputSize || outputSize > limit) unreachable()
    const output = await saveWithoutOverwrite(file, destination, `${path.parse(input).name}-comprimido`, target)
    return { output, outputSize }
  } finally {
    await rm(temporary, {recursive:true, force:true, maxRetries:3}).catch(() => {})
  }
}

module.exports = { byteLimit, compressionFormats, compressionTarget, compressFile }
