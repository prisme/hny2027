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

  // Deux flux, tourbillon compact autour du centre du chiffre :
  //   A (points du 6) : tourbillon puis fondu (actif trans 0,075 -> 0,55)
  //   B (points du 7) : tourbillon qui s'apaise en arrivant, alpha qui monte (0,40 -> 0,93)
  // Aucune fenêtre, aucun cadre : la matière reste dans l'empreinte du chiffre.
  let c = uu.centre.xy;
  let ar = vec2f(aspect, 1.0);
  let dir = select(-1.0, 1.0, seed > 0.5);
  var uv: vec2f;
  var act: f32;
  var al: f32;
  if (kind < 0.5) {
    act = sin(PI * clamp((trans - 0.075) / 0.48, 0.0, 1.0));
    al = 1.0 - smoothstep(0.26, 0.50, trans);
    uv = p.h26;
  } else {
    act = sin(PI * clamp((trans - 0.40) / 0.53, 0.0, 1.0));
    al = smoothstep(0.42, 0.62, trans);
    uv = p.h27;
  }
  var q = (uv - c) * ar;
  q = rot2(q, act * dir * (0.07 + 0.11 * bass + 0.09 * beat)); // léger : la forme du chiffre tient
  q += vec2f(
    gnoise(q * 7.0 + vec2f(seed * 13.0, t * 0.30)),
    gnoise(q * 7.0 + vec2f(seed * 7.0 + 31.0, -t * 0.26))
  ) * act * 0.005 * (0.5 + bass);
  uv = c + q / ar;
  p.pos = uv;
  p.info.w = al;
  parts2[i] = p;
}
