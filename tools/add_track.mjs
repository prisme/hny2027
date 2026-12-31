#!/usr/bin/env node
// Ajoute un morceau à la carte : télécharge (yt-dlp), transcode (ffmpeg/AAC), mesure le BPM
// (scan_track.mjs), écrit public/songs/<id>.m4a et complète le catalogue public/songs/index.json.
//
//   node tools/add_track.mjs <url-youtube> --id <slug> [options]
//
//   --accent "#2b5cff"       encre d'accent du morceau (défaut #dc1f3a)
//   --title "Artiste — Titre" (défaut : titre YouTube)
//   --credit "Label"          crédit affiché en pied de carte (défaut : uploader)
//   --creditUrl https://…     lien du crédit
//   --paper / --ink           papier / encre du thème clair (défaut crème #f4ede4 / noir #0a0a0a)
//   --darkPaper / --darkInk   idem thème « blood » (défaut #0a0a0a / #f4ede4)
//   --buffer                  force la boucle en buffer décodé (défaut : streaming si > 90 s)
//   --from <fichier>          réutilise un fichier déjà téléchargé (pas de yt-dlp)
//   --bpm <n>                 saute la mesure du BPM
//   --dry                     n'écrit rien (affiche seulement l'entrée calculée)
//
// Ensuite : git checkout -b <id> ; commit ; npm run deploy → https://…/<id>
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)
const flag = (n) => argv.includes(n)
const opt = (n, fb) => {
  const i = argv.indexOf(n)
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fb
}
const url = argv.find((a) => /^https?:\/\//.test(a))
const fromFile = opt('--from', null)
const id = (opt('--id', '') || '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '')
if (!id || (!url && !fromFile)) {
  console.error('usage: node tools/add_track.mjs <url> --id <slug> [--accent "#2b5cff"] [--title "..."] [--credit "..."] [--creditUrl ...] [--buffer] [--from file] [--bpm n] [--dry]')
  process.exit(1)
}

const catalogPath = path.join(root, 'public/songs/index.json')
const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'))
if (catalog.some((s) => s.id === id)) {
  console.error(`catalogue : l'id « ${id} » existe déjà (routes /${id})`)
  process.exit(1)
}

const run = (cmd, args, o = {}) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...o })
  if (r.status !== 0) {
    console.error(`${cmd} a échoué :\n${(r.stderr || '').slice(-800)}`)
    process.exit(1)
  }
  return r.stdout
}

const srcDir = path.join(root, 'tracks-src')
let src = fromFile
let meta = {}
if (!fromFile) {
  // métadonnées (titre, durée, uploader) puis meilleur flux audio
  const info = JSON.parse(run('yt-dlp', ['--no-warnings', '--skip-download', '-J', url]))
  meta = { title: info.title, uploader: info.uploader || info.channel || '', duration: info.duration }
  src = path.join(srcDir, `${id}.webm`)
  const existing = readdirSync(srcDir).find((f) => f.startsWith(id + '.') && /\.(webm|m4a|opus|mp3|ogg|wav)$/.test(f) && f !== `${id}.wav`)
  if (existing) {
    src = path.join(srcDir, existing)
  } else {
    run('yt-dlp', ['--no-warnings', '-f', 'bestaudio', '-o', path.join(srcDir, `${id}.%(ext)s`), url], { stdio: 'inherit' })
    const got = readdirSync(srcDir).find((f) => f.startsWith(id + '.') && /\.(webm|m4a|opus|mp3|ogg)$/.test(f))
    if (!got) { console.error('yt-dlp : fichier introuvable dans tracks-src/'); process.exit(1) }
    src = path.join(srcDir, got)
  }
}

const probe = JSON.parse(run('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', src]))
const secs = float1(Number(probe.format.duration))
function float1(v) { return Math.round(v * 100) / 100 }

// wav mono pour la mesure du BPM, puis recherche en deux passes
const wav = path.join(srcDir, `${id}.wav`)
if (!existsSync(wav)) run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', src, '-ac', '1', '-ar', '44100', wav])

function scoreAt(bpm) {
  const out = spawnSync('node', [path.join(root, 'tools/scan_track.mjs'), wav, '--bpm', String(bpm), '--win', '30', '--step', '30'], { encoding: 'utf8' })
  let sb = 0
  let n = 0
  for (const line of (out.stdout || '').split('\n')) {
    const f = line.trim().split(/\s+/)
    if (f.length >= 9 && /^\d+$/.test(f[0]) && /^\d+$/.test(f[1])) {
      sb += parseFloat(f[7])
      n++
    }
  }
  return n ? sb / n : 0
}
let bpm = Number(opt('--bpm', 0)) || 0
if (!bpm) {
  let best = 0
  let bestBpm = 120
  for (let b = 100; b <= 160; b += 2) {
    const s = scoreAt(b)
    if (s > best) { best = s; bestBpm = b }
  }
  for (let b = bestBpm - 2; b <= bestBpm + 2; b += 0.25) {
    const s = scoreAt(b)
    if (s > best) { best = s; bestBpm = b }
  }
  bpm = Math.round(bestBpm * 100) / 100
  console.log(`bpm mesuré : ${bpm} (R(bass) ${best.toFixed(3)})`)
}

const stream = !flag('--buffer') && secs > 90
const outRel = `songs/${id}.m4a`
const outAbs = path.join(root, 'public', outRel)
if (!flag('--dry')) {
  run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', src, '-vn', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', outAbs])
}
const entry = {
  id,
  route: `/${id}`,
  title: opt('--title', (meta.title || id).trim()),
  artist: opt('--artist', meta.uploader || ''),
  credit: opt('--credit', meta.uploader || (meta.title || '')).trim(),
  creditUrl: opt('--creditUrl', url || ''),
  sourceUrl: url || '',
  accent: opt('--accent', '#dc1f3a'),
  ...(opt('--paper') ? { paper: opt('--paper') } : {}),
  ...(opt('--ink') ? { ink: opt('--ink') } : {}),
  ...(opt('--darkPaper') ? { darkPaper: opt('--darkPaper') } : {}),
  ...(opt('--darkInk') ? { darkInk: opt('--darkInk') } : {}),
  bpm,
  start: 0,
  ...(stream ? { stream: true } : {}),
  secs,
  file: outRel,
}
if (flag('--dry')) {
  console.log(JSON.stringify(entry, null, 2))
  process.exit(0)
}
catalog.push(entry)
writeFileSync(catalogPath, JSON.stringify(catalog, null, 2) + '\n')
console.log(`morceau ajouté : /${id}\n  ${entry.title} · ${secs} s · ${bpm} bpm · accent ${entry.accent} · ${stream ? 'streaming' : 'boucle buffer'}\n  public/${outRel} (${Math.round(statSize(outAbs) / 1024)} Ko)\nEnsuite : git checkout -b ${id} && git add -A && git commit && npm run deploy`)
function statSize(f) { try { return readFileSync(f).length } catch { return 0 } }
