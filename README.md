![HNY 2027 — capture de la carte](public/og.jpg)

# HNY 2027

Carte de vœux WebGPU pour le nouvel an 2027. Un champ d'encre abstrait qui réagit au son, « 2026 » imprimé en très gros par-dessus. On touche play, la musique part, et quand le beat retombe le dernier chiffre bascule : les points du 6 roulent vers le haut et se reforment en 7, comme un compteur mécanique.

Avant le play, l'année laisse sa place à **HNY** et à un sous-titre « merry singularity ».

En ligne : https://hny2027.jeremy-saintprix.workers.dev
Code : https://github.com/prisme/hny2027

Il faut WebGPU : Safari 26+ sur iPhone, Chrome/Edge 113+, Firefox 141+.

| avant play | 2026 (« blood ») | transition | 2027 |
| :---: | :---: | :---: | :---: |
| ![avant play](docs/readme-prompt.png) | ![2026 sombre](docs/readme-dark-2026.png) | ![transition](docs/readme-transition.png) | ![2027](docs/readme-light-2027.png) |

## Lancer

```sh
npm install
npm run dev      # http://127.0.0.1:5199
npm run build    # dist/
npm run deploy   # vite build && wrangler deploy
```

Le déploiement passe par Cloudflare Workers (assets statiques, `wrangler.jsonc`, cache dans `public/_headers`). Juste après un déploiement, quelques fichiers peuvent répondre 404 pendant une quinzaine de secondes : relance simplement la vérification.

## Ce qu'il y a dedans

**Le son.** L'analyse est un wasm Blood (`public/dsp.wasm`, repris du projet INKDROP) qui sort sept features : level, bass, mid, treble, beat, flux, centroid. Le tempo est suivi sur le thread principal (`src/tempo.js`) et se verrouille vers 8 s. La capture audio passe par un `ScriptProcessorNode`, pas d'AudioWorklet dans le graphe : c'est ce qui tient sur iOS. Un tap lance le morceau ; on peut aussi glisser-déposer un fichier audio sur la carte pour tester autre chose.

**L'image.** `print.wgsl` dessine le champ (fbm à domaine déformé, anneau de beat, accents rouges), le tramage ordonné 2 px, trois encres plates, un fantôme rouge façon sérigraphie, du grain. Thème clair crème `#f4ede4` par défaut, « blood » (papier noir) quand le système est en sombre.

**La typo.** Les textes sont du vrai DOM (Anton), capturé par ultra-text en atlas SDF : `mask.wgsl` le rasterise en textures de couverture et refait les masques à chaque frame, ce qui permet de bouger chaque glyphe sans le flouter. Dans la lettre, `print.wgsl` affiche le négatif du fond (papier ↔ encre, le rouge reste rouge), avec un fantôme rouge décalé de 2 px. Pas de fenêtre, pas de cadre : le tramé passe sous la typo.

**Le compteur.** Les glyphes imprimés du 6 roulent dans l'ouverture de la case pendant que `seed.wgsl` sème les points sur les masques au repos. `update.wgsl` les fait tourbillonner autour du centre du chiffre (sans état, en fonction de `trans`) et `dots.wgsl` dessine chaque point avec son propre halo de papier, composité en blending max. À la fin du roulis le 7 imprimé reprend la main. Les seuils nets sont à trans 0,075 et 0,945.

**Le mouvement.** Un seul vecteur d'inclinaison, gyro sur iPhone (permission demandée dans le tap, repli pointeur) ou souris sur desktop. Il est atténué sur le champ (facteur 0,38) et garde son amplitude sur la typo : parallaxe ±9/±6 px, plus un rebond de 6,5 px et une gonfle de 1,6 % par chiffre sur le kick, une petite secousse sur la snare. Rien d'autre ne fait bouger la typo.

**Le prompt.** Avant le play, deux masques dédiés : « HNY » (60 % de la largeur, centré à 42,5 % de la hauteur) et « merry singularity » en beaucoup plus petit (37 % de large, 54,5 %, tracking 0,06em). Même négatif, même fantôme, même mouvement que l'année. Il s'imprime au chargement, s'efface au tap, et l'année se révèle par un balayage haut vers le bas.

