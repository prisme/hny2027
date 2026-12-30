// Roulis mécanique du dernier chiffre (sans état) : à `trans` 0 → 1, les points du « 6 »
// sortent par le haut de la fenêtre du chiffre pendant que ceux du « 7 » entrent par le bas
// (décalage vertical d'une hauteur de chiffre H, en UV), avec un léger tourbillon d'encre
// autour du centre du chiffre (basse / beat) et un peu de turbulence.
struct UpdU {
  grid: vec4f,   // cols, rows, cellPx, aspect (W/H)
  tr: vec4f,     // trans, temps, dt, H (hauteur du roulis, UV)
  au: vec4f,     // bass, beat, level, 0
  centre: vec4f, // centre du chiffre (UV), 0, 0
};

@group(0) @binding(0) var<uniform> uu: UpdU;
@group(0) @binding(1) var<storage, read_write> parts2: array<Particle>;

@compute @workgroup_size(64)
fn update(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  let cols = u32(uu.grid.x);
  let rows = u32(uu.grid.y);
  if (i >= cols * rows * 2u) {
    return;
  }
  var p = parts2[i];
  let kind = p.info.y;
  if (kind > 1.5) {
    return; // morte
  }
  let trans = uu.tr.x;
  let t = uu.tr.y;
  let H = uu.tr.w;
  let seed = p.info.x;
  let bass = uu.au.x;
  let beat = uu.au.y;
  let aspect = uu.grid.w;

  // poussière du compteur : même roulis que les chiffres imprimés, avec un léger retard par
  // particule et un fondu (elle existe surtout pendant le mouvement)
  let lag = 0.03 + 0.05 * seed;
  let tl = clamp((trans - 0.075 - lag) / 0.84, 0.0, 1.0);
  let e = tl * tl * (3.0 - 2.0 * tl);
  let s = e * H;
  var uv: vec2f;
  if (kind < 0.5) {
    uv = p.h26 - vec2f(0.0, s);
  } else {
    uv = p.h27 + vec2f(0.0, H - s);
  }
  let act = sin(PI * tl);
  let c = uu.centre.xy;
  let ar = vec2f(aspect, 1.0);
  var q = (uv - c) * ar;
  let dir = select(-1.0, 1.0, seed > 0.5);
  q = rot2(q, act * dir * (0.04 + 0.16 * bass + 0.14 * beat));
  q += vec2f(
    gnoise(q * 7.0 + vec2f(seed * 13.0, t * 0.30)),
    gnoise(q * 7.0 + vec2f(seed * 7.0 + 31.0, -t * 0.26))
  ) * act * 0.006 * (0.5 + bass);
  uv = c + q / ar;
  p.pos = uv;
  p.info.w = 0.85 * act; // poussière : fondu pendant le roulis
  parts2[i] = p;
}
