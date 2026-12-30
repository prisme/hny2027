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

  // roulis : de trans 0.075 (points du 6 en place) à 0.915 (points du 7 posés), ease in-out
  let roll = clamp((trans - 0.075) / 0.84, 0.0, 1.0);
  let e = roll * roll * (3.0 - 2.0 * roll);
  let s = e * H;
  var uv: vec2f;
  if (kind < 0.5) {
    uv = p.h26 - vec2f(0.0, s); // le 6 monte et sort par le haut de la fenêtre
  } else {
    uv = p.h27 + vec2f(0.0, H - s); // le 7 entre par le bas et monte à sa place
  }

  let act = sin(PI * clamp((trans - 0.075) / 0.84, 0.0, 1.0)); // 0 aux deux bouts : passation exacte
  let c = uu.centre.xy;
  let ar = vec2f(aspect, 1.0);
  var q = (uv - c) * ar;
  let dir = select(-1.0, 1.0, seed > 0.5);
  q = rot2(q, act * dir * (0.10 + 0.45 * bass + 0.35 * beat));
  q += vec2f(
    gnoise(q * 7.0 + vec2f(seed * 13.0, t * 0.30)),
    gnoise(q * 7.0 + vec2f(seed * 7.0 + 31.0, -t * 0.26))
  ) * act * 0.013 * (0.5 + bass);
  uv = c + q / ar;
  p.pos = uv;
  p.info.w = 1.0;
  parts2[i] = p;
}
