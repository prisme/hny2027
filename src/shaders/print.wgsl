// Passe finale « impression » : papier + champ d'encre abstrait (bruit, tramé) + typographie
// (masques ultra-text, tramés) + points de particules, le tout dans les encres plates d'INKDROP.
struct Frame {
  resolution: vec2f,
  time: f32,
  dpr: f32,
  pointer: vec2f,
  seed: f32,
  pad: f32,
};

struct Params {
  level: f32,
  bass: f32,
  mid: f32,
  treble: f32,
  beat: f32,
  flux: f32,
  centroid: f32,
  tempo: f32,
  phase: f32,
  bar: f32,
  trans: f32,
  gain: f32,
  energy: f32,
  aspect: f32,
  partMix: f32,
  pad1: f32,
  chot: vec4f,   // encre d'accent (rouge)
  cink: vec4f,   // encre principale
  cpaper: vec4f, // papier
  extra: vec4f,  // fenêtre du dernier chiffre (px du masque)
  extra2: vec4f, // y = balayage de révélation de la typo (x : réservé)
};

@group(0) @binding(0) var<uniform> fr: Frame;
@group(0) @binding(1) var<uniform> pr: Params;
@group(0) @binding(2) var maskHead: texture_2d<f32>; // « 202 » (toujours imprimé)
@group(0) @binding(3) var mask6: texture_2d<f32>;    // dernier chiffre : 6
@group(0) @binding(4) var mask7: texture_2d<f32>;    // dernier chiffre : 7
@group(0) @binding(5) var partTex: texture_2d<f32>;
@group(0) @binding(6) var maskRes: texture_2d<f32>;
@group(0) @binding(7) var maskSmp: sampler;
@group(0) @binding(8) var maskPrompt: texture_2d<f32>; // prompt avant le play : « HNY »
@group(0) @binding(9) var maskSub: texture_2d<f32>;    // sous-titre : « merry singularity »

const MASKW: f32 = 1024.0;
const MASKH: f32 = 1706.0;

// Encre ou pas : couverture contre seuil de tramage. Points durs, pas de halo.
fn ink(cov: f32, th: f32) -> f32 {
  return step(th, cov);
}

// Pose une encre sur l'accumulation.
fn lay(a: vec3f, col: vec3f, k: f32) -> vec3f {
  return mix(a, col, clamp(k, 0.0, 1.0));
}

fn grain(px: vec2f, amount: f32) -> f32 {
  let h = pcg3d(vec3u(vec2u(floor(px)), u32(fr.seed) + 77u));
  return (u01(h.x) + u01(h.y) - 1.0) * amount;
}

@vertex
fn shader_vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}

