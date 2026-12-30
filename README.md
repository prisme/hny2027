# hny2027 — https://hny2027.jeremy-saintprix.workers.dev

Carte de vœux WebGPU, mobile d'abord : « 2026 » puis « 2027 » en très gros caractères imprimés
(tramage + encres plates) par-dessus un shader d'encre abstrait réactif au son. Un tap lance le
son ; au temps suivant, le « 202 » reste imprimé et seul le dernier chiffre bascule, comme un
compteur mécanique : les points d'encre du 6 roulent vers le haut et sortent par la fenêtre du
chiffre pendant que ceux du 7 entrent par le bas et se posent.

| clair (papier crème) | sombre (« blood ») | transition | 2027 |
| :---: | :---: | :---: | :---: |
| ![2026 clair](docs/readme-light-2026.png) | ![2026 sombre](docs/readme-dark-2026.png) | ![transition](docs/readme-transition.png) | ![2027](docs/readme-light-2027.png) |

## Lancer / déployer

```sh
npm install
npm run dev          # http://127.0.0.1:5199
npm run build        # dist/ (statique)
npm run deploy       # vite build && wrangler deploy  ->  https://hny2027.jeremy-saintprix.workers.dev
```

Chrome/Edge 113+, Safari 26+ (iOS 26), Firefox 141+ — WebGPU requis.
Cloudflare Workers static assets (`wrangler.jsonc`, dossier `./dist`) ; en-têtes de cache dans
`public/_headers` (HTML/JSON en `no-cache`, `/assets/*` immuables, `.wasm` 1 h, `.m4a` 24 h).
Piège du premier déploiement : quelques fichiers peuvent répondre 404 (corps 17 octets) une
quinzaine de secondes — re-vérifier, au besoin relancer `wrangler deploy`.

## Ce qu'il y a dedans

- **Moteur repris d'INKDROP** (`~/Projects/audio-reactive-webgpu`) : WebGPU brut, un uniform
  `Frame` (32 o) + un `Params` (128 o), analyseur spectral **Blood → wasm** (`public/dsp.wasm`,
  7 features : level, bass, mid, treble, beat, flux, centroid), tempo tracker main-thread
  (`src/tempo.js` : phase, bar, bpm verrouillé vers 8 s), tap **ScriptProcessorNode** sans aucun
  AudioWorklet dans le graphe (règle iOS), unlock synchrone dans le geste, boucle de démo intégrée
  (122 bpm, Am–Am–F–G) + dépôt d'un fichier audio pour écouter un autre morceau.
- **ultra-text** (`ultra-text/vanilla`, v1.7.0, sans Three.js) : les deux années sont du vrai texte
  DOM (Anton, `@fontsource/anton`) capturé en atlas **SDF** ; une passe `mask.wgsl` rasterise les
  glyphes en trois textures de couverture 1024×1706 (`head` = glyphes 0..2 de « 2026 », `6`, `7`),
  `reserve.wgsl` en dérive le masque de réserve dilaté (la typo reste sur papier net).
- **Prompt avant le play** : à la place de l'année, un troisième texte capturé par ultra-text —
  **« Believe »** par défaut (titre du morceau + mot de nouvel an ; `?prompt=Texte` pour essayer
  une autre accroche). Même rendu négatif AA ; il s'imprime par balayage au chargement (0,9 s),
  s'efface au tap (0,28 s), puis l'année s'imprime (balayage décalé de 0,22 s). Les masques
  acceptent jusqu'à 12 glyphes par calque (`mask.wgsl`, `motion: array<vec4f, 12>`).
