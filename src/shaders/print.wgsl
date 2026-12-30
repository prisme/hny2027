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
  extra2: vec4f, // x > 0.5 : typo sans aliasing (contraste avec le fond tramé)
};

@group(0) @binding(0) var<uniform> fr: Frame;
@group(0) @binding(1) var<uniform> pr: Params;
@group(0) @binding(2) var maskHead: texture_2d<f32>; // « 202 » (toujours imprimé)
@group(0) @binding(3) var mask6: texture_2d<f32>;    // dernier chiffre : 6
@group(0) @binding(4) var mask7: texture_2d<f32>;    // dernier chiffre : 7
@group(0) @binding(5) var partTex: texture_2d<f32>;
@group(0) @binding(6) var maskRes: texture_2d<f32>;
@group(0) @binding(7) var maskSmp: sampler;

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

  // ---- champ abstrait : encre qui coule, réactive au son
  let pt = vec2f((fr.pointer.x - 0.5) * pr.aspect, (0.5 - fr.pointer.y));
  let tt = t * (0.30 + 0.34 * tempo * lock + 0.08 * level);
  let flow = q * 1.45 + pt * 0.55;
  let w1 = fbm(flow + vec2f(0.0, tt * 0.35), 4);
  let w2 = fbm(flow * 1.65 + vec2f(w1 * 1.1 + tt * 0.22, -tt * 0.18), 4);
  let amp = 0.50 + 0.55 * bass + 0.30 * pulse * lock;
  let f = fbm(flow * 1.10 + vec2f(w2, w1) * amp + vec2f(0.37, -0.11), 5);
  let n01 = clamp(0.5 + 0.8 * f, 0.0, 1.0);

  // anneau de beat : un front qui part du centre à chaque temps, déformé par le flux
  let rq = length(q + vec2f(w2, w1) * 0.09);
  let rr = 0.06 + 0.66 * phase;
  let ring = exp(-pow((rq - rr) / 0.055, 2.0)) * (0.20 + 0.80 * pulse * lock);

  // ---- typographie : masques 2026 / 2027
  let mt = clamp(vec2i(floor(uvc * vec2f(MASKW, MASKH))), vec2i(0), vec2i(1023, 1705));
  let head = textureLoad(maskHead, mt, 0).r;
  let d6 = textureLoad(mask6, mt, 0).r;
  let d7 = textureLoad(mask7, mt, 0).r;
  // compteur mécanique : le « 202 » reste imprimé ; le 6 s'efface quand ses points décollent,
  // le 7 se réimprime quand ils se posent (les points roulent dans la fenêtre du chiffre)
  // bascule NETTE : le 6 imprimé cède la place aux points (mêmes cellules, semis pris sur le
  // masque au repos), puis les points posés en 7 rendent la main au 7 imprimé. Pas de fondu tramé.
  let w6 = 1.0 - step(0.075, trans);
  let w7 = step(0.945, trans);
  let covText = max(head, max(d6 * w6, d7 * w7));

  // révélation de la typo : balayage haut -> bas (sweepPos < 0 : rien du tout — aperçu avant le play)
  let sweepPos = pr.extra2.y;
  let sweep = smoothstep(0.0, 0.16, sweepPos - uvc.y);

  // zone calme autour de l'année : réserve des glyphes (R tête, G dernier chiffre) ; pendant le
  // roulis la réserve du chiffre laisse place à un HALO FEUTRÉ autour de la case du compteur
  // (plus de rectangle net : fondu sur ~30 px du masque)
  let muv = uvc * vec2f(MASKW, MASKH);
  let w = pr.extra;
  let ex = min(min(muv.x - (w.x - 20.0), (w.z + 20.0) - muv.x), min(muv.y - (w.y - 20.0), (w.w + 20.0) - muv.y));
  let halo = smoothstep(0.0, 30.0, ex);
  let winMix = smoothstep(0.06, 0.10, trans) * (1.0 - smoothstep(0.93, 0.97, trans));
  let resTex = textureLoad(maskRes, mt, 0);
  // en typo AA (négatif), le fond n'est PAS épargné autour des lettres : il passe dessous et
  // c'est son négatif qui s'affiche dans la lettre. Seule l'ouverture du compteur reste calme.
  let tyAA = pr.extra2.x > 0.5;
  let resGlyph = max(resTex.r, resTex.g * (1.0 - winMix));
  let reserve = select(max(resGlyph, halo * winMix), halo * winMix, tyAA) * sweep;

  var covInk = smoothstep(0.50, 0.84, n01 + 0.12 * level + 0.55 * ring + 0.07 * energy);
  covInk = covInk * (1.0 - 0.96 * reserve);
  covInk = clamp(covInk * (0.45 + 0.55 * pr.gain), 0.0, 1.0);

  // accents rouges : deuxième champ, gaté par les aigus et le beat
  let f2 = fbm(flow * 2.2 + vec2f(w1 * 1.4 - tt * 0.30, w2 * 1.2 + 0.9), 4);
  let n02 = clamp(0.5 + 0.8 * f2, 0.0, 1.0);
  var covHot = smoothstep(0.69, 0.89, n02 + 0.20 * treb + 0.10 * pulse * lock + 0.06 * mid);
  covHot = covHot * (1.0 - 0.97 * reserve);

  // fantôme rouge de la typo, décalé de deux pas (façon sérigraphie)
  let mts = clamp(mt + vec2i(2, 2), vec2i(0), vec2i(1023, 1705));
  let gh = textureLoad(maskHead, mts, 0).r;
  let g6 = textureLoad(mask6, mts, 0).r;
  let g7 = textureLoad(mask7, mts, 0).r;
  let covGhost = max(gh, max(g6 * w6, g7 * w7)) * 0.6;

  // ---- impression : encres plates + tramage ordonné
  let shade = mix(pr.cpaper.rgb, pr.cink.rgb, 0.42);
  var col = pr.cpaper.rgb;
  col = lay(col, shade, ink(covInk * 0.5, ig));
  col = lay(col, pr.cink.rgb, ink(covInk, by));
  col = lay(col, pr.chot.rgb, ink(covHot, by));

  // ---- typographie : deux rendus, tous deux révélés par le balayage (`sweep`)
  //  * AA (défaut) : glyphes échantillonnés au pixel (SDF bilinéaire + couverture lissée) et
  //    NÉGATIF de la scène à l'intérieur : le papier devient encre, l'encre devient papier, le
  //    rouge reste rouge — la typo est une découpe dans l'impression, pas un calque posé dessus.
  //  * tramé (?typo=dither) : mêmes points de trame que le fond.
  if (tyAA) {
    let uvp = pos.xy / res;
    let headA = textureSampleLevel(maskHead, maskSmp, uvp, 0.0).r;
    let d6A = textureSampleLevel(mask6, maskSmp, uvp, 0.0).r;
    let d7A = textureSampleLevel(mask7, maskSmp, uvp, 0.0).r;
    let covAA = max(headA, max(d6A * w6, d7A * w7));
    let tA = smoothstep(0.30, 0.70, covAA) * sweep;
    // fantôme rouge : même typo décalée de 2 px du masque (façon sérigraphie)
    let guv = uvp + vec2f(2.0 / MASKW, 2.0 / MASKH);
    let gA = smoothstep(0.30, 0.70, max(
      textureSampleLevel(maskHead, maskSmp, guv, 0.0).r,
      max(textureSampleLevel(mask6, maskSmp, guv, 0.0).r * w6, textureSampleLevel(mask7, maskSmp, guv, 0.0).r * w7)
    )) * sweep * 0.85;
    // négatif : papier -> encre, encre -> papier, demi-teinte conservée, rouge inchangé
    var colI = pr.cink.rgb;
    colI = lay(colI, shade, ink(covInk * 0.5, ig));
    colI = lay(colI, pr.cpaper.rgb, ink(covInk, by));
    colI = lay(colI, pr.chot.rgb, ink(covHot, by));
    col = lay(col, pr.chot.rgb, gA);
    col = mix(col, colI, tA);
  } else {
    col = lay(col, pr.chot.rgb, ink(covGhost * sweep, by));
    col = lay(col, pr.cink.rgb, ink(covText * sweep, by));
  }

  // ---- particules (pré-multipliées) par-dessus
  let pt2 = vec2i(clamp(vec2i(center), vec2i(0), vec2i(i32(res.x) - 1, i32(res.y) - 1)));
  let pc = textureLoad(partTex, pt2, 0);
  let pm = clamp(pr.partMix, 0.0, 1.0);
  col = col * (1.0 - pc.a * pm) + pc.rgb * pm;

  if (pr.pad1 > 2.5) {
    // debug : couche des particules seule (alpha en gris, encre en couleur)
    return vec4f(pc.rgb + vec3f(pc.a * 0.55) * (1.0 - clamp(pc.rgb, vec3f(0.0), vec3f(1.0))), 1.0);
  }
  if (pr.pad1 > 1.5) {
    return vec4f(pr.cink.rgb, 1.0); // debug couleurs : cink
  }
  if (pr.pad1 > 0.5) {
    return vec4f(covText, reserve, covGhost, 1.0); // debug : R = texte, G = réserve, B = fantôme
  }
  // ---- papier : vignette douce + grain
  let vg = 1.0 - 0.14 * smoothstep(0.50, 1.00, length(q));
  col = col * vg + vec3f(grain(center, 0.022));
  return vec4f(clamp(col, vec3f(0.0), vec3f(1.0)), 1.0);
}
