![HNY 2027 — card screenshot](public/og.jpg)

# HNY 2027

A WebGPU new year card for 2027. An abstract ink field reacts to the sound while "2026" sits huge on top. You tap play, the music starts, and when the beat lands the last digit rolls over into a 7 like a mechanical counter: the dots of the 6 scroll up and settle as the 7.

Before play, the year hides and the card shows **HNY**, with "merry singularity" in much smaller letters underneath.

Live: https://hny2027.jeremy-saintprix.workers.dev · Code: https://github.com/prisme/hny2027

Needs WebGPU: Safari 26+ on iPhone, Chrome/Edge 113+, Firefox 141+.

| before play | 2026 ("blood") | transition | 2027 |
| :---: | :---: | :---: | :---: |
| ![before play](docs/readme-prompt.png) | ![2026 dark](docs/readme-dark-2026.png) | ![transition](docs/readme-transition.png) | ![2027](docs/readme-light-2027.png) |

## Run

```sh
npm install
npm run dev      # http://127.0.0.1:5199
npm run build    # dist/
npm run deploy   # vite build && wrangler deploy
```

Deployment goes through Cloudflare Workers.

While the music plays, the screen stays awake: the page asks for a Screen Wake Lock when the browser exposes it, and otherwise falls back to a tiny looping muted video (`/keepawake.mp4`) — that's the Safari iOS path, since iOS doesn't grant the Wake Lock API. Pausing or leaving the tab releases it. On iPhone, "Add to Home Screen" (the page ships the iOS web-app meta tags and a manifest) opens the card without Safari's bars.

## How it works

