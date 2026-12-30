// Liste les temps de beat (frontes montantes de la feature wasm `beat`) autour d'une cible.
//   node scratch/beats_near.mjs <wav> <t0> <t1>
import { readFileSync } from 'node:fs'
const [file, a, b] = process.argv.slice(2)
const T0 = parseFloat(a), T1 = parseFloat(b)
const FPS = 60

function readWav(f) {
  const buf = readFileSync(f)
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  let off = 12, fmt = null, data = null
  while (off + 8 <= buf.length) {
    const id = String.fromCharCode(buf[off], buf[off + 1], buf[off + 2], buf[off + 3])
    const size = dv.getUint32(off + 4, true)
    if (id === 'fmt ') fmt = { channels: dv.getUint16(off + 10, true), sampleRate: dv.getUint32(off + 12, true), bits: dv.getUint16(off + 22, true), format: dv.getUint16(off + 8, true) }
    else if (id === 'data') data = { off: off + 8, size }
    off += 8 + size + (size & 1)
  }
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

const wasm = (await WebAssembly.instantiate(readFileSync(new URL('../public/dsp.wasm', import.meta.url)))).instance.exports
wasm.__wasm_call_ctors?.()
const inPtr = wasm.blood_alloc(4096 * 4, 16) >>> 0
const outPtr = wasm.blood_alloc(8 * 4, 16) >>> 0
const wav = readWav(file)
const sr = wav.sr
const nF = Math.floor(wav.pcm.length / sr * FPS)
const handle = wasm.ar_new(sr)
const hop = sr / FPS
let cursor = 0, acc = 0, prev = 0
const beats = []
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
  const v = new Float32Array(wasm.memory.buffer, outPtr, 7)
  const t = f / FPS
  if (t >= T0 && t <= T1 && v[4] > 0.5 && prev <= 0.5) beats.push([t, v[4], v[1]])
  prev = v[4]
}
console.log(beats.map(([t, bt, bass]) => `${t.toFixed(3)}s beat ${bt.toFixed(2)} bass ${bass.toFixed(2)}`).join('\n'))
