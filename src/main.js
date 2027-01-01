// hny2027 — carte de vœux WebGPU. Moteur repris d'INKDROP (WebGPU brut, analyseur Blood wasm,
// tempo tracker, uniform Frame/Params) + ultra-text (DOM -> atlas SDF -> masques) + particules
// (compute WGSL) + une passe d'impression tramée (bayer8 + ign, encres plates).
import './style.css'
import '@fontsource/anton/latin-400.css'
import { DomText } from 'ultra-text/vanilla'
import commonWgsl from './shaders/common.wgsl?raw'
import maskWgsl from './shaders/mask.wgsl?raw'
import printWgsl from './shaders/print.wgsl?raw'
import seedWgsl from './shaders/seed.wgsl?raw'
import updateWgsl from './shaders/update.wgsl?raw'
import dotsWgsl from './shaders/dots.wgsl?raw'
import reserveWgsl from './shaders/reserve.wgsl?raw'
import { createAudio } from './audio.js'

const MASK_W = 1024
const MASK_H = 1706
const MAX_PARTS = 300000
const PARTICLE_BYTES = 48 // 4 x vec2 + vec4 = 48 octets
const PROMPT_W = 0.60 // prompt avant le play : « HNY » en titre, « merry singularity » en sous-titre
const PROMPT_Y = 0.425
const SUB_W = 0.37
const SUB_Y = 0.545
const TITLE_Y = 0.40 // centre vertical de l'année dans la carte (UV, y vers le bas)
const TITLE_W = 0.88 // largeur de l'année (fraction de la largeur de la carte)

const canvas = document.getElementById('stage')
const cap26El = document.getElementById('cap26')
const cap27El = document.getElementById('cap27')
const openBtn = document.getElementById('open')
const loaderEl = document.getElementById('loader')
const showLoader = (on) => { if (loaderEl) loaderEl.classList.toggle('gone', !on) }
const bannerEl = document.getElementById('banner')

const status = {
  stage: 'boot',
  error: null,
  frames: 0,
  fps: 0,
  state: 'idle',
  trans: 0,
  features: {},
  tempo: {},
  bpm: 0,
  locked: false,
  cols: 0,
  rows: 0,
  glyphs: [0, 0],
  gpu: null,
  audio: null,
  transDur: 0,
  size: '',
}
window.__hny = status

const qs = new URLSearchParams(location.search)
const DEBUG_STATE = qs.get('debugState') // 'hold' | 'trans' : fige l'état pour les captures
const DEBUG_P = Math.min(1, Math.max(0, parseFloat(qs.get('p') ?? '0.5')))
const SIM = qs.get('sim') === '1'
const TILT_DEBUG = qs.get('tilt') ? qs.get('tilt').split(',').map(Number) : null
const DEBUG_MASK = qs.get('debug')

const audio = createAudio()
window.__hnyAudio = audio // debug (getters audio : state(), tempo(), info…)

function banner(msg) {
  bannerEl.textContent = msg || ''
  bannerEl.classList.toggle('show', !!msg)
}

/* ---------------------------------------------------------------- palette */
const THEMES = {
  light: { paper: [244, 237, 228], ink: [10, 10, 10] },
  dark: { paper: [10, 10, 10], ink: [244, 237, 228] },
}
// Couleurs par morceau (manifeste) : encre d'accent + surcharges éventuelles du papier / de
// l'encre, thème clair et « blood ». Tout est écrit en variables CSS ET relu par les shaders.
let accentRgb = [220, 31, 58]
// « calme » du champ par morceau (manifeste) : 1 = réglage nominal, plus bas = encre plus posée
// (dérive du champ ralentie, réponse à la basse / au pulse adoucie, mouvement de typo réduit)
let calm = 1
// porte de silence : niveau lissé -> 0 quand il n'y a plus de signal (silence, micro au repos).
// Sans signal, la scène se pose : plus d'ondes de beat, pulses et typo au ralenti, champ apaisé.
let quiet = 1
let emberRgb = [255, 66, 84]
const palette = { light: { paper: null, ink: null }, dark: { paper: null, ink: null } }
const ACCENT_Q = qs.get('accent') // ?accent=0c50ff pour essayer une couleur sans rebuild
const hexToRgb = (hex) => {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(String(hex || '').trim())
  return m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) : null
}
const rgbHex = (rgb) => '#' + rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')
function setAccent(hex) {
  const rgb = hexToRgb(hex)
  if (!rgb) return
  accentRgb = rgb
  emberRgb = rgb.map((v) => Math.round(v + (255 - v) * 0.3))
  applyColors()
}
function setPalette(p) {
  palette.light.paper = hexToRgb(p.paper)
  palette.light.ink = hexToRgb(p.ink)
  palette.dark.paper = hexToRgb(p.darkPaper)
  palette.dark.ink = hexToRgb(p.darkInk)
  applyColors()
}
function applyColors() {
  const t = theme()
  const root = document.documentElement.style
  root.setProperty('--paper', rgbHex(t.paper))
  root.setProperty('--ink', rgbHex(t.ink))
  root.setProperty('--muted', `rgba(${t.ink.join(', ')}, 0.56)`)
  root.setProperty('--hot', rgbHex(accentRgb))
  root.setProperty('--ember', rgbHex(emberRgb))
  document.querySelectorAll('meta[name="theme-color"]').forEach((el) => {
    el.content = rgbHex(t.paper)
  })
  if (device) updateDotsUniform()
}
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)')
// mode clair / sombre : par défaut on suit le système ; le bouton en haut à droite (ou ?theme=)
// force l'un des deux (data-theme sur <html> → variables CSS + palette WebGPU).
let themePref = (qs.get('theme') === 'light' || qs.get('theme') === 'dark') ? qs.get('theme') : null // null = suit le système
const themeName = () => themePref || (darkQuery.matches ? 'dark' : 'light')
const theme = () => {
  const name = themeName()
  const base = THEMES[name]
  const o = palette[name]
  return { paper: o.paper || base.paper, ink: o.ink || base.ink, hot: accentRgb }
}
const modeBtn = document.getElementById('mode')
const routeBox = document.getElementById('routeBox')
const routeSel = document.getElementById('route')
function applyTheme() {
  const name = themeName()
  document.documentElement.dataset.theme = name
  if (modeBtn) {
    modeBtn.querySelector('.mlabel').textContent = name
    modeBtn.setAttribute('aria-label', name === 'dark' ? 'Passer en mode clair' : 'Passer en mode sombre')
  }
  if (device) applyColors() // meta theme-color + variables + palette WebGPU (thème et morceau)
}
// le bouton light/dark n'est visible que hors lecture : au repos (avant le premier tap) et en pause
function syncModeBtn() {
  const show = state === 'idle' || paused
  if (modeBtn) modeBtn.classList.toggle('veil', !show)
  if (routeBox) routeBox.classList.toggle('veil', !show)
}
const toF = (rgb) => rgb.map((v) => v / 255)

/* ---------------------------------------------------------------- état */
let device = null
let context = null
let format = 'bgra8unorm'

let printPipeline, maskPipeline, seedPipeline, updatePipeline, dotsPipeline, reservePipeline
let frameBuf, paramBuf, seedBuf, updateBuf, dotsBuf, partBuf
let maskHead, mask6, mask7, maskPrompt, maskSub, maskRes, partTex = null, resBuf = null
let printBG = null, seedBG = null, updateBG = null, dotsBG = null