Sound is analysed by a Blood wasm module (`public/dsp.wasm`) taken from the [INKDROP](https://github.com/prisme/inkdrop) project. It gives seven features (level, bass, mid, treble, beat, flux, centroid), and tempo is tracked on the main thread, locking in around 8 s. Audio capture goes through a `ScriptProcessorNode`, with no AudioWorklet in the graph, which is what keeps iOS happy. You can also drop an audio file on the card to try another track.

`print.wgsl` draws the ink field (domain-warped fbm, a ring on the beat, red accents), the 2 px ordered dither, three flat inks, a shifted red ghost like screen printing, and some grain. Cream `#f4ede4` by default, "blood" (black paper) when the system is dark.

The year is real text: Anton in the DOM, captured by ultra-text into an SDF atlas. `mask.wgsl` turns it into coverage textures and rebuilds the masks every frame, so each glyph can move and stay sharp. Inside the letters, `print.wgsl` shows the negative of the field (paper and ink swap, red stays red) with a red ghost offset by 2 px. No window, no frame: the dither runs straight under the type.

The 6→7 flip is also where the field lets go: `print.wgsl` fires an ink explosion from the counter's centre, driven by `trans` so it rides the roll. A shock front (a gaussian ring, loaded with ink and accent) runs out to the edges, inverting the field behind it into a full negative (paper and ink swapped, the accent kept) before the envelope fades back to normal by the time the printed 7 lands, and the field reframes meanwhile: a 17 % punch-in, a few degrees of rotation and a slight slide, all settling before `trans` reaches 1.

For the 6 to 7, the printed glyphs of the 6 roll through the cell while `seed.wgsl` drops dots from the resting masks. `update.wgsl` swirls them around the centre of the digit, driven only by `trans` (no state), and `dots.wgsl` gives each dot its own paper halo, composited with max blending. When the roll ends the printed 7 takes over. The hard switches sit at trans 0.075 and 0.945.

One tilt vector drives the card: gyro on iPhone (permission asked inside the tap, pointer fallback) or the mouse on desktop. It's damped on the field (0.38) and stays full on the type: parallax of ±9/±6 px, a 6.5 px bounce and a 1.6 % swell per digit on the kick, a small shake on the snare. Nothing else moves the type.

The prompt uses two masks of its own: "HNY" at 60 % of the width, centred at 42.5 % of the height, and "merry singularity" at 37 %, lower down, 0.06em tracking. Same negative, same ghost, same motion as the year. It prints on load, wipes out on tap, and the year comes in with a top-to-bottom sweep.

The play pill carries an animated level meter and a pink halo. While playing it turns into pause, fades out, comes back on a tap on the scene and hides again after 2.6 s. Up in the right corner there's a light/dark button, shown only at rest and while paused; it switches the palette without a reload and keeps the WebGPU colours and the browser bar in step. The play/pause button and a window blur both put the scene to sleep: no rAF, time frozen, audio suspended. On return, playback picks up exactly where it stopped.

## Music

**Traumprinz — Believe** (Giegling, [YouTube](https://youtu.be/TQKV_CG_4Ns)). The loop is `public/songs/traumprinz-believe.m4a`: 60 beats at 122.94 bpm (29.283 s) starting at 318.357 s, the tightest stretch of the track. The 0.25 s seam is the track's own continuation crossfaded into the head, no fade to silence, RMS at −12 dBFS, AAC 128 kbps via afconvert.

To rebuild it, run `node tools/scan_track.mjs <wav> --bpm 122.94` for the grid, then `python3 tools/make_song.py` (`--help` explains the flags; raw sources sit in `tracks-src/`, gitignored). If the file won't load, the built-in demo (122 bpm, Am–Am–F–G) covers.

The track is copyrighted. The credit and the link to Giegling are on the card and here; wider use is a conversation with the label.

Other tracks are more routes on the same app. `public/songs/index.json` is the catalogue: each entry has an `id`, which is also its route (`/billie-jean` for `billie-jean`, `/` for the first entry, anything unknown falls back to the first one). Every entry carries its own **accent ink** (`accent`, default red `#dc1f3a`): it feeds the CSS (`--hot`, `--ember`) and the shaders (red accents in the field, the misregistration ghost, the button halo), so a track can look different without touching code. Long tracks (> 90 s) set `"stream": true` and play through a hidden `<audio>` element (MediaElementSource into the same bus and analysis) instead of `decodeAudioData`; short loops keep the decoded buffer. Cloudflare serves unknown paths with `index.html` (`not_found_handling: "single-page-application"`), so a new slug needs no new HTML page.

One command adds a track:

```sh
node tools/add_track.mjs https://youtu.be/… --id my-track --accent "#2b5cff" --credit "Label" --creditUrl https://…
```

It downloads with `yt-dlp` (raw files stay in `tracks-src/`), transcodes to AAC 128 kbps, measures the bpm with `scan_track.mjs`, writes `public/songs/<id>.m4a` and appends the catalogue entry. Then: `git checkout -b <id>`, commit, `npm run deploy` → the card lives at `/my-track`. Preview any accent without a rebuild with `?accent=2b5cff`.

Beyond the accent, an entry can also override the paper and the ink of both themes (`paper`, `ink`, `darkPaper`, `darkInk`) — the CSS variables and the shader palettes follow, theme toggle included.

Three tracks are in the catalogue: **Traumprinz — Believe** on `/` (red on cream), **Bushwacka! — Billie Jean** on `/billie-jean` (internet-style blue `#2b5cff` on cream, the whole 11:25 remix from top to bottom, streamed and looped) and **Leafar Legov — Higher Power** on `/higher-power` (matrix green `#00ff41` on light gray `#d6d6d6`, 7:44 streamed) ships with `"calm": 0.55` in the catalogue: the field drifts slower and answers bass/pulse more softly, so the busy track doesn't make the ink frantic (`?calm=0.5` previews it on any route).

Streamed entries can also set a `cue` (seconds into the track): the 2026→2027 flip and the beat ring (the wave that leaves the centre on every beat) wait for that point in the music instead of the intro clock, so they land on a real beat rather than on an arbitrary delay. Billie Jean flips at 11.416 s, Higher Power at 12.117 s (both on a strong bass hit after the track opener); the quiet start plays under the printed 2026 before the cue opens the wave.

## Test hooks

- `?sim=1`: synthetic audio features (120 bpm drums), for screenshots without sound.
- `?debugState=hold` freezes the card on 2027; `?debugState=trans&p=0.45` freezes the transition.
- `?debug=mask`, `?debug=parts`, `?debug=colors`: raw shader outputs.
- `?tilt=x,y` forces the tilt vector.
- `?prompt=Text` / `?sub=Text` replace the prompt title and subtitle.
- `?theme=light|dark` forces the theme on load.
- `?accent=HexColor` previews another accent ink without editing the catalogue.
- `window.__hny` gives live state (stage, error, state, trans, features, tempo, fps…).

## Files

```
index.html                 canvas, captured text, buttons, links
src/main.js                WebGPU boot, pipelines, masks, state, loop
src/audio.js, tempo.js     audio from INKDROP, tempo tracking
src/style.css              layout, themes, micro-UI
src/shaders/               print, mask, reserve, seed, update, dots, common
public/                    dsp.wasm, songs/ (catalogue + m4a), og.jpg, icon, _headers
tools/                     add_track.mjs, scan_track.mjs, make_song.py, beats_near.mjs
docs/                      the screenshots above + reels (1080×1920, 30 fps): reel-hny2027.mp4 (blood, 12 s, UI hidden, seamless loop), reel-hny2027-cream.mp4 (crème, 14 s), reel-hny2027-colors-dark.mp4 (montage rouge → bleu → vert, dark, 15.9 s)
```

## Status

Checked headless (Chrome 159, WebGPU Metal, 390×844 @2x): build, both themes and the toggle, a full tap → track → intro → transition → 2027 run, tempo locked at 123 bpm, the HNY prompt with its subtitle, no console errors. I also tried it on an iPhone (Safari 26) by hand for gyro and sound. I haven't measured real fps on the device.

Catalogue extras: an entry can be marked `"hidden": true` (reachable by its URL only, skipped by the route select) and can set its own prompt subtitle (`"sub": "…"`, overridable with `?sub=`).
