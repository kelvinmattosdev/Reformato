const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { mkdir, mkdtemp, readFile, rm, stat } = require('node:fs/promises')
const path = require('node:path')
const { _electron } = require('playwright-core')
const sharp = require('sharp')
const ffmpeg = require('ffmpeg-static')

const root = path.resolve(__dirname, '..')

async function smoke() {
  const folder = await mkdtemp(path.join(root, 'node_modules', '.compression-ui-'))
  let app
  try {
    app = await _electron.launch({
      executablePath: require('electron'),
      args: [root, `--user-data-dir=${path.join(folder, 'profile')}`],
      cwd: root,
      timeout: 30000,
    })
    const page = await app.firstWindow()
    page.setDefaultTimeout(7000)
    const pageErrors = []
    page.on('pageerror', (error) => pageErrors.push(error.message))
    const minimum = await app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0]
      const [width, height] = window.getMinimumSize()
      window.setSize(width, height)
      return { width, height }
    })
    const convertMode = page.getByRole('button', { name: 'Converter', exact: true })
    const compressMode = page.getByRole('button', { name: 'Comprimir', exact: true })
    await page.getByRole('heading', { name: 'Conversor de arquivos' }).waitFor()
    await compressMode.focus()
    await page.keyboard.press('Enter')
    assert.equal(await compressMode.getAttribute('aria-pressed'), 'true')
    await page.getByRole('heading', { name: 'Fila de compressão' }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Comprimir arquivos' }).isDisabled(), true)
    await convertMode.click()
    await page.getByRole('heading', { name: 'Fila de conversão' }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Converter arquivos' }).isDisabled(), true)
    if (!process.argv.includes('--modes-only')) {
      const source = Buffer.alloc(480 * 320 * 3)
      let seed = 1
      for (let index = 0; index < source.length; index++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
        source[index] = seed >>> 24
      }
      const raw = { width: 480, height: 320, channels: 3 }
      const png = path.join(folder, 'textura-uma.png')
      const jpeg = path.join(folder, 'textura-duas.jpeg')
      const audio = path.join(folder, 'som.wav')
      const fixture = (args, output) => execFileSync(ffmpeg, ['-v', 'error', ...args, output], { timeout: 15000 })
      fixture(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.1'], audio)
      await Promise.all([
        sharp(source, { raw }).png().toFile(png),
        sharp(source, { raw }).jpeg({ quality: 100 }).toFile(jpeg),
      ])
      await app.evaluate(({ dialog }, files) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files })
      }, [png, jpeg, audio])
      await page.getByRole('button', { name: 'Escolher arquivos' }).click()
      const destination = path.join(folder, 'saidas')
      await mkdir(destination)
      await page.getByRole('textbox', { name: 'Pasta de saída' }).fill(destination)
      await compressMode.click()
      const row = (name) => page.getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) })
      const first = row('textura-uma.png')
      const second = row('textura-duas.jpeg')
      const formatOf = item => item.getByRole('combobox', {name:/^Saída de /})
      assert.equal(await formatOf(first).inputValue(), 'png')
      assert.equal(await formatOf(second).inputValue(), 'jpeg')
      await formatOf(first).selectOption('webp')
      await formatOf(second).selectOption('jpg')
      await row('som.wav').getByText('Compressão indisponível para áudio.', { exact: true }).waitFor()
      const criterion = (item) => item.getByRole('combobox', { name: /^Meta de / })
      const level = first.getByRole('combobox', { name: /^Nível de / })
      assert.deepEqual(await level.locator('option').allTextContents(), ['Baixo (15%)', 'Médio (35%)', 'Alto (55%)', 'Extremo (75%)'])
      await level.selectOption('extreme')
      await criterion(second).selectOption('size')
      await second.getByRole('combobox', { name: /^Unidade de / }).selectOption('KB')
      await second.getByRole('textbox', { name: /^Tamanho final de / }).fill('35,5')
      await criterion(first).selectOption('percent')
      const percent = first.getByRole('textbox', { name: /^Redução de / })
      await percent.fill('100')
      const start = page.getByRole('button', { name: 'Comprimir arquivos' })
      assert.equal(await start.isDisabled(), true)
      assert.equal(await percent.getAttribute('aria-invalid'), 'true')
      await percent.fill('72,5')
      assert.equal(await start.isEnabled(), true)

      for (const [theme, label] of [['light', 'Claro'], ['dark', 'Escuro']]) {
        await page.getByRole('button', { name: 'Configurações' }).click()
        await page.getByRole('button', { name: label, exact: true }).click()
        await page.keyboard.press('Escape')
        await page.waitForFunction((expected) => document.documentElement.dataset.theme === expected, theme)
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
        assert.ok(await start.evaluate((button) => button.getBoundingClientRect().bottom <= innerHeight), `${label}: ação cabe na janela mínima sem rolar`)
        if (process.env.REFORMATO_SCREENSHOTS) {
          await page.screenshot({ path: path.join(process.env.REFORMATO_SCREENSHOTS, `compressao-${theme}.png`), animations: 'disabled' })
        }
      }
      if (!process.argv.includes('--controls-only')) {
        await start.click()
        for (const [item, input, output, format, limit] of [
          [first, png, 'textura-uma-comprimido.webp', 'webp', Math.floor((await stat(png)).size * 0.275)],
          [second, jpeg, 'textura-duas-comprimido.jpg', 'jpeg', 35500],
        ]) {
          await item.getByText(output, { exact: true }).waitFor()
          await item.getByText(/de redução/).waitFor()
          const compressed = path.join(destination, output)
          assert.equal((await sharp(await readFile(compressed)).metadata()).format, format)
          const outputBytes = (await stat(compressed)).size
          const inputBytes = (await stat(input)).size
          assert.ok(outputBytes <= limit && outputBytes < inputBytes)
          const finalSize = item.locator('.compression-result span strong')
          assert.equal(await finalSize.getAttribute('title'), `${outputBytes.toLocaleString('pt-BR')} bytes`)
          const [amount, unit] = (await finalSize.innerText()).split(/\s+/)
          assert.ok(Number(amount.replace(',', '.')) * ({ KB: 1000, MB: 1000000, B: 1 })[unit] <= outputBytes)
          const reduction = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 }).format(100 * (1 - outputBytes / inputBytes))
          await item.getByText(`${reduction}% de redução`, { exact: true }).waitFor()
        }
        if (process.env.REFORMATO_SCREENSHOTS) {
          await page.screenshot({ path: path.join(process.env.REFORMATO_SCREENSHOTS, 'compressao-resultado.png'), animations: 'disabled' })
        }
        await convertMode.click()
        await first.getByRole('combobox', { name: 'Formato de textura-uma.png' }).selectOption('avif')
        await page.getByRole('button', { name: 'Remover som.wav' }).click()
        await page.getByRole('button', { name: 'Remover textura-duas.jpeg' }).click()
        await page.getByRole('button', { name: 'Converter arquivos' }).click()
        await first.getByText('textura-uma.avif', { exact: true }).waitFor()
        assert.equal((await sharp(await readFile(path.join(destination, 'textura-uma.avif'))).metadata()).compression, 'av1')
        await compressMode.click()
        await first.getByText('textura-uma-comprimido.webp', { exact: true }).waitFor()
        console.log('PASS: resultados medidos pelo arquivo gerado e conversão preservada ao alternar modos.')

        const movie = path.join(folder, 'trailer.mov')
        fixture(['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=2', '-f', 'lavfi', '-i',
          'sine=frequency=440:duration=2', '-c:v', 'libx264', '-qp', '10', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-threads', '2'], movie)
        await app.evaluate(({ dialog }, file) => {
          dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
        }, movie)
        await page.getByRole('button', { name: 'Adicionar', exact: true }).click()
        const video = row('trailer.mov')
        assert.equal(await formatOf(video).inputValue(), 'mov')
        await formatOf(video).selectOption('mp4')
        await criterion(video).selectOption('size')
        await video.getByRole('combobox', { name: /^Unidade de / }).selectOption('KB')
        await video.getByRole('textbox', { name: /^Tamanho final de / }).fill('0,001')
        await start.click()
        await video.getByText(/Não foi possível atingir o limite/).waitFor()
        await criterion(video).selectOption('level')
        await video.getByRole('combobox', { name: /^Nível de / }).selectOption('high')
        await start.click()
        const outputVideo = path.join(destination, 'trailer-comprimido.mp4')
        await video.getByText(path.basename(outputVideo), { exact: true }).waitFor({ timeout: 30000 })
        assert.ok((await stat(outputVideo)).size <= Math.floor((await stat(movie)).size * 0.45))
        execFileSync(ffmpeg, ['-v', 'error', '-i', outputVideo, '-map', '0:v:0', '-map', '0:a:0', '-f', 'null', '-'], { timeout: 15000 })
        console.log('PASS: limite inviável sinalizado; nova tentativa por nível gerou MP4 menor com áudio decodificável.')
      }
      console.log('PASS: JPEG e PNG elegíveis; áudio inelegível; níveis, metas individuais, validação e ambos os temas.')
    }
    assert.deepEqual(pageErrors, [])
    console.log(`PASS: modos acessíveis por teclado e ações vazias (${minimum.width} × ${minimum.height}, janela externa).`)
  } finally {
    try {
      if (app) {
        const child = app.process()
        try { await app.close({ timeout: 10000 }) } finally {
          if (child.exitCode === null && child.signalCode === null) child.kill()
        }
      }
    } finally {
      await rm(folder, { recursive: true, force: true, maxRetries: 5 })
    }
  }
}

smoke().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
