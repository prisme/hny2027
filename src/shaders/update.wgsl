// Mise à jour des particules (sans état) : progression trans 0..1, tourbillon, contraction, turbulence.

struct UpdU {
  grid: vec4f, // cols, rows, cellPx, aspect (W/H)
  tr: vec4f,   // trans, temps, dt, 0
  au: vec4f,   // bass, beat, level, 0
};

@group(0) @binding(0) var<uniform> uu: UpdU;
@group(0) @binding(1) var<storage, read_write> parts2: array<Particle>;

@compute @workgroup_size(64)
fn update(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  let cols = u32(uu.grid.x);
  let rows = u32(uu.grid.y);
  if (i >= cols * rows) {
    return;
  }
  var p = parts2[i];
  let kind = p.info.y;
  if (kind > 2.5) {
    return; // morte
  }
  let trans = uu.tr.x;
  let t = uu.tr.y;
  let seed = p.info.x;
  let bass = uu.au.x;
  let beat = uu.au.y;
  let level = uu.au.z;
  let aspect = uu.grid.w;

  if (trans <= 0.0001) {
    p.pos = p.h26;
    p.info.w = 1.0;
    parts2[i] = p;
    return;
  }
  if (trans >= 0.9999) {
    p.pos = p.h27;
    parts2[i] = p;
    return;
  }

  // décalage par particule : la nuée part en vague
  let stagger = 0.30;
  let local = clamp((trans - seed * stagger) / (1.0 - stagger), 0.0, 1.0);
  let e = local * local * (3.0 - 2.0 * local);
  var uv = mix(p.h26, p.h27, e);

  // tourbillon en espace isotrope (uv * (aspect, 1)), contraction vers le centre, turbulence
  let act = sin(PI * local);
  let c = vec2f(0.5);
  let ar = vec2f(aspect, 1.0);
  var q = (uv - c) * ar;
  let dir = select(-1.0, 1.0, seed > 0.5);
  let ang = act * dir * (1.05 + 2.1 * bass + 1.3 * beat);
  q = rot2(q, ang);
  q *= 1.0 - 0.26 * act * (0.35 + 0.65 * level);
  let tb = vec2f(
    gnoise(q * 5.0 + vec2f(seed * 13.0, t * 0.35)),
    gnoise(q * 5.0 + vec2f(seed * 7.0 + 31.0, -t * 0.30))
  );
  q += tb * act * 0.040 * (0.5 + bass);
  uv = c + q / ar;
  p.pos = uv;

  var a = 1.0;
  if (kind == 1.0) {
    a = 1.0 - smoothstep(0.35, 0.80, local);
  } else if (kind == 2.0) {
    a = smoothstep(0.20, 0.60, local);
  }
  p.info.w = a;
  parts2[i] = p;
}