let W = 0, H = 0, effDpr = 1, cellPx = 2, cols = 0, rows = 0
let seedNeeded = false
let animT = 0
let lastNow = performance.now()
let state = 'idle' // idle | intro | trans | hold
let stateT = 0
let trans = 0
let transDur = 1.6
let prevBar = 0
let frozen = false
const INTRO_DELAY = 3.0 // secondes de son avant de pouvoir basculer 2026 -> 2027
let transSeeded = false // semis des points du compteur fait pour cette transition
let song = null // morceau de la carte (public/songs/index.json)
// compteur mécanique : fenêtre du dernier chiffre (px du masque 1024×1706, puis UV), hauteur du roulis
let cueT = 0 // cue du morceau (s) : la transition 2026→2027 et l'onde attendent ce point
let cueOpen = false
let promptN = 3 // glyphes du prompt (titre + sous-titre)
let subN = 16
let digitWin = new Float32Array([0, 0, 0, 0])
let digitWinUV = new Float32Array([0, 0, 1, 1])
let rollH = 0.2
const digitCentre = new Float32Array([0.5, 0.4, 0, 0])
let fpsAcc = 0, fpsN = 0, hudAt = 0

const pointer = { x: 0.5, y: 0.5, tx: 0.5, ty: 0.5 }
const frameData = new Float32Array(8)
const paramData = new Float32Array(36)
const seedData = new Float32Array(12)
const updateData = new Float32Array(16)
const dotsData = new Float32Array(16)

/* ---------------------------------------------------------------- GL utils */
async function shaderModule(label, code) {
  const mod = device.createShaderModule({ label, code })
  const info = await mod.getCompilationInfo()
  const errs = info.messages.filter((m) => m.type === 'error')
  if (errs.length) throw new Error('WGSL ' + label + ' : ' + errs.map((m) => `L${m.lineNum}:${m.linePos} ${m.message}`).join(' | '))
  const warns = info.messages.filter((m) => m.type === 'warning')
  if (warns.length) console.warn('WGSL ' + label + ' warnings', warns)
  return mod
}

/* ---------------------------------------------------------------- masques ultra-text */
function buildMaskInputs(text) {
  const g = text.glyphs
  const atlas = text.atlas
  const n = g.count
  const data = new Float32Array(n * 8)
  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity
  for (let i = 0; i < n; i++) {
    const r0 = g.rects[i * 4], r1 = g.rects[i * 4 + 1], r2 = g.rects[i * 4 + 2], r3 = g.rects[i * 4 + 3]
    minx = Math.min(minx, r0); miny = Math.min(miny, r1); maxx = Math.max(maxx, r2); maxy = Math.max(maxy, r3)
    data.set([r0, r1, r2, r3], i * 8)
    data.set([g.uvRects[i * 4] / 65535, g.uvRects[i * 4 + 1] / 65535, g.uvRects[i * 4 + 2] / 65535, g.uvRects[i * 4 + 3] / 65535], i * 8 + 4)
  }
  return { data, n, minx, miny, maxx, maxy, atlas }
}

// Sous-ensemble de glyphes d'une capture (ex. « 202 » = glyphes 0..2 ; « 6 » = glyphe 3),
// avec décalage local optionnel pour aligner le « 7 » de t27 sur le repère de t26.
function subsetInputs(inp, indices, shift = [0, 0]) {
  const n = indices.length
  const data = new Float32Array(n * 8)
  indices.forEach((gi, k) => {
    const d = inp.data.subarray(gi * 8, gi * 8 + 8)
    data.set([d[0] + shift[0], d[1] + shift[1], d[2] + shift[0], d[3] + shift[1]], k * 8)
    data.set(d.subarray(4), k * 8 + 4)
  })
  return { data, n, atlas: inp.atlas }
}

const clampSampler = () => device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' })

// Un état de masque par calque de typographie (tête « 202 », « 6 », « 7 ») : buffer d'uniforme
// 128 o (bbox, dst, atl, motion[4]) + bind group. Tous partagent le repère de la capture t26.
const maskTexts = []

function setupMask(key, target, inp, frame, opts = {}) {
  const data = new Float32Array(108)
  const fw = opts.w ?? TITLE_W // largeur du bloc (fraction de la largeur du masque)
  const fy = opts.y ?? TITLE_Y // centre vertical du bloc (fraction de la hauteur)
  data.set([frame.minx, frame.miny, frame.maxx, frame.maxy], 0)
  data.set([MASK_W * 0.5, MASK_H * fy, (fw * MASK_W) / Math.max(frame.maxx - frame.minx, 1e-3), 0], 4)
  data.set([frame.atlas.width, frame.atlas.height, frame.atlas.pxRange, inp.n], 8)
  for (let i = 0; i < 24; i++) data.set([0, 0, 0, 1], 12 + i * 4) // identité
  const ubuf = device.createBuffer({ size: 432, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
  device.queue.writeBuffer(ubuf, 0, data)
  const gbuf = device.createBuffer({ size: Math.max(16, inp.n * 32), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST })
  device.queue.writeBuffer(gbuf, 0, inp.data)
  const bg = device.createBindGroup({
    layout: maskPipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: ubuf } },
      { binding: 1, resource: inp.atlas.gpuTexture.createView() },
      { binding: 2, resource: clampSampler() },
      { binding: 3, resource: { buffer: gbuf } },
    ],
  })
  maskTexts.push({ key, target, ubuf, bg, data })
}

// Relancé à chaque frame : ré-échantillonne les glyphes transformés.
// motions = { head: Float32Array(16), d6: Float32Array(16), d7: Float32Array(16) }.
function encodeMasks(enc, motions) {
  for (const t of maskTexts) {
    t.data.set(motions[t.key], 12)
    device.queue.writeBuffer(t.ubuf, 0, t.data)
  }
  for (const t of maskTexts) {
    const pass = enc.beginRenderPass({
      colorAttachments: [{ view: t.target.createView(), clearValue: { r: 0, g: 0, b: 0, a: 1 }, loadOp: 'clear', storeOp: 'store' }],
    })
    pass.setPipeline(maskPipeline)
    pass.setBindGroup(0, t.bg)
    pass.draw(3)
    pass.end()
  }
}

function renderReserve() {
  const bg = device.createBindGroup({
    layout: reservePipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: resBuf } },
      { binding: 1, resource: maskHead.createView() },
      { binding: 2, resource: mask6.createView() },
      { binding: 3, resource: mask7.createView() },
    ],
  })
  const enc = device.createCommandEncoder()
  const pass = enc.beginRenderPass({
    colorAttachments: [{ view: maskRes.createView(), clearValue: { r: 0, g: 0, b: 0, a: 1 }, loadOp: 'clear', storeOp: 'store' }],
  })
  pass.setPipeline(reservePipeline)
  pass.setBindGroup(0, bg)
  pass.draw(3)
  pass.end()
  device.queue.submit([enc.finish()])
}

