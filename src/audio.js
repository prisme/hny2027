// Moteur audio repris d'INKDROP (raw WebGPU + Blood wasm + tempo tracker main-thread).
//   dsp.wasm     analyseur Blood : ar_new / ar_push / ar_frame / ar_reset / ar_free
//   tempo.js     TempoTracker (phase, bar) + EnvelopeTempo (autocorrélation de nouveauté -> bpm)
// Graphe :  sources -> bus -> master -> destination
//                       └-> tap (ScriptProcessorNode 2048) -> sink(0) -> destination
// Aucun AudioWorkletNode dans le graphe : sur iOS, un worklet branché (même muet) faisait
// craqueler la lecture ; le tap SPN peut retarder les features mais jamais le son.
import { TempoTracker, EnvelopeTempo } from './tempo.js'

const CHUNK = 1024

export function createAudio() {
  let dsp = null
  let handle = 0n
  let inPtr = 0
  let outPtr = 0
  let tempoTap = null
  let lastTempoAt = 0
  let audioInit = null

  const tracker = new TempoTracker()
  const feats = new Float32Array(7) // level, bass, mid, treble, beat, flux, centroid
  const audio = { ctx: null, bus: null, master: null, source: null, cleanup: null, spn: null, muted: false, mic: false }
  const info = { ready: false, error: null, blocks: 0, bpm: 0, bpmState: 'idle', sampleRate: 0, baseLatency: 0 }

  function setAudioSession(mode) {
    try {
      if (navigator.audioSession && navigator.audioSession.type !== mode) navigator.audioSession.type = mode
    } catch (err) {
      console.warn('audioSession', err)
    }
  }

  function pushChunk(chunk) {
    if (!chunk) return
    info.blocks++
    if (!handle || !dsp || chunk.length > CHUNK * 2) return
    const view = new Float32Array(dsp.memory.buffer, inPtr, chunk.length)
    view.set(chunk)
    dsp.ar_push(handle, inPtr, chunk.length)
  }

  function applyOutputGain() {
    if (!audio.master) return
    const silent = audio.muted || audio.source == null || audio.source === 'mic' // micro : analyse seulement, pas de retour (larsen)
    audio.master.gain.setTargetAtTime(silent ? 0 : 0.55, audio.ctx.currentTime, 0.02)
  }

  async function init() {
    try {
      const bytes = await (await fetch('./dsp.wasm', { cache: 'no-store' })).arrayBuffer()
      const wasm = await WebAssembly.instantiate(bytes, {})
      dsp = wasm.instance.exports
      dsp.__wasm_call_ctors?.()
      inPtr = dsp.blood_alloc(CHUNK * 2 * 4, 16) >>> 0
      outPtr = dsp.blood_alloc(8 * 4, 16) >>> 0
      info.ready = !!(inPtr && outPtr)
      if (!info.ready) info.error = 'allocation wasm impossible'
    } catch (err) {
      info.error = String((err && err.message) || err)
    }
    return info
  }

  function ensureAudio() {
    if (audio.ctx) {
      if (audio.ctx.state !== 'running') audio.ctx.resume().catch(() => {})
      return Promise.resolve()
    }
    if (!audioInit) {
      let p
      try {
        p = initAudioCore()
      } catch (err) {
        return Promise.reject(err)
      }
      audioInit = p.catch((err) => {
        audioInit = null
        throw err
      })
    }
    return audioInit
  }

  // iOS-safe : contexte, unlock, bus audible -> master -> destination, créés de façon synchrone
  // dans le geste ; l'analyse (tap SPN + EnvelopeTempo) s'attache en arrière-plan.
  function initAudioCore() {
    // en mode micro la session doit être « play-and-record » : avec « playback », iOS refuse le micro
    setAudioSession(audio.mic ? 'play-and-record' : 'playback')
    const Ctx = window.AudioContext || window.webkitAudioContext
    if (!Ctx) return Promise.reject(new Error('Web Audio indisponible'))
    // `playback` = gros buffer matériel (sur iPhone le défaut `interactive` sous-alimente dès que
    // le GPU travaille).
    const ctx = new Ctx({ latencyHint: 'playback' })
    const resuming = ctx.resume().catch(() => {})
    try {
      const b = ctx.createBuffer(1, 1, ctx.sampleRate)
      const s = ctx.createBufferSource()
      s.buffer = b
      s.connect(ctx.destination)
      s.start(0)
    } catch (err) {
      console.warn('unlock', err)
    }
    info.sampleRate = ctx.sampleRate
    info.baseLatency = ctx.baseLatency ?? 0
    info.audioState = ctx.state
    ctx.onstatechange = () => {
      info.audioState = ctx.state
    }
    const bus = ctx.createGain()
    const master = ctx.createGain()
    master.gain.value = 0
    bus.connect(master).connect(ctx.destination)
    audio.ctx = ctx
    audio.bus = bus
    audio.master = master
    info.blocks = 0
    // Ne jamais attendre la promesse resume() sur le chemin critique (WebKit peut la laisser pendante)
    resuming.then(() => {
      if (ctx.state !== 'running') ctx.resume().catch(() => {})
      info.audioState = ctx.state
    })
    if (dsp) {
      handle = dsp.ar_new(ctx.sampleRate >>> 0)
      info.dsp = handle !== 0n
    }
    applyOutputGain()
    attachAnalysis(ctx).catch((err) => {
      console.warn('analysis setup failed', err)
      info.tapError = String((err && err.message) || err)
    })
    return Promise.resolve()
  }

  async function attachAnalysis(ctx) {
    if (new URLSearchParams(location.search).get('worklet') === '0') return
    try {
      const spn = ctx.createScriptProcessor(2048, 1, 1)
      tempoTap = new EnvelopeTempo(ctx.sampleRate)
      spn.onaudioprocess = (ev) => {
        const ch = ev.inputBuffer.getChannelData(0)
        pushChunk(ch)
        tempoTap.pushBlock(ch, ev.playbackTime || ctx.currentTime)
      }
      const sink = ctx.createGain()
      sink.gain.value = 0
      audio.bus.connect(spn).connect(sink).connect(ctx.destination)
      audio.spn = spn
      info.bpmState = 'estimating'
    } catch (err) {
      console.warn('analysis tap unavailable:', err)
      info.tapError = String((err && err.message) || err)
    }
  }

  function stopSource() {
    if (audio.cleanup) {
      try {
        audio.cleanup()
      } catch (err) {
        console.warn(err)
      }
      audio.cleanup = null
    }
    audio.source = null
    if (audio.mic) {
      audio.mic = false
      setAudioSession('playback')
    }
    if (handle && dsp) dsp.ar_reset(handle)
    tracker.reset()
    if (tempoTap) tempoTap.reset()
    info.bpm = 0
    info.bpmState = 'idle'
    applyOutputGain()
  }

  // Boucle de démo intégrée (reprise d'INKDROP) : Am Am F G, 122 bpm, kick / hats / clap / basse saw / pad.
  function startDemo(ctx) {
    ctx = ctx || audio.ctx
    stopSource()
    const out = ctx.createGain()
    out.gain.value = 0.9
    out.connect(audio.bus)

    const noiseBuf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.5), ctx.sampleRate)
    const nd = noiseBuf.getChannelData(0)
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1

    const bass = ctx.createOscillator()
    bass.type = 'sawtooth'
    const bassFilter = ctx.createBiquadFilter()
    bassFilter.type = 'lowpass'
    bassFilter.frequency.value = 380
    bassFilter.Q.value = 7
    const bassGain = ctx.createGain()
    bassGain.gain.value = 0.0001
    bass.connect(bassFilter).connect(bassGain).connect(out)
    bass.start()

    const padGain = ctx.createGain()
    padGain.gain.value = 0.0001
    const padFilter = ctx.createBiquadFilter()
    padFilter.type = 'lowpass'
    padFilter.frequency.value = 1100
    padFilter.Q.value = 0.6
    padFilter.connect(padGain).connect(out)
    const padOscs = [0, 1, 2].map((i) => {
      const o = ctx.createOscillator()
      o.type = 'sawtooth'
      o.detune.value = (i - 1) * 9
      o.connect(padFilter)
      o.start()
      return o
    })

    function kick(t, amp) {
      const o = ctx.createOscillator()
      const g = ctx.createGain()
      o.type = 'sine'
      o.frequency.setValueAtTime(170, t)
      o.frequency.exponentialRampToValueAtTime(44, t + 0.15)
      g.gain.setValueAtTime(0.0001, t)
      g.gain.exponentialRampToValueAtTime(amp, t + 0.004)
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.32)
      o.connect(g).connect(out)
      o.start(t)
      o.stop(t + 0.36)
    }
    function burst(t, amp, type, freq, q, decay) {
      const src = ctx.createBufferSource()
      src.buffer = noiseBuf
      const f = ctx.createBiquadFilter()
      f.type = type
      f.frequency.value = freq
      f.Q.value = q
      const g = ctx.createGain()
      g.gain.setValueAtTime(0.0001, t)
      g.gain.exponentialRampToValueAtTime(amp, t + 0.003)
      g.gain.exponentialRampToValueAtTime(0.0001, t + decay)
      src.connect(f).connect(g).connect(out)
      src.start(t)
      src.stop(t + decay + 0.05)
    }

    const roots = [55.0, 55.0, 43.65, 49.0]
    const chords = [
      [220.0, 261.63, 329.63],
      [220.0, 261.63, 329.63],
      [174.61, 220.0, 261.63],
      [196.0, 246.94, 293.66]
    ]
    const bpm = 122
    const stepDur = 60 / bpm / 4
    let step = 0
    let nextTime = ctx.currentTime + 0.08
    let lastBar = -1

    function scheduleStep(s, t) {
      const bar = Math.floor(s / 16) % 4
      const pos = s % 16
      if (bar !== lastBar) {
        lastBar = bar
        bass.frequency.setValueAtTime(roots[bar], t)
        padOscs.forEach((o, i) => o.frequency.setTargetAtTime(chords[bar][i], t, 0.08))
        padGain.gain.setTargetAtTime(0.07, t, 0.3)
      }
      if (pos % 4 === 0) kick(t, 1.0)
      if (pos === 4 || pos === 12) burst(t, 0.5, 'bandpass', 1900, 0.8, 0.16)
      if (pos % 2 === 1) burst(t, 0.1 + Math.random() * 0.07, 'highpass', 7600, 0.5, 0.04)
      if (pos % 2 === 0) {
        bassGain.gain.setValueAtTime(0.0001, t)
        bassGain.gain.linearRampToValueAtTime(0.55, t + 0.012)
        bassGain.gain.exponentialRampToValueAtTime(0.0001, t + stepDur * 1.7)
      }
    }
    function pump() {
      while (nextTime < ctx.currentTime + 0.18) {
        scheduleStep(step, nextTime)
        nextTime += stepDur
        step++
      }
    }
    pump()
    const timer = setInterval(pump, 40)

    audio.source = 'demo'
    audio.cleanup = () => {
      clearInterval(timer)
      try {
        bass.stop()
        padOscs.forEach((o) => o.stop())
      } catch (err) {
        console.warn(err)
      }
      out.disconnect()
    }
    applyOutputGain()
  }

  // ---- lecture en streaming : un élément <audio> au lieu de decodeAudioData pour les longs
  // morceaux. Un fichier de 11 min décodé en buffer pèse ~240 Mo et bloque l'écran plusieurs
  // secondes sur iPhone ; ici play() part dans le geste, la mémoire reste minime et le morceau
  // joue en entier (loop). Le son passe par le même bus -> master -> analyse (MediaElementSource).
  let streamEl = null
  let streamNode = null
  let streamGain = null

  function prepareStream(url) {
    if (streamEl && streamEl.dataset.src === url) return streamEl
    if (streamEl) streamEl.remove()
    const el = document.createElement('audio')
    el.dataset.src = url
    el.preload = 'auto'
    el.loop = true
    el.playsInline = true
    el.setAttribute('playsinline', '')
    el.style.display = 'none'
    el.src = url
    document.body.appendChild(el)
    streamEl = el
    streamNode = null
    streamGain = null
    return el
  }

  function playStream(url) {
    const el = prepareStream(url)
    stopSource()
    const ctx = audio.ctx
    if (ctx) {
      try {
        if (!streamNode) {
          streamNode = ctx.createMediaElementSource(el)
          streamGain = ctx.createGain()
          streamGain.gain.value = 0.9
        }
        streamNode.connect(streamGain).connect(audio.bus)
      } catch (err) {
        console.warn('stream source', err)
      }
      if (ctx.state !== 'running') ctx.resume().catch(() => {})
    }
    audio.cleanup = () => {
      try { streamGain && streamGain.disconnect() } catch (err) { /* déjà débranché */ }
      try { streamNode && streamNode.disconnect() } catch (err) { /* idem */ }
      try { el.pause() } catch (err) { console.warn(err) }
      // l'élément reste dans le DOM : un MediaElementSource ne se crée qu'une fois par élément
    }
    audio.source = 'song'
    applyOutputGain()
    return new Promise((resolve) => {
      let settled = false
      const done = (ok) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve({ ok, dur: Number.isFinite(el.duration) ? el.duration : 0 })
      }
      // la scène démarre dès les métadonnées (le son suit) ; optimiste au délai si pas d'erreur
      const timer = setTimeout(() => done(!el.error), 6000)
      el.addEventListener('loadedmetadata', () => done(true), { once: true })
      el.addEventListener('playing', () => done(true), { once: true })
      el.addEventListener('error', () => done(false), { once: true })
      try {
        const p = el.play() // SYNCHRONE dans le geste de l'utilisateur (règle iOS)
        if (p && p.catch) p.catch((err) => { console.warn('stream play', err); done(false) })
      } catch (err) {
        console.warn('stream play', err)
        done(false)
      }
    })
  }

  // Morceau de la carte : fetch + decode + boucle sur le bus (même chemin audible que la démo).
  async function playUrl(url) {
    if (!audio.ctx) await ensureAudio()
    const ctx = audio.ctx
    stopSource()
    try {
      const bytes = await (await fetch(url, { cache: 'no-store' })).arrayBuffer()
      const buffer = await ctx.decodeAudioData(bytes)
      const src = ctx.createBufferSource()
      src.buffer = buffer
      src.loop = true
      const g = ctx.createGain()
      g.gain.value = 0.9
      src.connect(g).connect(audio.bus)
      if (ctx.state !== 'running') ctx.resume().catch(() => {})
      src.start()
      audio.source = 'song'
      audio.cleanup = () => {
        try {
          src.stop()
        } catch (err) {
          console.warn(err)
        }
        g.disconnect()
      }
      applyOutputGain()
      return buffer.duration
    } catch (err) {
      console.warn('playUrl', err)
      return 0
    }
  }

  async function playFile(file) {
    if (!audio.ctx) await ensureAudio()
    const ctx = audio.ctx
    stopSource()
    try {
      const buffer = await ctx.decodeAudioData(await file.arrayBuffer())
      const src = ctx.createBufferSource()
      src.buffer = buffer
      src.loop = true
      const g = ctx.createGain()
      g.gain.value = 0.9
      src.connect(g).connect(audio.bus)
      if (ctx.state !== 'running') ctx.resume().catch(() => {})
      src.start()
      audio.source = 'file'
      audio.cleanup = () => {
        try {
          src.stop()
        } catch (err) {
          console.warn(err)
        }
        g.disconnect()
      }
      applyOutputGain()
      return buffer.duration
    } catch (err) {
      console.warn('decode', err)
      return 0
    }
  }

  // Mode micro : l'entrée du micro alimente le bus (analysé par le tap SPN), mais le master
  // reste muet pour éviter tout larsen. Nécessite HTTPS + permission (geste utilisateur).
  async function startMic() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('micro indisponible')
    stopSource() // coupe un éventuel morceau (et remet la session en playback)
    audio.mic = true
    setAudioSession('play-and-record') // iOS : sans ça, le micro est refusé même site autorisé
    const ensure = ensureAudio() // contexte créé synchrone dans le geste ; session « play-and-record »
    // getUserMedia dans le même tick que le tap : Safari iOS exige le geste utilisateur
    let gum
    try {
      gum = navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        video: false,
      })
    } catch (err) {
      audio.mic = false
      setAudioSession('playback')
      throw new Error('micro indisponible')
    }
    await ensure.catch(() => {})
    let stream
    try {
      stream = await gum
    } catch (err) {
      audio.mic = false
      setAudioSession('playback')
      const name = (err && err.name) || ''
      const msg =
        name === 'NotFoundError' || name === 'DevicesNotFoundError'
          ? 'aucun micro détecté'
          : name === 'NotReadableError' || name === 'TrackStartError'
            ? 'micro occupé'
            : name === 'SecurityError'
              ? 'micro bloqué'
              : 'micro refusé'
      const e = new Error(msg)
      e.name = name
      throw e
    }
    const ctx = audio.ctx
    const src = ctx.createMediaStreamSource(stream)
    src.connect(audio.bus)
    if (ctx.state !== 'running') ctx.resume().catch(() => {})
    audio.source = 'mic'
    audio.cleanup = () => {
      try {
        stream.getTracks().forEach((t) => t.stop())
      } catch (err) {
        console.warn(err)
      }
      try {
        src.disconnect()
      } catch (err) {
        console.warn(err)
      }
    }
    applyOutputGain()
    return { ok: true }
  }

  // Appelé chaque frame : ar_frame -> 7 features ; tempo tracker -> phase / bar.
  function frame(dt, now) {
    const audioNow = audio.ctx ? audio.ctx.currentTime : 0
    if (handle && dsp) {
      const n = dsp.ar_frame(handle, dt, outPtr, 7)
      if (n === 7) feats.set(new Float32Array(dsp.memory.buffer, outPtr, 7))
    } else {
      feats.fill(0)
    }
    if (tempoTap) for (const o of tempoTap.drainOnsets()) tracker.kick(o.s, o.t)
    tracker.advance(dt, audioNow)
    if (tempoTap && now - lastTempoAt > 750) {
      lastTempoAt = now
      const e = tempoTap.estimate()
      if (e) {
        tracker.setBpm(e.bpm, Math.round(e.bpm))
        info.bpm = Math.round(e.bpm)
        info.bpmState = 'locked'
      } else if (!tracker.locked) {
        info.bpmState = 'estimating'
      }
    }
    return feats
  }

  // Pause de la scène (window blur / onglet caché) : le contexte audio est suspendu aussi.
  function suspend() {
    try {
      if (audio.ctx && audio.ctx.state === 'running') audio.ctx.suspend().catch(() => {})
    } catch (err) {
      console.warn(err)
    }
  }
  function resume() {
    const ctx = audio.ctx
    if (!ctx || ctx.state === 'running') return
    try {
      ctx.resume().catch(() => {})
    } catch (err) {
      console.warn(err)
    }
    // iOS : si la reprise est refusée sans geste, on reprend au prochain toucher
    setTimeout(() => {
      if (ctx.state !== 'running') {
        const once = () => ctx.resume().catch(() => {})
        window.addEventListener('pointerdown', once, { once: true, capture: true })
      }
    }, 200)
  }

  return {
    init,
    ensureAudio,
    suspend,
    resume,
    startDemo,
    playFile,
    playUrl,
    prepareStream,
    playStream,
    startMic,
    position: () => (streamEl && !streamEl.paused ? streamEl.currentTime : streamEl ? streamEl.currentTime : 0),
    stop: stopSource,
    state: () => (audio.ctx ? audio.ctx.state : 'none'),
    frame,
    info,
    audio,
    tempo: () => ({ tempo: tracker.tempo, phase: tracker.phase, bar: tracker.bar, locked: tracker.locked, bpm: tracker.bpm })
  }
}