@fragment
fn shader_fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let res = fr.resolution;
  let mn = min(res.x, res.y);
  // Cellule d'impression de 2 px CSS : chaque pixel est un point de la trame.
  let cell = max(floor(2.0 * fr.dpr), 1.0);
  let grid = floor(pos.xy / cell);
  let center = (grid + 0.5) * cell;
  let uvc = center / res;

  // Coordonnées centrées, y vers le haut, côté court = 1.
  let q = vec2f((center.x - 0.5 * res.x) / mn, (0.5 * res.y - center.y) / mn);
  let t = fr.time;
  let by = bayer8(grid);
  let ig = ign(center + 0.37);

  // ---- audio (features wasm + tempo tracker)
  let bass = clamp(pr.bass, 0.0, 1.0);
  let mid = clamp(pr.mid, 0.0, 1.0);
  let treb = clamp(pr.treble, 0.0, 1.0);
  let level = clamp(pr.level, 0.0, 1.0);
  let tempo = clamp(pr.tempo, 0.0, 1.0);
  let phase = clamp(pr.phase, 0.0, 1.0);
  let lock = smoothstep(0.0, 0.06, tempo);
  let pulse = pow(0.5 + 0.5 * cos(phase * TAU), 4.0);
  let energy = 0.30 * bass + 0.34 * mid + 0.20 * treb + 0.16 * level;
  let trans = clamp(pr.trans, 0.0, 1.0);

  // ---- FX de la bascule 26 -> 27 : explosion d'encre depuis l'annee. Un front part du centre du
  // compteur, inverse le champ derriere lui (negatif plein ecran) et reframe le champ (punch-in,
  // rotation, glissade). Tout est pilote par trans : c'est synchro avec le roulis des chiffres.
  let cD = vec2f(0.0, 0.10 / max(pr.aspect, 0.01)); // centre de l'année (uvc.y ~ 0.40)
  let rD = length(q - cD);
  let br = clamp(pr.extra2.x - 1.0, 0.0, 1.5); // 0 = réglage normal, 1 = route /brutal (test)
  let tb = smoothstep(0.0, 0.035 - 0.02 * br, trans) * (1.0 - smoothstep(0.60 + 0.28 * br, 1.0, trans)); // enveloppe du burst
  let shockR = 0.06 + (1.50 + 0.60 * br) * pow(clamp(trans / (0.92 - 0.30 * br), 0.0, 1.0), 0.72 - 0.30 * br); // rayon du front
  let shockW = (0.065 + 0.14 * trans) * (1.0 + 0.75 * br);
  let front = exp(-pow((rD - shockR) / shockW, 2.0)) * tb; // front d'onde
  let frontB = exp(-pow((rD - shockR * 0.52) / (shockW * 0.85), 2.0)) * tb * br; // second front (brutal)
  let frontA = front + 0.9 * frontB;
  let behind = (1.0 - smoothstep(shockR - shockW * (1.15 + 0.3 * br), shockR - shockW * 0.05, rD)) * tb; // disque parcouru
  let invAmt = clamp(behind * (1.25 + 0.5 * br), 0.0, 1.0); // negatif du champ derriere le front
  // brutal : stroboscope d'inversion plein écran pendant le roulis (alternance rapide)
  let strobe = step(0.5, fract(trans * (11.0 + 5.0 * sin(trans * 23.0)))) * (0.55 + 0.45 * sin(trans * 61.0));
  let invBrut = clamp(strobe * br * smoothstep(0.02, 0.07, trans) * (1.0 - smoothstep(0.78, 0.97, trans)), 0.0, 1.0);
  let invAll = max(invAmt, invBrut);
  let zoom = 1.0 + (0.17 + 0.34 * br) * tb + 0.05 * br * sin(trans * 74.0) * tb; // punch-in + tremble (brutal)
  let qf = rot2(q - cD, (0.055 + 0.18 * br) * tb) * zoom + cD + vec2f(0.0, (0.04 + 0.10 * br) * tb);

  // ---- champ abstrait : encre qui coule, réactive au son
  let pt = vec2f((fr.pointer.x - 0.5) * pr.aspect, (0.5 - fr.pointer.y));
  let tt = t * (0.30 + 0.34 * tempo * lock + 0.08 * level);
  let wdir = normalize(q - cD + vec2f(1e-4));
  let flow = qf * 1.45 + pt * 0.38 + wdir * (0.24 + 0.55 * br) * frontA;
  let w1 = fbm(flow + vec2f(0.0, tt * 0.35), 4);
  let w2 = fbm(flow * 1.65 + vec2f(w1 * 1.1 + tt * 0.22, -tt * 0.18), 4);
  let amp = 0.50 + 0.55 * bass + 0.30 * pulse * lock;
  let f = fbm(flow * 1.10 + vec2f(w2, w1) * amp + vec2f(0.37, -0.11), 5);
  let n01 = clamp(0.5 + 0.8 * f, 0.0, 1.0);

  // anneau de beat : un front qui part du centre à chaque temps, déformé par le flux
  let rq = length(qf + vec2f(w2, w1) * 0.09);
  let rr = 0.06 + 0.66 * phase;
  let ring = exp(-pow((rq - rr) / 0.055, 2.0)) * (0.20 + 0.80 * pulse * lock) * pr.extra2.w; // attend le cue

  // ---- typographie : « 202 » + dernier chiffre = compteur mécanique, tout en AA et en NÉGATIF
  // (papier <-> encre, demi-teinte conservée, rouge inchangé). Les glyphes du dernier chiffre
  // roulent DANS l'ouverture du compteur (case du chiffre) : le mouvement est porté par les
  // masques (computeTypoMotion), coupé net par l'ouverture — aucun cadre, aucune réserve : la
  // typo est une découpe dans l'impression et le fond passe partout.
  let sweepPos = pr.extra2.y;
  let sweep = smoothstep(0.0, 0.16, sweepPos - uvc.y);
  let uvp = pos.xy / res + wdir * (0.075 * br * frontA); // lentille du front sur la typo (brutal)
  // compteur : le 6 imprimé (négatif) cède la place aux points à trans 0,075 ; le 7 imprimé
  // reprend la main à trans 0,945 quand les points se sont posés (bascule nette, mêmes cellules)
  let w6 = 1.0 - step(0.075, trans);
  let w7 = step(0.945, trans);
  let headA = textureSampleLevel(maskHead, maskSmp, uvp, 0.0).r * sweep;
  let d6A = textureSampleLevel(mask6, maskSmp, uvp, 0.0).r * w6 * sweep;
  let d7A = textureSampleLevel(mask7, maskSmp, uvp, 0.0).r * w7 * sweep;
  // prompt affiché avant le play (à la place de l'année)
  let pSweep = smoothstep(0.0, 0.16, pr.extra2.z - uvc.y);
  let promptA = textureSampleLevel(maskPrompt, maskSmp, uvp, 0.0).r * pSweep;
  let subA = textureSampleLevel(maskSub, maskSmp, uvp, 0.0).r * pSweep;
  let covAA = max(max(headA, max(promptA, subA)), max(d6A, d7A));
  let tA = smoothstep(0.30, 0.70, covAA);
  // fantôme rouge : même typo décalée de 2 px du masque (façon sérigraphie)
  let guv = uvp + vec2f(2.0 / MASKW, 2.0 / MASKH);
  let gA = smoothstep(0.30, 0.70, max(
    max(
      textureSampleLevel(maskHead, maskSmp, guv, 0.0).r * sweep,
      max(textureSampleLevel(maskPrompt, maskSmp, guv, 0.0).r, textureSampleLevel(maskSub, maskSmp, guv, 0.0).r) * pSweep
    ),
    max(textureSampleLevel(mask6, maskSmp, guv, 0.0).r * w6, textureSampleLevel(mask7, maskSmp, guv, 0.0).r * w7) * sweep
  )) * 0.85;

  // ---- champ d'encre abstrait (le fond passe partout : pas de réserve)
  let lvl = clamp(pr.level, 0.0, 1.0);
  var covInk = smoothstep(0.50, 0.84, n01 + 0.12 * lvl + 0.55 * ring + 0.07 * energy + 1.05 * frontA);
  covInk = clamp(covInk * (0.45 + 0.55 * pr.gain), 0.0, 1.0);
  let f2 = fbm(flow * 2.2 + vec2f(w1 * 1.4 - tt * 0.30, w2 * 1.2 + 0.9), 4);
  let n02 = clamp(0.5 + 0.8 * f2, 0.0, 1.0);
  let covHot = smoothstep(0.69, 0.89, n02 + 0.20 * treb + 0.10 * pulse * lock + 0.06 * mid + (0.55 + 0.60 * br) * frontA);

  // ---- impression : encres plates + tramage ordonné
  let shade = mix(pr.cpaper.rgb, pr.cink.rgb, 0.42);
  var col = pr.cpaper.rgb;
  col = lay(col, shade, ink(covInk * 0.5, ig));
  col = lay(col, pr.cink.rgb, ink(covInk, by));
  col = lay(col, pr.chot.rgb, ink(covHot, by));

  // négatif de la scène : papier <-> encre, demi-teinte conservée, rouge inchangé
  var colI = pr.cink.rgb;
  colI = lay(colI, shade, ink(covInk * 0.5, ig));
  colI = lay(colI, pr.cpaper.rgb, ink(covInk, by));
  colI = lay(colI, pr.chot.rgb, ink(covHot, by));

  // typo : fantôme rouge sous la lettre, puis découpe négative
  col = lay(col, pr.chot.rgb, gA);
  let colField = col; // champ normal (fantôme compris)
  let colT = mix(colField, colI, tA); // typo en négatif
  let colNeg = mix(colI, colField, tA); // négatif global (champ inversé, typo en positif)
  col = mix(colT, colNeg, invAll); // explosion 26 -> 27 : inversion derrière le front (+ strobe brutal)

  // ---- poussière d'encre du compteur : les points suivent le roulis des chiffres (retard + fondu)
  let pt2 = vec2i(clamp(vec2i(center), vec2i(0), vec2i(i32(res.x) - 1, i32(res.y) - 1)));
  let pc = textureLoad(partTex, pt2, 0);
  let pm = clamp(pr.partMix, 0.0, 1.0);
  // r = halo de papier propre au point, g = encre, b = accent rouge (chaque point porte sa
  // propre marge de papier : le chiffre en points reste lisible sans aucune fenêtre réservée)
  let pPaper = clamp(pc.r, 0.0, 1.0) * pm;
  let pInk = clamp(pc.g, 0.0, 1.0) * pm;
  let pRed = clamp(pc.b, 0.0, 1.0) * pm;
  col = mix(col, pr.cpaper.rgb, pPaper);
  col = mix(col, pr.cink.rgb, pInk);
  col = mix(col, pr.chot.rgb, pRed);

  if (pr.pad1 > 2.5) {
    // debug : couche des particules seule (R = papier, G = encre, B = accent)
    return vec4f(pc.r, 0.15 + 0.85 * pc.g, 0.15 + 0.85 * pc.b, 1.0);
  }
  if (pr.pad1 > 1.5) {
    return vec4f(pr.cink.rgb, 1.0); // debug couleurs : cink
  }
  if (pr.pad1 > 0.5) {
    // debug : R = couverture typo (trame, pour mémoire), G = réserve héritée, B = fantôme AA
    let mtD = clamp(vec2i(floor(uvc * vec2f(MASKW, MASKH))), vec2i(0), vec2i(1023, 1705));
    let covT = max(textureLoad(maskHead, mtD, 0).r, max(textureLoad(mask6, mtD, 0).r * w6, textureLoad(mask7, mtD, 0).r * w7));
    let resT = textureLoad(maskRes, mtD, 0);
    return vec4f(covT, resT.g, gA, 1.0);
  }
  // ---- papier : vignette douce + grain
  let vg = 1.0 - 0.14 * smoothstep(0.50, 1.00, length(q));
  col = col * vg + vec3f(grain(center, 0.022));
  return vec4f(clamp(col, vec3f(0.0), vec3f(1.0)), 1.0);
}