/* ---------------------------------------------------------------- taille / grille d'impression */
function syncSize() {
  const dprCap = window.innerWidth <= 760 ? 1.5 : 2
  const dpr = Math.min(window.devicePixelRatio || 1, dprCap)
  const cw = canvas.clientWidth || 1
  const ch = canvas.clientHeight || 1
  const w = Math.max(2, Math.min(1600, Math.round(cw * dpr)))
  const h = Math.max(2, Math.round(ch * dpr))
  if (w === W && h === H) return false
  W = w; H = h
  canvas.width = W; canvas.height = H
  effDpr = W / cw
  cellPx = Math.max(Math.floor(2 * effDpr), 1) // cellule d'impression = 2 px CSS
  cols = Math.floor(W / cellPx)
  rows = Math.floor(H / cellPx)
  if (cols * rows * 2 > MAX_PARTS) {
    const s = Math.sqrt(MAX_PARTS / 2 / (cols * rows))
    cols = Math.max(1, Math.floor(cols * s))
    rows = Math.max(1, Math.floor(rows * s))
  }
  if (partTex) partTex.destroy()
  partTex = device.createTexture({
    label: 'dots',
    size: [W, H],
    format: 'rgba8unorm',
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
  })
  status.cols = cols
  status.rows = rows
  status.size = W + '×' + H + ' · cellule ' + cellPx + ' px · ' + cols + '×' + rows
  rebuildBindGroups()
  seedData.set([cols, rows, cellPx, W / H], 0)
  seedData.set([W, H, 0, 0], 4)
  seedData.set([MASK_W, MASK_H, 0, 0], 8)
  device.queue.writeBuffer(seedBuf, 0, seedData)
  updateDotsUniform()
  seedNeeded = true
  return true
}

function updateDotsUniform() {
  const th = theme()
  dotsData.set([cols, rows, 0, 0], 0)
  dotsData.set([...toF(th.ink), 0], 4)
  dotsData.set([...toF(th.hot), 0], 8)
  dotsData.set(digitWinUV, 12)
  device.queue.writeBuffer(dotsBuf, 0, dotsData)
}

function rebuildBindGroups() {
  printBG = device.createBindGroup({
    layout: printPipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: frameBuf } },
      { binding: 1, resource: { buffer: paramBuf } },
      { binding: 2, resource: maskHead.createView() },
      { binding: 3, resource: mask6.createView() },
      { binding: 4, resource: mask7.createView() },
      { binding: 5, resource: partTex.createView() },
      { binding: 6, resource: maskRes.createView() },
      { binding: 7, resource: clampSampler() },
      { binding: 8, resource: maskPrompt.createView() },
      { binding: 9, resource: maskSub.createView() },
    ],
  })
  seedBG = device.createBindGroup({
    layout: seedPipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: seedBuf } },
      { binding: 1, resource: mask6.createView() },
      { binding: 2, resource: mask7.createView() },
      { binding: 3, resource: { buffer: partBuf } },
    ],
  })
  updateBG = device.createBindGroup({
    layout: updatePipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: updateBuf } },
      { binding: 1, resource: { buffer: partBuf } },
    ],
  })
  dotsBG = device.createBindGroup({
    layout: dotsPipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: dotsBuf } },
      { binding: 1, resource: { buffer: partBuf } },
    ],
  })
}

/* ---------------------------------------------------------------- machine d'état */
function setState(next) {
  state = next
  stateT = animT
  document.body.dataset.state = next
  status.state = next
  syncModeBtn()
}

function beginTrans() {
  transSeeded = false // le semis des points part quand le chiffre est revenu au repos (trans > 0.07)
  const tp = audio.tempo()
  transDur = tp.locked && tp.bpm > 60 ? Math.min(2.4, Math.max(0.9, (120 / tp.bpm) * 2)) : 1.05
  status.transDur = transDur
  setState('trans')
}

function advanceState(f) {
  const elapsed = animT - stateT
  if (state === 'intro') {
    const tp = audio.tempo()
    const beat = f[4] * quiet // silence : pas de bascule sur du bruit de fond
    // on laisse le morceau s'installer : 2 s de plus avant de pouvoir basculer
    const hold = 1.7 + INTRO_DELAY
    let fire = false
    if (cueT > 0) {
      // morceau avec cue : la bascule attend ce point du morceau (pas l'horloge)
      const pos = audio.position()
      status.cuePos = +pos.toFixed(2)
      fire = pos >= cueT
      prevBar = tp.bar
      if (fire) beginTrans()
      return
    }
    if (tp.locked) {
      // frontière de mesure après l'intro (la barre boucle)
      if (tp.bar < prevBar - 0.5 && elapsed > hold - 0.2) fire = true
      if (elapsed > 9.0 + INTRO_DELAY) fire = true // filet de sécurité
    } else {
      // pas encore de tempo verrouillé : on part sur un temps fort (beat), sinon à l'horloge
      if (beat > 0.6 && elapsed > hold) fire = true
      else if (elapsed > 3.2 + INTRO_DELAY) fire = true
    }
    prevBar = tp.bar
    if (fire) beginTrans()
  } else if (state === 'trans') {
    trans = Math.min(1, Math.max(0, elapsed / transDur))
    if (trans >= 1) {
      trans = 1
      setState('hold')
    }
  }
  status.trans = trans
}

let starting = false // démarrage en cours : un seul startSound à la fois (double-tap sur play)
async function startSound() {
  if (state !== 'idle' || starting) return
  starting = true
  setBtnMode('loading')
  try {
    // ensureAudio est synchrone dans sa partie contexte + unlock : appelé dans le geste (iOS).
    // En mode micro, c'est startMic() qui crée le contexte (session audio « play-and-record »).
    const ensure = song && song.mic ? Promise.resolve() : audio.ensureAudio()
    // le morceau de la carte d'abord ; la boucle de démo en secours (hors-ligne, 404…)
    let dur = 0
    if (song && song.mic) {
      // micro : permission + flux en direct (analysé, jamais renvoyé aux enceintes).
      // startMic() est appelé SANS await préalable : getUserMedia doit partir dans le geste (iOS).
      const r = await audio.startMic()
      await ensure
      status.source = 'mic'
      status.songMode = 'mic'
      if (!r || !r.ok) throw new Error('micro indisponible')
    } else if (song && song.stream) {
      // long morceau : streaming <audio> — play() part dans le geste, pas de décodage géant
      const started = audio.playStream(song.file)
      await ensure
      const r = await started
      status.songMode = 'stream'
      if (r.ok) {
        dur = r.dur || 0
        status.source = 'song'
        if (r.dur) status.songDur = Math.round(r.dur * 100) / 100
      } else {
        audio.startDemo()
        status.source = 'demo'
      }
    } else {
      await ensure
      if (song) dur = await audio.playUrl(song.file)
      status.songMode = 'buffer'
      if (!dur) {
        audio.startDemo()
        status.source = 'demo'
      } else {
        status.source = 'song'
        status.songDur = Math.round(dur * 100) / 100
      }
    }
  } catch (err) {
    starting = false
    setBtnMode('prompt')
    if (song && song.mic) {
      const n = (err && err.name) || ''
      status.micError = n + ' · ' + String((err && err.message) || err)
      banner(
        n === 'NotAllowedError' || /refus/i.test(String(err && err.message))
          ? 'Micro refusé (' + (n || 'erreur') + ') : autorise le micro dans aA › Réglages du site (ou Réglages › Safari › Microphone), puis retape play'
          : 'Micro indisponible (' + (n || 'erreur') + ') : ' + ((err && err.message) || err)
      )
    } else banner('Son indisponible : ' + ((err && err.message) || err))
    return
  }
  starting = false
  prevBar = audio.tempo().bar
  setState('intro')
  setBtnMode('playing')
  veilBtn() // pendant la lecture le bouton s'efface (opacité 0) ; un tap sur la scène le révèle
}

