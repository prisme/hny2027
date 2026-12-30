// Scan de structure pour choisir l'extrait : fenêtres glissantes de 30 s, features wasm (60 i/s),
// énergie par bande, densité de beats et « grid fit » (R) du grave + du flux à un BPM donné.
//   node tools/scan_track.mjs <wav> [--bpm 120.02] [--win 30] [--step 5]
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)
const opt = (n, fb) => { const i = argv.indexOf(n); return i >= 0 ? Number(argv[i + 1]) : fb }
const file = argv.find((a) => a.endsWith('.wav'))
if (!file) { console.error('usage: node tools/scan_track.mjs <wav> [--bpm 120] [--win 30] [--step 5]'); process.exit(1) }
const BPM = opt('--bpm', 120.02)
const WIN = opt('--win', 30)
const STEP = opt('--step', 5)
const FPS = 60

function readWav(f) {
  const b = readFileSync(f)
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength)
  let off = 12, fmt = null, data = null
  while (off + 8 <= b.length) {
    const id = String.fromCharCode(b[off], b[off + 1], b[off + 2], b[off + 3])
    const size = dv.getUint32(off + 4, true)
    if (id === 'fmt ') fmt = { channels: dv.getUint16(off + 10, true), sampleRate: dv.getUint32(off + 12, true), bits: dv.getUint16(off + 22, true), format: dv.getUint16(off + 8, true) }
    else if (id === 'data') data = { off: off + 8, size }
    off += 8 + size + (size & 1)
  }
  if (!fmt || !data || (fmt.format !== 1 && fmt.format !== 0xfffe) || fmt.bits !== 16) throw new Error('WAV 16-bit PCM attendu')
  const step = fmt.channels * 2
  const n = Math.floor(data.size / step)
  const pcm = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    let acc = 0
    for (let c = 0; c < fmt.channels; c++) acc += dv.getInt16(data.off + i * step + c * 2, true)
    pcm[i] = acc / fmt.channels / 32768
  }
  return { sr: fmt.sampleRate, pcm }
}

const wasm = (await WebAssembly.instantiate(readFileSync(path.join(root, 'public', 'dsp.wasm')))).instance.exports
wasm.__wasm_call_ctors?.()
const inPtr = wasm.blood_alloc(4096 * 4, 16) >>> 0
const outPtr = wasm.blood_alloc(8 * 4, 16) >>> 0

const wav = readWav(file)
const sr = wav.sr
const nF = Math.floor((wav.pcm.length / sr) * FPS)
const F = new Float32Array(nF * 7) // level bass mid treble beat flux centroid
{
  const handle = wasm.ar_new(sr)
  const hop = sr / FPS
  let cursor = 0, acc = 0
  for (let f = 0; f < nF; f++) {
    acc += hop
    const adv = Math.floor(acc); acc -= adv
    const take = Math.max(0, Math.min(adv, wav.pcm.length - cursor))
    if (take > 0) {
      new Float32Array(wasm.memory.buffer, inPtr, take).set(wav.pcm.subarray(cursor, cursor + take))
      wasm.ar_push(handle, inPtr, take)
    }
    cursor += take
    wasm.ar_frame(handle, 1 / FPS, outPtr, 7)
    F.set(new Float32Array(wasm.memory.buffer, outPtr, 7), f * 7)
  }
  wasm.ar_reset(handle); wasm.ar_free(handle)
}

function gridR(f0, f1, band) {
  // concentration des montées (onsets) sur la grille du BPM : 1 = tout sur le temps, ~0 = hors grille
  const bps = BPM / 60
  let sx = 0, sy = 0, sw = 0
  for (let f = f0 + 1; f < f1; f++) {
    const w = Math.max(0, F[f * 7 + band] - F[(f - 1) * 7 + band])
    if (w <= 0.012) continue
    const a = 2 * Math.PI * (((f / FPS) * bps) % 1)
    sx += w * Math.cos(a); sy += w * Math.sin(a); sw += w
  }
  return sw ? Math.hypot(sx / sw, sy / sw) : 0
}

const dur = wav.pcm.length / sr
console.log(`scan ${path.basename(file)} · ${dur.toFixed(1)} s · bpm ${BPM} · fenêtres ${WIN} s / pas ${STEP} s`)
console.log('  start   end   level  bass   mid  treb  beats/min  R(bass) R(flux)')
const rows = []
for (let s = 0; s + WIN <= dur + 0.01; s += STEP) {
  const f0 = Math.floor(s * FPS), f1 = Math.min(nF, Math.floor((s + WIN) * FPS))
  const mean = (band) => { let a = 0; for (let f = f0; f < f1; f++) a += F[f * 7 + band]; return a / Math.max(1, f1 - f0) }
  let beats = 0
  for (let f = f0 + 1; f < f1; f++) if (F[f * 7 + 4] > 0.5 && F[(f - 1) * 7 + 4] <= 0.5) beats++
  const row = {
    s, e: s + WIN,
    level: mean(0), bass: mean(1), mid: mean(2), treb: mean(3),
    bpmBeats: beats / WIN * 60,
    rBass: gridR(f0, f1, 1), rFlux: gridR(f0, f1, 5),
  }
  rows.push(row)
  console.log(`${String(s.toFixed(0)).padStart(6)} ${String((s + WIN).toFixed(0)).padStart(5)}   ${row.level.toFixed(2)}  ${row.bass.toFixed(2)}  ${row.mid.toFixed(2)}  ${row.treb.toFixed(2)}   ${row.bpmBeats.toFixed(0).padStart(5)}      ${row.rBass.toFixed(2)}    ${row.rFlux.toFixed(2)}`)
}
// meilleur compromis pour la carte : groove stable et verrouillable, milieu du morceau
rows.sort((a, b) => (b.rBass + 0.5 * b.rFlux + 0.4 * b.bass + 0.3 * b.level) - (a.rBass + 0.5 * a.rFlux + 0.4 * a.bass + 0.3 * a.level))
console.log('\nTOP 5 fenêtres (score = R(bass) + 0.5 R(flux) + 0.4 bass + 0.3 level) :')
for (const r of rows.slice(0, 5)) console.log(`  ${r.s.toFixed(0)}–${r.e.toFixed(0)} s  score ${(r.rBass + 0.5 * r.rFlux + 0.4 * r.bass + 0.3 * r.level).toFixed(2)}  R(bass) ${r.rBass.toFixed(2)}  beats/min ${r.bpmBeats.toFixed(0)}`)
