// Semis des particules : deux particules par cellule d'impression — une par point du « 6 »
// (which = 0, kind 0 : sort) et une par point du « 7 » (which = 1, kind 1 : entre).
// Le « 202 » reste imprimé par le masque tête : seuls les points du dernier chiffre voyagent
// (compteur mécanique). Même règle de tramage que la passe d'impression -> passation exacte.
struct SeedU {
  grid: vec4f, // cols, rows, cellPx (px appareil), aspect (W/H)
  res: vec4f,  // W, H, 0, 0
  mask: vec4f, // MASKW, MASKH, 0, 0
};

@group(0) @binding(0) var<uniform> su: SeedU;
@group(0) @binding(1) var mask6: texture_2d<f32>;
@group(0) @binding(2) var mask7: texture_2d<f32>;
@group(0) @binding(3) var<storage, read_write> parts: array<Particle>;

@compute @workgroup_size(64)
fn seed(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  let cell = i >> 1u;
  let which = i & 1u;
  let cols = u32(su.grid.x);
  let rows = u32(su.grid.y);
  if (cell >= cols * rows) {
    return;
  }
  let gx = cell % cols;
  let gy = cell / cols;
  let g = vec2f(f32(gx), f32(gy));
  let center = (g + 0.5) * su.grid.z;
  let uvc = center / su.res.xy;

  let mt = clamp(vec2i(floor(uvc * su.mask.xy)), vec2i(0), vec2i(i32(su.mask.x) - 1, i32(su.mask.y) - 1));
  let cov = select(textureLoad(mask6, mt, 0).r, textureLoad(mask7, mt, 0).r, which == 1u);
  let by = bayer8(g);
  let ink = cov > by;

  let h = hash22(g + vec2f(3.1, 7.7) + vec2f(f32(which) * 5.3, f32(which) * 1.9));
  let cls = select(0.0, 1.0, hash12(g + 29.0 + f32(which) * 7.0) < 0.12);

  var p: Particle;
  p.vel = vec2f(0.0);
  p.pos = vec2f(-1.0);
  p.h26 = vec2f(-1.0);
  p.h27 = vec2f(-1.0);
  p.info = vec4f(h.x, 3.0, 0.0, 0.0); // morte par défaut
  if (ink) {
    // which = 0 : point du 6 (kind 0) ; which = 1 : point du 7 (kind 1)
    p.h26 = uvc;
    p.h27 = uvc;
    p.info = vec4f(h.x, select(0.0, 1.0, which == 1u), cls, 1.0);
    p.pos = uvc;
  }
  parts[i] = p;
}