/* ---------------------------------------------------------------- mouvement de la typo */
const tilt = { x: 0, y: 0 }
const gyro = { tx: 0, ty: 0, at: -1e9 }
const BEAT_N = 64
const beatRing = new Float32Array(BEAT_N)
const beatTime = new Float32Array(BEAT_N).fill(-1e9)
let beatHead = 0
const snareRing = new Float32Array(BEAT_N)
const snareTime = new Float32Array(BEAT_N).fill(-1e9)
let snareHead = 0
let kickEnv = 0 // impulsion kick (feature beat du wasm)
let snareEnv = 0 // impulsion snare (montée des médiums/aigus)
let prevHi = 0

function smooth01(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

// valeur d'un anneau d'impulsions telle qu'elle était il y a `delay` secondes
// (décale le mouvement de chaque chiffre : la vague se propage de gauche à droite)
function ringLookup(ring, times, head, delay) {
  const want = animT - delay
  for (let k = 0; k < BEAT_N; k++) {
    const i = (head - k + BEAT_N) % BEAT_N
    if (times[i] <= want) return ring[i]
    if (times[i] < want - 1.5) break
  }
  return 0
}
const beatDelayed = (delay) => ringLookup(beatRing, beatTime, beatHead, delay)
const snareDelayed = (delay) => ringLookup(snareRing, snareTime, snareHead, delay)

// Transformations (px du masque 1024×1706, radians, échelle) : 4 glyphes.
// La typo ne bouge QUE sur deux choses : le tilt (gyro/souris, parallaxe) et les transitoires
// kick / snare — plus de boil continu ni de respiration de basse.
//   x = tilt ±9 px + snare ±2,2 px (signe alterné par chiffre)
//   y = tilt ±6 px − rebond kick 6,5 px (retard 35 ms par chiffre, vague gauche -> droite)
//   rot = tilt 0.010 rad + snare 0.005 rad (alterné) ; échelle = 1 + 0.016·kick + 0.006·snare
// Le dernier chiffre passe la main aux particules : son mouvement est annulé pendant la
// transition (amp 1 -> 0 sur trans 0..0.14, retour 0.86..1) ; le « 202 » bouge en continu.
function computeTypoMotion(count = 4, stagger = 0.035) {
  // « 202 » toujours imprimé : amp = 1. Le dernier chiffre (index 3, count = 4 seulement) passe la
  // main aux points : son mouvement est annulé pendant la transition. Le prompt (count = 8)
  // reçoit exactement le même traitement que l'année : tilt, kick, snare (vague par lettre).
  const ampDigit = Math.min(1, (1 - smooth01(0, 0.06, trans)) + smooth01(0.95, 1.0, trans))
  const out = new Float32Array(count * 4)
  for (let i = 0; i < count; i++) {
    const amp = count === 4 && i === 3 ? ampDigit : 1
    const k = beatDelayed(i * stagger)
    const s = snareDelayed(i * stagger * 0.63)
    const sign = i % 2 === 0 ? 1 : -1
    out[i * 4 + 0] = tilt.x * 9 * amp + s * 2.2 * sign * amp
    out[i * 4 + 1] = tilt.y * 6 * amp - k * 6.5 * amp
    out[i * 4 + 2] = tilt.x * 0.010 * amp + s * 0.005 * sign * amp
    out[i * 4 + 3] = 1 + k * 0.016 * amp + s * 0.006 * amp
  }
  return out
}

function initGyro() {
  const D = window.DeviceOrientationEvent
  if (!D) return
  const listen = () => window.addEventListener('deviceorientation', onOrient, true)
  try {
    if (typeof D.requestPermission === 'function') {
      D.requestPermission().then((r) => { if (r === 'granted') listen() }).catch(() => {})
    } else {
      listen()
    }
  } catch (err) {
    console.warn('gyro', err)
  }
}
function onOrient(e) {
  if (e.gamma == null && e.beta == null) return
  const g = Math.max(-28, Math.min(28, e.gamma || 0))
  const b = Math.max(-28, Math.min(28, (e.beta || 0) - 45))
  gyro.tx = g / 28
  gyro.ty = b / 28
  gyro.at = performance.now()
}

/* ---------------------------------------------------------------- pause / reprise */
// Window blur (ou onglet/app caché) : la scène se met en pause — plus de rendu, audio suspendu.
// Au retour : la boucle repart sans rattraper le temps perdu (lastNow recalé) et l'audio reprend.
let paused = false
let rafId = 0
let userPaused = false // pause demandée par le bouton play/pause
let blurredOut = false // fenêtre sans focus / onglet caché
function setPaused(p) {
  if (p === paused) return
  paused = p
  status.paused = p
  syncModeBtn()
  if (p) {
    if (rafId) {
      cancelAnimationFrame(rafId)
      rafId = 0
    }
    audio.suspend()
  } else {
    lastNow = performance.now()
    if (!rafId) rafId = requestAnimationFrame(tick)
    audio.resume()
  }
  if (state !== 'idle') keepAwake(!p) // écran maintenu allumé tant que ça joue
}

/* ---------------------------------------------------------------- écran allumé */
// Screen Wake Lock API quand le navigateur l'expose (Chrome, Safari récent) ; sinon, comme
// Safari iOS ne l'implémente pas partout, une minuscule vidéo muette en boucle (1 px) :
// tant qu'une vidéo joue dans la page, iOS n'éteint pas l'écran. Elle doit démarrer dans
// le geste du tap (play), d'où l'appel depuis le clic.
const keep = { want: false, lock: null, video: null }
function keepVideoEl() {
  if (keep.video) return keep.video
  const v = document.getElementById('keepawake')
  if (v) {
    const sync = () => { status.wake = { want: keep.want, lock: !!keep.lock, video: !v.paused } }
    v.addEventListener('play', sync)
    v.addEventListener('pause', sync)
    keep.video = v
  }
  return keep.video
}
async function acquireWake() {
  if (!keep.want) return
  status.wake = { want: true, lock: false, video: false }
  if ('wakeLock' in navigator && navigator.wakeLock) {
    try {
      if (!keep.lock || keep.lock.released) {
        const lock = await navigator.wakeLock.request('screen')
        keep.lock = lock
        lock.addEventListener('release', () => { if (keep.lock === lock) keep.lock = null })
      }
      status.wake.lock = true
      return
    } catch (err) { /* refusée (batterie faible ?) : on retombe sur la vidéo */ }
  }
  const v = keepVideoEl()
  if (v) { try { await v.play() } catch (err) {} }
}
function keepAwake(on) {
  keep.want = on
  if (on) {
    acquireWake()
  } else {
    if (keep.lock) { keep.lock.release().catch(() => {}); keep.lock = null }
    const v = keepVideoEl()
    if (v && !v.paused) v.pause()
    status.wake = { want: false, lock: false, video: false }
  }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && keep.want) acquireWake() })
function syncPaused() {
  setPaused(userPaused || blurredOut)
}
window.addEventListener('blur', () => {
  blurredOut = true
  syncPaused()
})
window.addEventListener('focus', () => {
  blurredOut = false
  syncPaused()
})
document.addEventListener('visibilitychange', () => {
  blurredOut = document.hidden
  syncPaused()
})