**La micro-UI.** Une pastille « play » (égaliseur animé, halo rose) qui devient pause en lecture ; elle s'efface et réapparaît au tap sur la scène, se remasque seule au bout de 2,6 s. Un bouton light/dark en haut à droite, visible au repos et en pause seulement : il force la palette sans recharger (`data-theme`, relu aussi côté WebGPU, `meta theme-color` mis à jour). En pied, le crédit musique et les liens.

**Pause.** Le bouton play/pause et le `blur` de la fenêtre mettent la scène en pause pour de bon : plus de rAF, `animT` gelé, contexte audio suspendu. Au retour, `lastNow` est recalé et l'audio repart exactement où il s'était arrêté.

## Musique

**Traumprinz — Believe** (Giegling, [YouTube](https://youtu.be/TQKV_CG_4Ns)). L'extrait bouclé est `public/songs/traumprinz-believe.m4a` : 60 temps à 122,94 bpm (29,283 s), pris à 318,357 s, la section la plus verrouillée du morceau. La boucle de 0,25 s est la suite naturelle du morceau fondue dans la tête, sans fondu vers le silence, RMS à −12 dBFS. Encodage AAC 128 kbps via afconvert.

Pour refaire l'extrait : `node tools/scan_track.mjs <wav> --bpm 122.94` pour la grille, puis `python3 tools/make_song.py` (voir `--help` ; les sources brutes restent dans `tracks-src/`, ignoré par git). Si le fichier ne se charge pas, la démo intégrée (122 bpm, Am–Am–F–G) prend le relais.

Le morceau est sous copyright. Le crédit et le lien vers Giegling sont dans la carte et ici ; pour une diffusion plus large, ça se voit avec le label.

## Hooks de test

- `?sim=1` : features audio synthétiques (batterie 120 bpm), pour les captures sans son.
- `?debugState=hold` fige la carte sur 2027 ; `?debugState=trans&p=0.45` fige la transition.
- `?debug=mask`, `?debug=parts`, `?debug=colors` : sorties brutes du shader.
- `?tilt=x,y` force l'inclinaison (utile sans gyro).
- `?prompt=Texte` / `?sub=Texte` remplacent le titre et le sous-titre du prompt.
- `?theme=light|dark` force le thème au chargement.
- `window.__hny` expose l'état live (stage, error, state, trans, features, tempo, fps…).

## Fichiers

```
index.html                 canvas, textes capturés, boutons, liens
src/main.js                boot WebGPU, pipelines, masques, état, boucle
src/audio.js, tempo.js     audio repris d'INKDROP, suivi de tempo
src/style.css              mise en page, thèmes, micro-UI
src/shaders/               print, mask, reserve, seed, update, dots, common
public/                    dsp.wasm, morceau bouclé, og.jpg, icône, _headers
tools/                     scan_track.mjs, make_song.py, beats_near.mjs
docs/                      captures du README
```

## Notes de maintenance

Trois pièges rencontrés en route, si tu remets les mains dedans :

- L'atlas ultra-text se lit avec `u` normal et `v` de `v0` vers `v1` (cf. `mask.wgsl`). Deux « corrections » successives m'avaient mis la typo à 180°.
- Un élément capturé par ultra-text doit rester en 200 px et sur une seule ligne : changer la taille en CSS ou empiler plusieurs lignes casse les `uvRects` (glyphes écrasés, lignes inversées). C'est le cadre du masque qui règle la taille finale, donc le sous-titre est un second élément à part.
- Sur cette machine, les captures headless WebGPU passent par `/Applications/Google Chrome.app` avec `--headless=new --enable-unsafe-webgpu` (le Chrome de ms-playwright ne démarre plus), et ffmpeg Homebrew est cassé ; d'où afconvert et les outils maison pour l'audio.

## État

Vérifié en headless (Chrome 159, WebGPU Metal, 390×844 @2x) : build, deux thèmes et bascule du bouton, parcours réel tap → morceau → intro → transition → 2027, tempo verrouillé à 123 bpm, prompt HNY + sous-titre, aucune erreur console. Testé aussi sur iPhone (Safari 26) à la main pour le gyro et le son. Je n'ai pas mesuré les fps réels sur l'appareil.