- **Typographie intégrée à la scène** (`print.wgsl`) — **masquée avant le play** (l'aperçu montre
  le prompt + le fond) puis révélée à l'intro par un **balayage haut → bas** (`sweepPos` dans `Params.extra2.y`,
  0,95 s, `status.sweep`). Rendu **sans aliasing et en négatif** :
  - glyphes échantillonnés au pixel depuis l'atlas SDF (`textureSampleLevel` bilinéaire +
    `smoothstep(0.30, 0.70)`), encre pleine, bords lissés ;
  - **négatif dans la lettre** : papier ↔ encre (demi-teinte conservée, rouge inchangé) ;
  - **aucune réserve, aucun fond réservé** : le champ tramé passe sous la typo — c'est son négatif
    qui s'affiche dans le glyphe (pas de masque, pas de cadre) ;
  - fantôme rouge AA décalé de 2 px du masque.
- **Passe d'impression** (`print.wgsl`) : champ d'encre abstrait (fbm à domaine déformé, anneau de
  beat, accents rouges), **tramage ordonné 2 px CSS** (`bayer8` + `ign`), trois encres plates,
  fantôme rouge décalé façon sérigraphie, grain + vignette. Thème clair `#f4ede4` / `#0a0a0a` /
  `#dc1f3a` par défaut, « blood » (papier `#0a0a0a`, encre `#f4ede4`) si `prefers-color-scheme: dark`.
- **Transition — compteur mécanique** : trois masques de typo dans le même repère —
  `head` (« 202 », toujours imprimé), `6` et `7` (dernier chiffre, textes `digitWin`/`rollH`). Le
  « 202 » continue de vivre (tilt, kick, snare) pendant toute la transition. Le dernier chiffre
  est une case de compteur : **bascule nette** à trans 0,075 (le 6 imprimé cède la place aux
  points — le semis est pris à cet instant, chiffre revenu au repos : mêmes cellules, zéro
  décalage, pas de fondu tramé) ; les points roulent (`update.wgsl` sans état : `s = ease(trans)·H`,
  le 6 monte de `s` et sort, le 7 entre par le bas à `h27 + (H − s)`, léger tourbillon autour du
  centre du chiffre, `roll` 0,075→0,915, tourbillon nul aux deux bouts) ; puis à trans 0,945 les
  points posés en 7 rendent la main au 7 imprimé (même position). Ouverture du compteur : plus de
  rectangle réservé — la réserve du chiffre (`reserve.wgsl` G) laisse place à un **halo feutré**
  (`smoothstep` sur ~30 px du masque, `winMix` 0,06→0,10 / 0,93→0,97) et la découpe des points à
  la fenêtre est **feutrée** sur ~2,5 cellules (`dots.wgsl`). Capacité 300 000 particules (2 par
  cellule : kind 0 = point du 6, kind 1 = point du 7).
- **Transition — compteur mécanique** : trois masques de typo dans le même repère — `head`
  (« 202 »), `6`, `7`. **Ce sont les glyphes imprimés (négatifs AA) qui roulent** : à `trans`
  0,075 → 0,915, le masque du 6 est décalé vers le haut d'une hauteur de chiffre (`rollH` ≈ 0,29 UV
  = `rollH·MASK_H` px du masque) pendant que celui du 7 entre par le bas (`computeTypoMotion` +
  `encodeMasks`), et l'**ouverture du compteur** (`Params.extra`, case du chiffre, bords AA 1,5 px)
  coupe net dans `print.wgsl` — l'ouverture est exactement la boîte du chiffre, donc rien ne
  dépasse et rien ne se voit : pas de fenêtre, pas de masque, pas de réserve. Les **points**
  deviennent une **poussière d'encre** : `seed.wgsl` sème 2 particules par cellule (points du 6 et
  du 7, pris sur les masques au repos — la frame de semis est rendue sans roulis), `update.wgsl`
  les fait suivre le même roulis avec un retard par particule (`lag` 30–80 ms) et un fondu
  (`sin(π·t)` × 0,85), léger tourbillon (basse/beat) ; `dots.wgsl` coupe à l'ouverture (fondu
  2,5 cellules) et sort deux couvertures (encre / accent) que `print.wgsl` compose.