/* ---------------------------------------------------------------- bouton play/pause + révélation */
const openLabel = openBtn.querySelector('.label')
let veiled = false
let veilTimer = 0
function setBtnMode(mode) {
  // 'prompt' (avant le premier tap) | 'playing' | 'paused'
  openLabel.textContent = mode === 'playing' ? 'pause' : mode === 'loading' ? 'loading' : 'play'
  openBtn.classList.toggle('paused', mode === 'paused')
  openBtn.classList.toggle('loading', mode === 'loading')
  openBtn.setAttribute('aria-busy', mode === 'loading' ? 'true' : 'false')
  openBtn.setAttribute('aria-label', mode === 'playing' ? 'Mettre le son en pause' : mode === 'loading' ? 'Chargement du son' : 'Lancer le son')
}
function veilBtn() {
  clearTimeout(veilTimer)
  veilTimer = 0
  veiled = true
  openBtn.classList.add('veil')
}
function revealBtn(autoHide = true) {
  clearTimeout(veilTimer)
  veilTimer = 0
  veiled = false
  openBtn.classList.remove('veil')
  if (autoHide && !userPaused && state !== 'idle') {
    veilTimer = setTimeout(() => {
      if (!userPaused && !paused) veilBtn()
    }, 2600)
  }
}
function togglePlayPause() {
  userPaused = !userPaused
  status.userPaused = userPaused
  if (userPaused) {
    setBtnMode('paused')
    revealBtn(false) // en pause le bouton reste visible
  } else {
    setBtnMode('playing')
    revealBtn(true) // reprise : il se ré-efface après 2,6 s
  }
  syncPaused()
}

/* ---------------------------------------------------------------- boucle */
function tick(now) {
  rafId = 0
  if (paused) return
  rafId = requestAnimationFrame(tick)
  const dt = Math.min(0.1, Math.max(0.001, (now - lastNow) / 1000))
  lastNow = now
  animT += dt
  try {
    syncSize()

    // ---- audio : features + tempo (ou valeurs simulées pour les tests visuels)
    const feats = audio.frame(dt, now)
    let tp = audio.tempo()
    let f = feats
    if (SIM) {
      const ph = (animT * 2) % 1
      const kick = Math.pow(1 - ph, 5)
      f = SIM_F
      SIM_F[0] = 0.55 + 0.25 * Math.sin(animT * 1.7)
      SIM_F[1] = 0.35 + 0.45 * kick + 0.12 * Math.sin(animT * 0.6)
      SIM_F[2] = 0.42 + 0.20 * Math.sin(animT * 2.3)
      SIM_F[3] = 0.22 + 0.14 * Math.sin(animT * 5.1)
      SIM_F[4] = kick
      SIM_F[5] = 0.3
      SIM_F[6] = 0.4 + 0.1 * Math.sin(animT)
      tp = { tempo: 1, phase: ph, bar: (animT * 0.5) % 1, locked: true, bpm: 120 }
    }
    // porte de silence : attaque rapide quand le son revient, retombée douce quand il s'en va
    const quietTgt = smooth01(0.02, 0.08, f[0])
    quiet += (quietTgt - quiet) * Math.min(1, dt * (quietTgt < quiet ? 2.5 : 8))
    status.quiet = +quiet.toFixed(2)
    status.features = { level: +f[0].toFixed(3), bass: +f[1].toFixed(3), mid: +f[2].toFixed(3), treble: +f[3].toFixed(3), beat: +f[4].toFixed(3) }
    status.tempo = { phase: +tp.phase.toFixed(3), bar: +tp.bar.toFixed(3), tempo: +tp.tempo.toFixed(3), locked: tp.locked, bpm: tp.bpm }
    status.locked = tp.locked
    status.bpm = audio.info.bpm

    // ---- état (transition 2026 -> 2027)
    if (!frozen) advanceState(f)

    // ---- pointeur lissé + tilt (gyro sur iPhone, souris/pointeur sur desktop)
    pointer.x += (pointer.tx - pointer.x) * Math.min(1, dt * 7)
    pointer.y += (pointer.ty - pointer.y) * Math.min(1, dt * 7)
    const gyroOn = performance.now() - gyro.at < 1500
    let ttX = pointer.tx * 2 - 1
    let ttY = pointer.ty * 2 - 1
    if (gyroOn) { ttX = gyro.tx; ttY = gyro.ty }
    if (TILT_DEBUG) { ttX = TILT_DEBUG[0] ?? 0; ttY = TILT_DEBUG[1] ?? 0 }
    tilt.x += (ttX - tilt.x) * Math.min(1, dt * 6)
    tilt.y += (ttY - tilt.y) * Math.min(1, dt * 6)
    status.tilt = [+tilt.x.toFixed(3), +tilt.y.toFixed(3), gyroOn]

    // transitoires pour la typo : kick = feature beat du wasm ; snare = montée des médiums/aigus
    const hi = f[2] + f[3]
    const hiRise = hi - prevHi
    prevHi = hi
    kickEnv = Math.max(kickEnv * Math.exp(-dt * 14), f[4] > 0.5 ? Math.min(1, f[4]) : 0)
    snareEnv = Math.max(snareEnv * Math.exp(-dt * 22), hiRise > 0.085 ? Math.min(1, hiRise * 3.5) : 0)
    status.imp = [+kickEnv.toFixed(2), +snareEnv.toFixed(2)]
    status.actx = audio.state()
    beatHead = (beatHead + 1) % BEAT_N
    beatRing[beatHead] = Math.min(1.5, f[4]) * calm * quiet // typo : hérite du calme et de la porte de silence
    beatTime[beatHead] = animT
    snareHead = (snareHead + 1) % BEAT_N
    snareRing[snareHead] = snareEnv * calm * quiet
    snareTime[snareHead] = animT
    const motion = computeTypoMotion()
    status.motion = [+motion[0].toFixed(2), +motion[1].toFixed(2), +motion[2].toFixed(4), +motion[3].toFixed(4)]
    const blankMotion = () => {
      const mm = new Float32Array(96)
      for (let i = 0; i < 24; i++) mm.set([0, 0, 0, 1], i * 4)
      return mm
    }
    const motHead = blankMotion()
    motHead.set(motion.subarray(0, 12), 0)
    // compteur mécanique : les glyphes du 6 et du 7 roulent dans l'ouverture (masques décalés
    // verticalement : le 6 sort par le haut, le 7 entre par le bas). Au moment du semis, les
    // masques sont rendus SANS roulis pour que les points soient semés sur les glyphes au repos.
    if (trans > 0.07 && !transSeeded) {
      seedNeeded = true
      transSeeded = true
    }
    const mot6 = blankMotion()
    mot6.set(motion.subarray(12, 16), 0)
    const mot7 = blankMotion()
    mot7.set(motion.subarray(12, 16), 0)
    const motPrompt = blankMotion()
    motPrompt.set(computeTypoMotion(promptN, 0.02), 0) // « HNY » : même effet que l'année
    const motSub = blankMotion()
    motSub.set(computeTypoMotion(subN, 0.02), 0) // sous-titre : même effet

    // ---- uniformes
    const useTilt = gyroOn || !!TILT_DEBUG
    frameData.set([W, H, animT, effDpr, useTilt ? 0.5 + 0.5 * tilt.x : pointer.x, useTilt ? 0.5 + 0.5 * tilt.y : pointer.y, 1, 0], 0)
    device.queue.writeBuffer(frameBuf, 0, frameData)

    // révélation de la typo : rien avant le play (idle), puis balayage haut -> bas à l'intro
    let sweepPos = -0.25
    if (state === 'intro') sweepPos = Math.min(1.3, Math.max(0, (animT - stateT - 0.30) / 1.0) * 1.3)
    else if (state !== 'idle') sweepPos = 1.3
    // prompt avant le play : il s'imprime au chargement, puis s'efface au tap (avant l'année)
    let promptVis = Math.min(1.3, (animT / 0.9) * 1.3)
    if (state === 'intro') promptVis = Math.max(-0.35, 1.3 - ((animT - stateT) / 0.35) * 1.65)
    else if (state !== 'idle') promptVis = -0.35
    status.sweep = +sweepPos.toFixed(2)
    status.promptVis = +promptVis.toFixed(2)

    const th = theme()
    // silence : features et verrou de tempo éteints, champ apaisé (le calme du morceau × porte)
    const calmEff = calm * (0.45 + 0.55 * quiet)
    paramData.set([
      f[0] * quiet, f[1] * quiet, f[2] * quiet, f[3] * quiet, f[4] * quiet, f[5] * quiet, f[6] * quiet,
      tp.tempo * quiet, tp.phase, tp.bar,
      trans, 1.0, 0.0, W / H,
      trans > 0.07 && trans < 0.945 ? 1.0 : 0.0, // points du compteur entre les deux bascules nettes
      DEBUG_MASK === 'mask' ? 1 : DEBUG_MASK === 'colors' ? 2 : DEBUG_MASK === 'parts' ? 3 : 0,
    ], 0)
    paramData.set([...toF(th.hot), 0], 16)
    paramData.set([...toF(th.ink), 0], 20)
    paramData.set([...toF(th.paper), 0], 24)
    paramData.set(digitWin, 28) // fenêtre du dernier chiffre (px du masque) : extra
    // l'onde (anneau de beat) n'apparaît qu'au cue (et reste ensuite)
    if (cueT > 0 && !cueOpen) {
      if (audio.position() >= cueT) cueOpen = true
      else if (state !== 'idle' && state !== 'intro') cueOpen = true
    }
    const ringGate = cueT > 0 ? (cueOpen ? 1 : 0) : 1
    paramData.set([calmEff, sweepPos, promptVis, ringGate], 32) // extra2 : x = calme effectif du champ, y = balayage année, z = balayage prompt, w = onde
    device.queue.writeBuffer(paramBuf, 0, paramData)

    const count = cols * rows * 2 // 2 particules par cellule : point du 6 (sort) + point du 7 (entre)
    const groups = Math.ceil(count / 64)
    const showing = trans > 0.07 && trans < 0.945

    if (showing) {
      updateData.set([cols, rows, cellPx, W / H], 0)
      updateData.set([trans, animT, dt, rollH], 4)
      updateData.set([f[1], f[4], f[0], 0], 8)
      updateData.set(digitCentre, 12)
      device.queue.writeBuffer(updateBuf, 0, updateData)
    }

    const enc = device.createCommandEncoder()

    // masques ré-échantillonnés à chaque frame (mouvement de la typo)
    encodeMasks(enc, { head: motHead, d6: mot6, d7: mot7, prompt: motPrompt, sub: motSub })

    if (seedNeeded) {
      seedNeeded = false
      const cp = enc.beginComputePass()
      cp.setPipeline(seedPipeline)
      cp.setBindGroup(0, seedBG)
      cp.dispatchWorkgroups(groups)
      cp.end()
    }
    if (showing) {
      const cp = enc.beginComputePass()
      cp.setPipeline(updatePipeline)
      cp.setBindGroup(0, updateBG)
      cp.dispatchWorkgroups(groups)
      cp.end()
      const pass = enc.beginRenderPass({
        colorAttachments: [{ view: partTex.createView(), clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: 'clear', storeOp: 'store' }],
      })
      pass.setPipeline(dotsPipeline)
      pass.setBindGroup(0, dotsBG)
      pass.draw(6, count)
      pass.end()
    }

    const pass = enc.beginRenderPass({
      colorAttachments: [
        {
          view: context.getCurrentTexture().createView(),
          clearValue: { r: 0, g: 0, b: 0, a: 1 },
          loadOp: 'clear',
          storeOp: 'store',
        },
      ],
    })
    pass.setPipeline(printPipeline)
    pass.setBindGroup(0, printBG)
    pass.draw(3)
    pass.end()
    device.queue.submit([enc.finish()])

    status.frames++
    fpsAcc += dt
    fpsN++
    if (now - hudAt > 400) {
      status.fps = Math.round((fpsN / Math.max(fpsAcc, 1e-3)) * 10) / 10
      fpsAcc = 0
      fpsN = 0
      hudAt = now
    }
  } catch (err) {
    status.error = String((err && err.stack) || err)
    banner(status.error.slice(0, 300))
  }
}
const SIM_F = new Float32Array(7)

