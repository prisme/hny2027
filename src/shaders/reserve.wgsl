// Masque de réserve : R = « 202 » dilaté, G = dernier chiffre (6 ou 7) dilaté.
// Deux canaux : pendant le roulis du compteur, la réserve du chiffre est remplacée par un halo feutré.
struct ResU { size: vec4f };
@group(0) @binding(0) var<uniform> ru: ResU;
@group(0) @binding(1) var mHead: texture_2d<f32>;
@group(0) @binding(2) var m6: texture_2d<f32>;
@group(0) @binding(3) var m7: texture_2d<f32>;

@vertex
fn shader_vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}

fn atH(px: vec2i, d: vec2i, lim: vec2i) -> f32 {
  let q = clamp(px + d, vec2i(0), lim);
  return clamp(textureLoad(mHead, q, 0).r, 0.0, 1.0);
}
fn atD(px: vec2i, d: vec2i, lim: vec2i) -> f32 {
  let q = clamp(px + d, vec2i(0), lim);
  return clamp(max(textureLoad(m6, q, 0).r, textureLoad(m7, q, 0).r), 0.0, 1.0);
}

@fragment
fn shader_fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let px = vec2i(pos.xy);
  let lim = vec2i(i32(ru.size.x) - 1, i32(ru.size.y) - 1);
  var vh = atH(px, vec2i(0, 0), lim);
  var vd = atD(px, vec2i(0, 0), lim);
  let offs = array<vec2i, 20>(
    vec2i(3, 0), vec2i(-3, 0), vec2i(0, 3), vec2i(0, -3),
    vec2i(3, 3), vec2i(-3, 3), vec2i(3, -3), vec2i(-3, -3),
    vec2i(6, 0), vec2i(-6, 0), vec2i(0, 6), vec2i(0, -6),
    vec2i(9, 0), vec2i(-9, 0), vec2i(0, 9), vec2i(0, -9),
    vec2i(12, 0), vec2i(-12, 0), vec2i(0, 12), vec2i(0, -12)
  );
  for (var i = 0; i < 20; i++) {
    vh = max(vh, atH(px, offs[i], lim));
    vd = max(vd, atD(px, offs[i], lim));
  }
  return vec4f(vh, vd, 0.0, 1.0);
}