- **Prompt micro-UI** : pastille papier, égaliseur animé en CSS (5 barres), halo qui respire ;
  elle s'efface au tap. Lien `theshaders.fr` en pied, voile papier en bas pour la lisibilité.
- **Interaction / mouvement** : le tilt (gyro/souris) est **atténué sur le champ d'encre**
  (facteur 0,38 dans `print.wgsl`) et garde son amplitude sur la typo. Un vecteur `tilt` unique — **gyro** sur iPhone (permission
  `DeviceOrientationEvent.requestPermission()` demandée dans le tap, repli pointeur si refusée) ou
  **souris/pointeur** sur desktop — lisse le champ d'encre (via `pointer`) et fait bouger la typo.
  La typo ne bouge qu'à deux choses : le **tilt** (parallaxe ±9 px / ±6 px, ±0,010 rad) et les
  **transitoires** — plus de boil continu ni de respiration de basse :
  - **kick** (feature `beat` du wasm) : chaque chiffre saute de 6,5 px (masque) avec 35 ms de
    retard par chiffre (vague 2‑0‑2‑7) et gonfle de 1,6 % ;
  - **snare** (montée des médiums/aigus, seuil 0,085) : petite secousse latérale ±2,2 px et
    ±0,005 rad, signe alterné par chiffre, retard 22 ms par chiffre.
  Historique en anneaux (`ringLookup`, `beatDelayed`, `snareDelayed`), impulsions exposées dans
  `status.imp = [kick, snare]`.
  Mécanique : `mask.wgsl` porte une transformation par glyphe (translation, rotation, échelle autour
  du centre du bloc) et **les masques sont ré-échantillonnés à chaque frame** depuis l'atlas SDF
  (bords nets, trame de 2 px fixe → les points se ré-répartissent au lieu de glisser). Le « 202 »
  bouge en continu ; le dernier chiffre (qui passe la main aux particules) voit son mouvement
  annulé pendant la transition. La réserve du fond est dilatée à ±12 texels pour garder la marge
  du mouvement.
- **Pause / lecture** : deux causes indépendantes — le bouton **play/pause** (`userPaused`) et le
  `window blur`/onglet caché (`blurredOut`) ; `setPaused(userPaused || blurredOut)` coupe la boucle
  rAF, gèle `animT` et suspend le contexte audio (`audio.suspend()`/`resume()`). Au retour (focus
  ou reprise) : `lastNow` recalé, audio repris (sur iOS, si la reprise sans geste est refusée, le
  prochain toucher relance le contexte).
- **Bouton play/pause** : pastille « play » avant le premier tap ; en lecture elle devient
  « pause » et s'efface (classe `.veil`, opacité 0, `pointer-events: none`) ; **un tap sur la
  scène** (hors bouton et liens) la révèle — elle se remasque seule après 2,6 s ; un tap sur le
  bouton met en pause la scène entière (rendu + audio gelés, bouton « play » visible, barres
  figées, `.paused`) ; re-tap = reprise (l'audio repart exactement où il s'était arrêté).
- **Crédit** : pied de carte `musique · Leafar Legov — Alone · Giegling.net` (lien) au-dessus du
  lien `theshaders.fr`.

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

## Musique — Traumprinz « Believe » (Giegling)