/* ---------------------------------------------------------------- boot */
async function boot() {
  document.body.dataset.state = 'idle'
  await audio.init()
  status.audio = { ready: audio.info.ready, error: audio.info.error }

  if (!navigator.gpu) throw new Error('WebGPU est indisponible dans ce navigateur (Chrome/Edge 113+, Safari 26+, Firefox 141+).')
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' })
  if (!adapter) throw new Error('Aucun adaptateur WebGPU.')
  device = await adapter.requestDevice()
  device.onuncapturederror = (ev) => {
    status.gpuError = String((ev.error && ev.error.message) || ev.error || ev)
    console.error('GPU: ' + status.gpuError)
  }
  device.lost.then((info) => {
    if (info.reason === 'destroyed') return
    banner('WebGPU a été réinitialisé — rechargement…')
    setTimeout(() => location.reload(), 900)
  })
  status.gpu = (adapter.info && (adapter.info.description || adapter.info.vendor)) || 'webgpu'

  context = canvas.getContext('webgpu')
  if (!context) throw new Error('Contexte WebGPU indisponible.')
  format = navigator.gpu.getPreferredCanvasFormat()
  context.configure({ device, format, alphaMode: 'opaque' })

  status.stage = 'shaders'
  const [mPrint, mMask, mSeed, mUpdate, mDots, mRes] = await Promise.all([
    shaderModule('print', commonWgsl + printWgsl),
    shaderModule('mask', commonWgsl + maskWgsl),
    shaderModule('seed', commonWgsl + seedWgsl),
    shaderModule('update', commonWgsl + updateWgsl),
    shaderModule('dots', commonWgsl + dotsWgsl),
    shaderModule('reserve', commonWgsl + reserveWgsl),
  ])

  printPipeline = await device.createRenderPipelineAsync({
    label: 'print',
    layout: 'auto',
    vertex: { module: mPrint, entryPoint: 'shader_vs' },
    fragment: { module: mPrint, entryPoint: 'shader_fs', targets: [{ format }] },
    primitive: { topology: 'triangle-list' },
  })
  maskPipeline = await device.createRenderPipelineAsync({
    label: 'mask',
    layout: 'auto',
    vertex: { module: mMask, entryPoint: 'shader_vs' },
    fragment: { module: mMask, entryPoint: 'shader_fs', targets: [{ format: 'rgba8unorm' }] },
    primitive: { topology: 'triangle-list' },
  })
  dotsPipeline = await device.createRenderPipelineAsync({
    label: 'dots',
    layout: 'auto',
    vertex: { module: mDots, entryPoint: 'shader_vs' },
    fragment: {
      module: mDots,
      entryPoint: 'shader_fs',
      targets: [
        {
          format: 'rgba8unorm',
          // max : les quads des points se chevauchent — chaque canal (papier, encre, accent) prend
          // le maximum, un halo ne peut pas effacer l'encre d'un autre point
          blend: {
            color: { srcFactor: 'one', dstFactor: 'one', operation: 'max' },
            alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'max' },
          },
        },
      ],
    },
    primitive: { topology: 'triangle-list' },
  })
  reservePipeline = await device.createRenderPipelineAsync({
    label: 'reserve',
    layout: 'auto',
    vertex: { module: mRes, entryPoint: 'shader_vs' },
    fragment: { module: mRes, entryPoint: 'shader_fs', targets: [{ format: 'rgba8unorm' }] },
    primitive: { topology: 'triangle-list' },
  })
  seedPipeline = await device.createComputePipelineAsync({ label: 'seed', layout: 'auto', compute: { module: mSeed, entryPoint: 'seed' } })
  updatePipeline = await device.createComputePipelineAsync({ label: 'update', layout: 'auto', compute: { module: mUpdate, entryPoint: 'update' } })

  const U = GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST
  frameBuf = device.createBuffer({ label: 'frame', size: 32, usage: U })
  paramBuf = device.createBuffer({ label: 'params', size: 144, usage: U })
  seedBuf = device.createBuffer({ label: 'seedU', size: 48, usage: U })
  updateBuf = device.createBuffer({ label: 'updateU', size: 64, usage: U })
  dotsBuf = device.createBuffer({ label: 'dotsU', size: 64, usage: U })
  partBuf = device.createBuffer({ label: 'particles', size: MAX_PARTS * PARTICLE_BYTES, usage: GPUBufferUsage.STORAGE })

  const maskUsage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING
  maskHead = device.createTexture({ label: 'maskHead', size: [MASK_W, MASK_H], format: 'rgba8unorm', usage: maskUsage })
  mask6 = device.createTexture({ label: 'mask6', size: [MASK_W, MASK_H], format: 'rgba8unorm', usage: maskUsage })
  mask7 = device.createTexture({ label: 'mask7', size: [MASK_W, MASK_H], format: 'rgba8unorm', usage: maskUsage })
  maskPrompt = device.createTexture({ label: 'maskPrompt', size: [MASK_W, MASK_H], format: 'rgba8unorm', usage: maskUsage })
  maskSub = device.createTexture({ label: 'maskSub', size: [MASK_W, MASK_H], format: 'rgba8unorm', usage: maskUsage })
  maskRes = device.createTexture({ label: 'maskRes', size: [MASK_W, MASK_H], format: 'rgba8unorm', usage: maskUsage })
  resBuf = device.createBuffer({ label: 'resU', size: 16, usage: U })
  device.queue.writeBuffer(resBuf, 0, new Float32Array([MASK_W, MASK_H, 0, 0]))

  // ---- morceau de la carte (crédit dans le pied de page)
  // Catalogue unique (songs/index.json) : le slug du chemin choisit l'entrée — /billie-jean pour
  // l'id « billie-jean », / pour la première entrée. Toute route inconnue retombe sur la première.
  try {
    const slug = (location.pathname.split('/').filter(Boolean)[0] || '').replace(/\.html$/, '')
    const list = await (await fetch('./songs/index.json', { cache: 'no-store' })).json()
    if (Array.isArray(list) && list.length) {
      // route cachée /micro : le shader réagit au micro en direct (pas de morceau)
      const MIC = slug === 'micro'
      song = MIC
        ? { id: 'micro', route: '/micro', title: 'Micro en direct', artist: '', credit: 'ton micro', creditUrl: '#', accent: '#b16bff', sub: 'ta voix en direct', hidden: true, mic: true }
        : list.find((s) => s.id === slug) || list[0]
      status.mic = !!song.mic
      status.song = song.title
      status.songRoute = slug ? '/' + slug : '/'
      // select des routes : un morceau par entrée du catalogue
      if (routeSel) {
        routeSel.textContent = ''
        for (const s of list) {
          if (s.hidden) continue // route cachée : accessible par l'URL, absente du select
          const o = document.createElement('option')
          o.value = s.route || '/' + s.id
          o.textContent = s.title
          routeSel.appendChild(o)
        }
        // le mode micro (route /micro) est proposé dans le select même s'il n'est pas au catalogue
        const om = document.createElement('option')
        om.value = '/micro'
        om.textContent = 'micro — en direct'
        routeSel.appendChild(om)
        routeSel.value = song.mic ? '/micro' : song.hidden ? '' : song.route || '/' + song.id
        if (song.hidden && !song.mic) { const rb = document.getElementById('routeBox'); if (rb) rb.style.display = 'none' }
      }
      setPalette(song) // papier / encre éventuels du morceau (paper, ink, darkPaper, darkInk)
      setAccent(ACCENT_Q || song.accent) // encre d'accent du morceau (CSS + shaders)
      calm = Math.max(0.2, Math.min(1, Number(qs.get('calm') ?? song.calm ?? 1)))
      status.calm = calm
      if (song.mic) {
        status.songMode = 'mic'
      } else {
        const disc = await fetch('./' + song.file, { cache: 'no-store' })
        status.songBytes = disc.ok ? Number(disc.headers.get('content-length')) || 0 : 0
        status.songMode = song.stream ? 'stream' : 'buffer'
        cueT = Number(song.cue) > 0 ? Number(song.cue) : 0
        status.cue = cueT
        if (song.stream) audio.prepareStream(song.file) // <audio preload> chaud avant le tap
      }
      const cred = document.querySelector('.cred')
      if (cred && song.mic) cred.style.display = 'none' // mode micro : pas de ligne crédit « ton micro »
      if (cred && song.title && song.credit && !song.mic) {
        cred.textContent = 'musique · ' + song.title + ' · '
        const a = document.createElement('a')
        a.href = song.creditUrl || '#'
        a.target = '_blank'
        a.rel = 'noopener'
        a.textContent = song.credit
        cred.appendChild(a)
        status.credits = cred.textContent
      }
    }
  } catch (err) {
    console.warn('songs manifest', err)
  }

  // ---- ultra-text : DOM -> atlas SDF + instances de glyphes -> masques 2026 / 2027
  status.stage = 'type'
  try {
    await document.fonts.load('400 200px "Anton"')
  } catch (err) {
    console.warn('font load', err)
  }
  await document.fonts.ready
  const onErr = (e) => console.error('[ultra-text]', e)
  const t26 = await DomText.create(cap26El, device, { onError: onErr })
  const t27 = await DomText.create(cap27El, device, { onError: onErr })
  // prompt avant le play : « Believe… » par défaut, ?prompt=Texte pour essayer autre chose
  const capPromptEl = document.getElementById('capPrompt')
  const PROMPT_TEXT = qs.get('prompt')
  if (PROMPT_TEXT) capPromptEl.textContent = PROMPT_TEXT
  const tP = await DomText.create(capPromptEl, device, { onError: onErr })
  // sous-titre du prompt : « merry singularity », beaucoup plus petit, sous le titre
  const capSubEl = document.getElementById('capSub')
  capSubEl.textContent = qs.get('sub') || song.sub || capSubEl.textContent // sous-titre par morceau (?sub= pour essayer)
  const tS = await DomText.create(capSubEl, device, { onError: onErr })
  status.glyphs = [t26.glyphs.count, t27.glyphs.count]
  status.text = {
    rects: Array.from(t26.glyphs.rects).slice(0, 8).map((v) => Math.round(v * 100) / 100),
    atlas: [t26.atlas.width, t26.atlas.height, t26.atlas.pxRange],
  }
  const inp26 = buildMaskInputs(t26)
  const inp27 = buildMaskInputs(t27)
  // fenêtre du dernier chiffre (glyphe 3 de « 2026 »), en px du masque
  const g3 = inp26.data.subarray(3 * 8, 3 * 8 + 4)
  const bcx26 = 0.5 * (inp26.minx + inp26.maxx)
  const bcy26 = 0.5 * (inp26.miny + inp26.maxy)
  const sc26 = (TITLE_W * MASK_W) / Math.max(inp26.maxx - inp26.minx, 1e-3)
  const toMask = (x, y) => [MASK_W * 0.5 + (x - bcx26) * sc26, MASK_H * TITLE_Y + (y - bcy26) * sc26]
  const pa = toMask(g3[0], g3[1])
  const pb = toMask(g3[2], g3[3])
  const wx0 = Math.min(pa[0], pb[0]) - 2, wx1 = Math.max(pa[0], pb[0]) + 2
  const wy0 = Math.min(pa[1], pb[1]) - 2, wy1 = Math.max(pa[1], pb[1]) + 2
  digitWin = new Float32Array([wx0, wy0, wx1, wy1])
  digitWinUV = new Float32Array([wx0 / MASK_W, wy0 / MASK_H, wx1 / MASK_W, wy1 / MASK_H])
  rollH = (wy1 - wy0 + 26) / MASK_H // le chiffre sort complètement de la fenêtre
  digitCentre.set([(wx0 + wx1) * 0.5 / MASK_W, (wy0 + wy1) * 0.5 / MASK_H, 0, 0])
  status.digit = { win: Array.from(digitWin).map((v) => Math.round(v)), rollH: +rollH.toFixed(3), centre: [+digitCentre[0].toFixed(3), +digitCentre[1].toFixed(3)] }

  const shift27 = [bcx26 - 0.5 * (inp27.minx + inp27.maxx), bcy26 - 0.5 * (inp27.miny + inp27.maxy)]
  setupMask('head', maskHead, subsetInputs(inp26, [0, 1, 2]), inp26)
  setupMask('d6', mask6, subsetInputs(inp26, [3]), inp26)
  setupMask('d7', mask7, subsetInputs(inp27, [3], shift27), inp26)
  const inpP = buildMaskInputs(tP)
  const inpS = buildMaskInputs(tS)
  promptN = inpP.n
  subN = inpS.n
  status.promptInfo = { n: inpP.n, uv: Array.from(inpP.data.subarray(4, 8)).map((v) => Math.round(v * 100) / 100) }
  status.subInfo = { n: inpS.n, uv: Array.from(inpS.data.subarray(4, 8)).map((v) => Math.round(v * 100) / 100) }
  setupMask('prompt', maskPrompt, inpP, inpP, { w: PROMPT_W, y: PROMPT_Y })
  setupMask('sub', maskSub, inpS, inpS, { w: SUB_W, y: SUB_Y })
  status.promptInfo = {
    n: inpP.n,
    bbox: [inpP.minx, inpP.miny, inpP.maxx, inpP.maxy].map((v) => Math.round(v)),
    last: Array.from(inpP.data.subarray((inpP.n - 1) * 8, (inpP.n - 1) * 8 + 4)).map((v) => Math.round(v)),
  }
  status.prompt = capPromptEl.textContent
  renderReserve()

  status.stage = 'ready'
  syncSize()

  if (DEBUG_STATE === 'hold') {
    frozen = true
    trans = 1
    state = 'hold'
    document.body.dataset.state = 'hold'
    openBtn.hidden = true
    status.state = 'hold'
    status.trans = 1
  } else if (DEBUG_STATE === 'trans') {
    frozen = true
    trans = DEBUG_P
    state = 'trans'
    document.body.dataset.state = 'trans'
    openBtn.hidden = true
    status.state = 'trans'
    status.trans = trans
  }

  showLoader(false)
  lastNow = performance.now()
  rafId = requestAnimationFrame(tick)
}

