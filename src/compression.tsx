import { ChevronDown } from 'lucide-react'
import type { Compression, CompressionLevel, CompressionUnit, ImportedFile } from './desktop'

const number = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 })
const levels: Record<CompressionLevel, string> = {
  low: 'Baixo (15%)', medium: 'Médio (35%)', high: 'Alto (55%)', extreme: 'Extremo (75%)',
}
const units = { KB: 1000, MB: 1_000_000, GB: 1_000_000_000 } satisfies Record<CompressionUnit, number>
const presets = {
  level: { mode: 'level', value: 'medium' },
  percent: { mode: 'percent', value: '35' },
  size: { mode: 'size', value: '', unit: 'MB' },
} satisfies Record<Compression['mode'], Compression>
export const defaultCompression: Compression = presets.level

export function compressionError(spec: Compression, original: number) {
  if (spec.mode === 'level') return ''
  const value = /^([0-9]{1,16})(?:[.,]([0-9]{1,6}))?$/.exec(spec.value)
  const scaled = value ? BigInt(value[1] + (value[2] ?? '').padEnd(6, '0')) : 0n
  if (spec.mode === 'percent') return scaled > 0n && scaled < 100_000_000n ? '' : 'Digite uma redução maior que 0% e menor que 100% (até 6 casas decimais).'
  const bytes = scaled * BigInt(units[spec.unit]) / 1_000_000n
  if (bytes < 1n) return 'Digite um tamanho de pelo menos 1 byte (até 6 casas decimais).'
  if (bytes >= BigInt(original)) return 'Informe um tamanho menor que o original.'
  return ''
}

export function compressionSize(bytes: number) {
  for (const unit of ['GB', 'MB', 'KB'] as const) {
    if (bytes >= units[unit]) {
      const hundredths = BigInt(bytes) * 100n / BigInt(units[unit])
      return `${(Number(hundredths) / 100).toLocaleString('pt-BR')}\u00a0${unit}`
    }
  }
  return `${number.format(bytes)}\u00a0B`
}

export function CompressionResult({ original, final }: { original: number; final: number }) {
  const reduction = 100 * (1 - final / original)
  const label = reduction > 0 && reduction < 0.05 ? 'Menos de 0,1' : number.format(reduction)
  return <div className="compression-result" role="status">
    <span>Original: {compressionSize(original)}</span>
    <span>Final: <strong title={`${final.toLocaleString('pt-BR')} bytes`}>{compressionSize(final)}</strong></span>
    <strong className="compression-saving">{label}% de redução</strong>
  </div>
}

export function CompressionControls({ file, spec, disabled, error, onChange }: {
  file: ImportedFile; spec: Compression; disabled: boolean; error: string; onChange: (spec: Compression) => void
}) {
  const amountId = `compression-value-${file.id}`
  const errorId = `compression-error-${file.id}`
  const percent = spec.mode === 'percent'
  return <div className="compression-controls">
    <span className="select-wrap compression-kind">
      <select aria-label={`Meta de ${file.name}`} value={spec.mode} disabled={disabled}
        onChange={(event) => onChange(presets[event.target.value as Compression['mode']])}>
        <option value="level">Por nível</option>
        <option value="percent">Reduzir %</option>
        <option value="size">Tamanho final</option>
      </select>
      <ChevronDown size={13} aria-hidden="true" />
    </span>
    {spec.mode === 'level' ? <span className="select-wrap">
      <select aria-label={`Nível de ${file.name}`} value={spec.value} disabled={disabled}
        onChange={(event) => onChange({ mode: 'level', value: event.target.value as CompressionLevel })}>
        {Object.entries(levels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      <ChevronDown size={13} aria-hidden="true" />
    </span> : <div className="compression-amount">
      <input type="text" id={amountId} name={amountId} inputMode="decimal" autoComplete="off" spellCheck={false}
        aria-label={`${percent ? 'Redução' : 'Tamanho final'} de ${file.name}`}
        aria-invalid={!!error} aria-describedby={error ? errorId : undefined}
        placeholder={percent ? 'Ex.: 35' : 'Ex.: 1,5'} value={spec.value} disabled={disabled}
        onChange={(event) => onChange({ ...spec, value: event.target.value })} />
      {spec.mode === 'percent' ? <span aria-hidden="true">%</span> : <span className="select-wrap">
        <select aria-label={`Unidade de ${file.name}`} disabled={disabled} value={spec.unit}
          onChange={(event) => onChange({ ...spec, unit: event.target.value as CompressionUnit })}>
          {Object.keys(units).map((unit) => <option key={unit}>{unit}</option>)}
        </select>
        <ChevronDown size={13} aria-hidden="true" />
      </span>}
    </div>}
    {error && <p className="compression-error" id={errorId} role="status">{error}</p>}
  </div>
}