Le morceau de la carte est **Traumprinz — Believe** (Giegling ; source
https://youtu.be/TQKV_CG_4Ns, crédit affiché en pied de carte avec lien vers **Giegling.net**).

Extrait bouclé dans `public/songs/traumprinz-believe.m4a` (décrit par `public/songs/index.json`) :
- 60 temps à **122,94 bpm** = 29,283 s, départ sur le kick à **318,357 s** (grille à 318,367 s),
  section 318–348 s : groove le plus verrouillé du morceau (R(grave) 0,94–0,96, R(flux) 0,74–0,82)
  et riche en médiums/aigus (level .79, mid .72, treble .40) — c'est là que la carte réagit le mieux ;
- boucle sans couture : les 0,25 premières secondes sont la suite naturelle du morceau (348 s)
  fondue dans la tête — aucun fondu vers le silence ; RMS normalisé à −12 dBFS (mesuré −12,8) ;
- AAC 128 kbps stéréo, 474 Ko (afconvert ; ffmpeg est cassé sur cette machine).

Outils : `node tools/scan_track.mjs <wav> --bpm 122.94` (fenêtres glissantes : énergie par bande,
débit de beats, grid-fit R — c'est lui qui a tranché le BPM : le tempo tracker annonçait 123/122,94
avec une grille molle, le scan a montré un R(grave) 0,95 à 314–320 s) et
`python3 tools/make_song.py --src <wav stéréo> --target 318.357 --no-align --bpm 122.94 --beats 60 --out public/songs/traumprinz-believe.m4a` (boucle, normalisation, encodage,
vérification de la couture). Sources : `tracks-src/` (ignoré par git). La boucle de démo intégrée
(122 bpm) reste le secours si le fichier ne se charge pas, et **glisser-déposer un fichier audio**
sur la carte permet d'essayer un autre morceau.

## Hooks de test

- `?sim=1` : features audio synthétiques (batterie à 120 bpm) pour les captures sans son.
- `?debugState=hold` : fige l'état final (2027). `?debugState=trans&p=0.45` : fige la transition.
- `?debug=mask` (R = texte, G = réserve, B = fantôme), `?debug=parts` (couche des particules seule)
  ou `?debug=colors` : sortie shader brute.
- `?tilt=x,y` (x, y ∈ [-1, 1]) : force le vecteur d'inclinaison (captures sans gyro/souris).
- `?prompt=Texte` : remplace le prompt affiché avant le play (« Believe » par défaut).
- `?worklet=0`, `?latency=interactive|balanced|playback` : reprises d'INKDROP pour l'audio iOS.
- `window.__hny` : état live (stage, error, gpuError, state, trans, features, tempo, fps, size).

## Vérifié / pas encore vérifié

- Vérifié (Chrome 159 headless, WebGPU Metal, viewport 390×844 @2x émulé) : build Vite, deux
  thèmes, typo 2026 et 2027 imprimée depuis l'atlas ultra-text (orientation corrigée : l'atlas
  se lit en u inversé), transition en particules à p=0.30/0.45/0.55, parcours réel tap → morceau
  (source « song », 30 s décodées) → intro → trans → hold, tempo verrouillé (122 bpm affiché à
  ~12 s), crédit visible, aucune erreur GPU/console, mise en page 9:16 centrée sur desktop.
- Compteur mécanique vérifié en captures figées (`?debugState=trans&p=0.30/0.50/0.70`) et sur le
  flow réel : « 202 » net et animé pendant tout le roulis, points du 6 sortant par le haut et du 7
  entrant par le bas dans la fenêtre (au repos : aucun rectangle réservé autour du 6), « 2027 »
  net en hold.
- Orientation des glyphes ultra-text tranchée objectivement : 4 combinaisons u/v rendues puis
  comparées à un rendu DOM Anton de référence → `u` croissant, `v` de v0 vers v1 (les deux
  « corrections » précédentes donnaient une rotation à 180°). `?tilt=0.5,-0.5` + `?sim=1` vérifiés :
  `status.motion` suit tilt (tx ≈ 5,3 px) et le kick (ty −3 → −10 px) ; sur le morceau,
  `status.imp` montre des kicks (feature beat) et des snares (montées médiums/aigus) distincts ;
  la bascule 2026 → 2027 part à ~4,0 s après le tap (délai d'intro 2 s en plus).
- Pas encore : test sur iPhone réel (Safari 26) — notamment la permission gyro et le coût de la
  passe masque par frame ; mesure de fps sur appareil (le headless bride rAF à ~15 i/s). Note : le morceau est sous copyright (Giegling) —
  crédit et lien sont dans la carte et ici ; pour une diffusion publique large, c'est à voir
  avec le label.