/* ---------------------------------------------------------------- entrées */
if (routeSel) {
  routeSel.addEventListener('change', () => {
    const to = routeSel.value
    if (!to || to === (song && (song.route || '/' + song.id))) return
    window.location.href = to
  })
}
if (modeBtn) {
  modeBtn.addEventListener('click', (e) => {
    e.stopPropagation()
    themePref = themeName() === 'dark' ? 'light' : 'dark'
    status.theme = themePref
    applyTheme()
  })
}
applyTheme()
syncModeBtn()

openBtn.addEventListener('click', (e) => {
  e.stopPropagation()
  if (state === 'idle') {
    initGyro() // permission iOS : doit être demandée dans le geste
    keepAwake(true) // dans le geste : démarre la vidéo garde-écran (iOS)
    startSound()
  } else {
    togglePlayPause()
    keepAwake(!userPaused)
  }
})
// tap sur la scène (hors bouton et liens) : révèle le bouton s'il est masqué, sinon le masque
const cardEl = document.getElementById('card') || document.body
cardEl.addEventListener('click', (e) => {
  if (state === 'idle') return
  const t = e.target
  if (t && t.closest && (t.closest('#open') || t.closest('#mode') || t.closest('#routeBox') || t.closest('a'))) return
  if (veiled) revealBtn(true)
  else if (!userPaused) veilBtn()
})

window.addEventListener('pointermove', (e) => {
  const r = canvas.getBoundingClientRect()
  if (!r.width || !r.height) return
  pointer.tx = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width))
  pointer.ty = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))
}, { passive: true })

// déposer un fichier audio sur la carte pour tester avec un autre morceau
window.addEventListener('dragover', (e) => e.preventDefault())
window.addEventListener('drop', async (e) => {
  e.preventDefault()
  const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]
  if (!file) return
  if (state === 'idle') {
    await startSound()
  }
  try {
    if (!audio.audio.ctx) await audio.ensureAudio()
    const dur = await audio.playFile(file)
    if (dur) banner(file.name + ' · ' + dur.toFixed(1) + ' s')
  } catch (err) {
    banner('Fichier refusé : ' + ((err && err.message) || err))
  }
})

darkQuery.addEventListener?.('change', () => {
  if (!themePref) applyTheme()
})

// curseur de départ centré
pointer.tx = pointer.x = 0.5
pointer.ty = pointer.y = 0.5

boot().catch((err) => {
  status.error = String((err && err.stack) || err)
  banner(status.error.slice(0, 300))
  console.error(err)
})
