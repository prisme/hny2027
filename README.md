# hny2027

Carte de vœux WebGPU, mobile d'abord : « 2026 » puis « 2027 » en très gros caractères imprimés
(tramage + encres plates) par-dessus un shader d'encre abstrait réactif au son. Un tap lance le
son ; au temps suivant, les points d'encre de l'année se détachent, tourbillonnent et se reposent
en « 2027 ».

| clair (papier crème) | sombre (« blood ») | transition | 2027 |
| :---: | :---: | :---: | :---: |
| ![2026 clair](docs/readme-light-2026.png) | ![2026 sombre](docs/readme-dark-2026.png) | ![transition](docs/readme-transition.png) | ![2027](docs/readme-light-2027.png) |

## Lancer

```sh
npm install
npm run dev          # http://127.0.0.1:5199
npm run build        # dist/ (statique)
```

Chrome/Edge 113+, Safari 26+ (iOS 26), Firefox 141+ — WebGPU requis.

## Ce qu'il y a dedans

- **Moteur repris d'INKDROP** (`~/Projects/audio-reactive-webgpu`) : WebGPU brut, un uniform
  `Frame` (32 o) + un `Params` (128 o), analyseur spectral **Blood → wasm** (`public/dsp.wasm`,
  7 features : level, bass, mid, treble, beat, flux, centroid), tempo tracker main-thread
  (`src/tempo.js` : phase, bar, bpm verrouillé vers 8 s), tap **ScriptProcessorNode** sans aucun
  AudioWorklet dans le graphe (règle iOS), unlock synchrone dans le geste, boucle de démo intégrée
  (122 bpm, Am–Am–F–G) + dépôt d'un fichier audio pour écouter un autre morceau.
- **ultra-text** (`ultra-text/vanilla`, v1.7.0, sans Three.js) : les deux années sont du vrai texte
  DOM (Anton, `@fontsource/anton`) capturé en atlas **SDF** ; une passe `mask.wgsl` rasterise les
  glyphes en deux textures de couverture 1024×1706, `reserve.wgsl` en dérive le masque de réserve
  dilaté (la typo reste sur papier net).
- **Passe d'impression** (`print.wgsl`) : champ d'encre abstrait (fbm à domaine déformé, anneau de
  beat, accents rouges), **tramage ordonné 2 px CSS** (`bayer8` + `ign`), trois encres plates,
  fantôme rouge décalé façon sérigraphie, grain + vignette. Thème clair `#f4ede4` / `#0a0a0a` /
  `#dc1f3a` par défaut, « blood » (papier `#0a0a0a`, encre `#f4ede4`) si `prefers-color-scheme: dark`.
- **Transition en particules** : les particules **sont** les points d'encre imprimés (`seed.wgsl` :
  une particule par cellule dont le masque dépasse le seuil de tramage, positions de repos 2026 et
  2027, même règle que l'impression → passation exacte). `update.wgsl` est **sans état** :
  `pos = f(trans)` — vague (stagger par seed), tourbillon autour du centre, contraction, turbulence ;
  les points présents seulement en 2026 s'échappent et s'effacent, ceux de 2027 naissent sur un
  anneau. `dots.wgsl` les dessine en carrés d'une cellule (encre ou accent rouge, alpha prémultiplié).
  Machine d'état : `idle → intro` (tap, 2026 tient ~1,7 s) `→ trans` (départ sur un temps fort, ou
  frontière de mesure si le tempo est verrouillé ; durée 2 temps) `→ hold` (2027).
- **Prompt micro-UI** : pastille papier, égaliseur animé en CSS (5 barres), halo qui respire ;
  elle s'efface au tap. Lien `theshaders.fr` en pied, voile papier en bas pour la lisibilité.
- **Interaction** : la position du pointeur déplace le champ d'encre (lissée).

## Fichiers

```
index.html                 page (canvas, textes capturés, bouton, lien)
src/main.js                boot WebGPU, pipelines, masques ultra-text, état, uniformes, boucle
src/audio.js               moteur audio repris d'INKDROP (wasm, tempo, demo, fichier)
src/tempo.js               TempoTracker + EnvelopeTempo
src/style.css              mise en page, thèmes, prompt micro-UI
src/shaders/common.wgsl    hachage pcg3d, bruit, bayer8, ign, struct Particle
src/shaders/mask.wgsl      glyphes ultra-text -> texture de couverture
src/shaders/reserve.wgsl   réserve dilatée des deux années
src/shaders/print.wgsl     impression finale (fond + typo + points)
src/shaders/seed.wgsl      semis des particules depuis les masques
src/shaders/update.wgsl    trajectoire des particules (fonction de trans)
src/shaders/dots.wgsl      rendu des particules
public/dsp.wasm            analyseur Blood (copié d'INKDROP)
```

## Musique

En attendant le morceau définitif : la démo interne (122 bpm) ou **glisser-déposer un fichier
audio** sur la carte (lecture en boucle). Le morceau choisi pourra être coupé en extrait ~30 s
comme les presets INKDROP (`tools/make_song_presets.py` là-bas) puis servi comme fichier statique.

## Hooks de test

- `?sim=1` : features audio synthétiques (batterie à 120 bpm) pour les captures sans son.
- `?debugState=hold` : fige l'état final (2027). `?debugState=trans&p=0.45` : fige la transition.
- `?debug=mask` (R = texte, G = réserve, B = fantôme) ou `?debug=colors` : sortie shader brute.
- `?worklet=0`, `?latency=interactive|balanced|playback` : reprises d'INKDROP pour l'audio iOS.
- `window.__hny` : état live (stage, error, gpuError, state, trans, features, tempo, fps, size).

## Vérifié / pas encore vérifié

- Vérifié (Chrome 159 headless, WebGPU Metal, viewport 390×844 @2x émulé) : build Vite, deux
  thèmes, typo 2026 et 2027 imprimée depuis l'atlas ultra-text, transition en particules à
  p=0.30/0.45/0.55, parcours réel tap → audio → intro → trans → hold, tempo verrouillé à 122 bpm,
  aucune erreur GPU/console, mise en page 9:16 centrée sur desktop.
- Pas encore : test sur iPhone réel (Safari 26), mesure de fps sur appareil (le headless bride
  rAF à ~15 i/s), morceau définitif, déploiement Cloudflare.
