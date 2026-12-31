![HNY 2027 — card screenshot](public/og.jpg)

# HNY 2027

A WebGPU new year card for 2027. An abstract ink field that reacts to sound, with "2026" printed huge over it. You tap play, the music starts, and when the beat hits the last digit rolls over: the dots of the 6 scroll up and settle into a 7, like a mechanical counter.

Before play, the year steps aside for **HNY** and a much smaller "merry singularity" underneath.

Live: https://hny2027.jeremy-saintprix.workers.dev
Code: https://github.com/prisme/hny2027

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

## What's in it

**Sound.** Analysis is a Blood wasm module (`public/dsp.wasm`, borrowed from the INKDROP project) that outputs seven features: level, bass, mid, treble, beat, flux, centroid. Tempo is tracked on the main thread (`src/tempo.js`) and locks in around 8 s. Audio capture goes through a `ScriptProcessorNode`, with no AudioWorklet in the graph: that's what holds up on iOS. One tap starts the track. You can also drop an audio file on the card to try something else.

**The image.** `print.wgsl` draws the field (domain-warped fbm, beat ring, red accents), 2 px ordered dithering, three flat inks, a red ghost shifted like screen-print misregistration, some grain. Cream light theme `#f4ede4` by default, "blood" (black paper) when the system is dark.

**The type.** Text is real DOM (Anton), captured by ultra-text into an SDF atlas: `mask.wgsl` rasterises it into coverage textures and rebuilds the masks every frame, which is how each glyph can move without going blurry. Inside the letter, `print.wgsl` shows the negative of the field (paper ↔ ink, red stays red), plus a red ghost shifted 2 px. No window, no frame: the dither runs under the type.

**The counter.** The printed glyphs of the 6 roll through the opening of the cell while `seed.wgsl` seeds dots from the resting masks. `update.wgsl` swirls them around the centre of the digit (stateless, driven by `trans`) and `dots.wgsl` draws each dot with its own paper halo, composited with max blending. At the end of the roll the printed 7 takes over. The two hard switches sit at trans 0.075 and 0.945.

**Movement.** One tilt vector, gyro on iPhone (permission asked inside the tap, pointer fallback) or mouse on desktop. It's damped on the field (factor 0.38) and keeps its full range on the type: parallax ±9/±6 px, plus a 6.5 px bounce and a 1.6 % swell per digit on the kick, a small shake on the snare. Nothing else moves the type.

**The prompt.** Before play, two dedicated masks: "HNY" (60 % of the width, centred at 42.5 % of the height) and "merry singularity" much smaller (37 % wide, 54.5 %, 0.06em tracking). Same negative, same ghost, same movement as the year. It prints on load, wipes out on tap, and the year is revealed by a top-to-bottom sweep.

**The micro-UI.** A "play" pill (animated level bars, pink halo) that turns into pause while playing. It fades out and comes back on a tap on the scene, hiding itself again after 2.6 s. A light/dark button top right, visible only at rest and when paused: it forces the palette without reloading (`data-theme`, also picked up on the WebGPU side, `meta theme-color` updated). In the footer, the music credit and the links.

**Pause.** The play/pause button and window `blur` put the scene to sleep for real: no more rAF, `animT` frozen, audio context suspended. On return, `lastNow` is reset and audio resumes exactly where it stopped.

## Music

**Traumprinz — Believe** (Giegling, [YouTube](https://youtu.be/TQKV_CG_4Ns)). The loop lives in `public/songs/traumprinz-believe.m4a`: 60 beats at 122.94 bpm (29.283 s), starting at 318.357 s, the tightest section of the track. The 0.25 s loop is the natural continuation of the track crossfaded into the head, with no fade to silence, RMS at −12 dBFS. AAC 128 kbps via afconvert.

To rebuild the loop: `node tools/scan_track.mjs <wav> --bpm 122.94` for the grid, then `python3 tools/make_song.py` (check `--help`; raw sources stay in `tracks-src/`, gitignored). If the file fails to load, the built-in demo (122 bpm, Am–Am–F–G) takes over.

The track is copyrighted. The credit and the link to Giegling are on the card and here; for wider public use, that's a conversation with the label.

## Test hooks

- `?sim=1`: synthetic audio features (120 bpm drums), for screenshots without sound.
- `?debugState=hold` freezes the card on 2027; `?debugState=trans&p=0.45` freezes the transition.
- `?debug=mask`, `?debug=parts`, `?debug=colors`: raw shader outputs.
- `?tilt=x,y` forces the tilt vector (handy without gyro).
- `?prompt=Text` / `?sub=Text` replace the prompt title and subtitle.
- `?theme=light|dark` forces the theme on load.
- `window.__hny` exposes live state (stage, error, state, trans, features, tempo, fps…).

## Files

```
index.html                 canvas, captured text, buttons, links
src/main.js                WebGPU boot, pipelines, masks, state, loop
src/audio.js, tempo.js     audio from INKDROP, tempo tracking
src/style.css              layout, themes, micro-UI
src/shaders/               print, mask, reserve, seed, update, dots, common
public/                    dsp.wasm, looped track, og.jpg, icon, _headers
tools/                     scan_track.mjs, make_song.py, beats_near.mjs
docs/                      screenshots for this README
```

## Maintenance notes

Three traps I hit along the way, in case you open this up again:

- The ultra-text atlas is read with a normal `u` and `v` going from `v0` to `v1` (see `mask.wgsl`). Two earlier "fixes" had left the type upside down.
- An element captured by ultra-text has to stay at 200 px and on a single line: changing the font size in CSS or stacking several lines breaks the `uvRects` (squashed glyphs, reversed lines). The mask frame sets the final size, so the subtitle is a separate second element.
- On this machine, headless WebGPU screenshots go through `/Applications/Google Chrome.app` with `--headless=new --enable-unsafe-webgpu` (the ms-playwright Chrome no longer starts), and Homebrew's ffmpeg is broken, hence afconvert and the homemade audio tools.

## Status

Checked headless (Chrome 159, WebGPU Metal, 390×844 @2x): build, both themes and the toggle, a full tap → track → intro → transition → 2027 run, tempo locked at 123 bpm, HNY prompt with subtitle, no console errors. Also tried on an iPhone (Safari 26) by hand for gyro and sound. I haven't measured real fps on the device.
