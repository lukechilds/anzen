import CoreMotion
import ExpoModulesCore
import MetalKit
import MetalPerformanceShaders
import UIKit

// The landscape behind the wallet and the vault: one field of points that is hills at dawn (the
// wallet), a peak at night (the vault, locked) and the same peak under an aurora (the vault,
// open). Every scene is a set of numbers, so any two blend, and moving between them morphs the
// land in place while the sky changes behind it. The browser emulator draws the same thing on a
// canvas (src/ui/Landscape.web.tsx); the numbers here are that file's.
//
// Everything is in the design's own units, a screen 390 points wide, and scaled to the view.

private let W: Float = 390, F: Float = 390 * 1.15, STEP: Float = 0.034, ZN: Float = 0.3, ZF: Float = 4.9
private let NZ = Int(((ZF - ZN) / STEP).rounded(.down)) + 1
// How far past each edge of the screen the land is drawn, as a share of the screen's width at
// that depth: room for the camera to lean to either side without running out of land.
private let REACH: Float = 1.24
private let NX = Int((W / 2 / F * ZF * REACH / STEP).rounded(.up))
private let COLS = 2 * NX + 1
private let EYE: Float = 318, CAM: Float = 0.42
// How far past each edge of the screen the land is worked out, for a turned camera to look into.
private let PAD = 16
// How many pixels wide the scene is drawn to be blurred. Blurred that far, it needs no more.
private let SOFT_WIDE: Float = 96
// A page's backdrop is the picture's middle, drawn larger and blurred by this many of the
// design's points as seen on the screen: the wallet's dawn much further than the vault's night,
// which has less in it to lose. It is blurred by that much less before it is enlarged. Its
// lightness is one number: below nothing it is that share of the way to near-black, above it
// that much brighter.
private func softBlur(_ scene: String) -> Float { scene == "wallet" ? 221 : 73 }
private func softZoom(_ blur: Float) -> Float { 1 + blur / 180 }
private let SOFT_LIGHT: Float = -0.1
// How many stars the night has. Fewer than half are out at any moment.
private let STARS = 130

// The same generator as the browser's, so both draw the same land.
private struct Random {
  var seed: UInt32
  mutating func next() -> Float {
    seed = seed &+ 0x6D2B79F5
    var t = (seed ^ (seed >> 15)) &* (1 | seed)
    t = (t &+ ((t ^ (t >> 7)) &* (61 | t))) ^ t
    return Float(Double(t ^ (t >> 14)) / 4294967296.0)
  }
}

private struct Noise {
  var waves: [(kx: Float, kz: Float, p: Float, a: Float)] = []
  var total: Float = 0
  init(seed: UInt32) {
    var r = Random(seed: seed)
    for _ in 0..<9 {
      let kx = (r.next() * 2 - 1) * 3.4, kz = (r.next() * 2 - 1) * 3.4, p = r.next() * 6.28, a = 0.4 + r.next()
      waves.append((kx, kz, p, a))
    }
    total = waves.reduce(0) { $0 + $1.a }
  }
  func at(_ x: Float, _ z: Float) -> Float {
    var sum: Float = 0
    for w in waves { sum += w.a * sin(w.kx * x + w.kz * z + w.p) }
    return sum / total
  }
}

private func clamp(_ v: Float, _ lo: Float, _ hi: Float) -> Float { v < lo ? lo : v > hi ? hi : v }
private func crest(_ v: Float) -> Float { let c = 1 - abs(v); return c * c }

// Both shapes, sampled once on the same grid. Morphing is then a blend of two numbers per point.
private struct Land {
  var hills: [Float], peak: [Float]
  var stars: [(x: Float, y: Float, r: Float, a: Float, w: Float, p: Float)] = []

  init() {
    let n3 = Noise(seed: 3), n7 = Noise(seed: 7)
    // The peak: a wide, smooth base that runs into the floor, with broken rock and small tops
    // from about halfway up. horns are lesser summits: x, z, height, width.
    let horns: [(Float, Float, Float, Float)] = [(0.19, 2.3, 1.03, 0.2), (-0.2, 2.3, 0.96, 0.18), (-0.42, 2.32, 0.8, 0.25), (0.5, 2.34, 0.7, 0.22), (0.76, 2.36, 0.46, 0.2), (-0.7, 2.36, 0.48, 0.22)]
    func peakAt(_ x: Float, _ z: Float) -> Float {
      let dz = z - 2.3, ex = x * (x < 0 ? 0.98 : 1.08), ez = dz * (dz < 0 ? 1.12 : 0.78)
      let r = hypot(ex, ez), angle = atan2(ez, ex)
      let spurs = crest(sin(2.5 * angle + 0.7 + 0.5 * n3.at(x * 0.9, z * 0.9))) + 0.55 * crest(sin(5.5 * angle + 2.1 + 0.9 * n7.at(x * 1.4, z * 1.4)))
      let cone = max(0, 1 - r / (1.4 + 0.12 * spurs)), mid = cone * (1 - cone) * 4
      let high = clamp((cone - 0.22) / 0.4, 0, 1), rough = 2.1 * (high * high * (3 - 2 * high))
      let crags = rough * (0.13 * crest(n3.at(x * 2.6 + 1, z * 2.6)) * (0.25 + cone) + 0.16 * (crest(n7.at(x * 3.3 + 5, z * 3.3)) - 0.3) * mid + 0.05 * n3.at(x * 5.2, z * 5.2) * cone)
      let main = 1.2 * pow(cone, 2) * (1 + 0.1 * n3.at(x * 1.3 + 4, z * 1.3)) + crags
      var top: Float = 0
      for h in horns { top = max(top, h.2 * max(0, 1 - hypot(x - h.0, (z - h.1) * 0.85) / h.3)) }
      let ridge = 0.2 * max(0, 1 - abs(dz) / 1.5) * (0.55 + 0.45 * sin(x * 2.1 + 1.2))
      let shoulders = 0.62 * exp(-(pow(x + 1.55, 2) / 0.5 + pow(z - 3.5, 2) / 0.7)) + 0.5 * exp(-(pow(x - 1.7, 2) / 0.6 + pow(z - 3.8, 2) / 0.6))
      return max(main, top + 0.5 * crags) + ridge * 0.7 + shoulders
    }
    func hillsAt(_ x: Float, _ z: Float) -> Float {
      0.13 + 0.17 * n7.at(x * 0.8, z * 0.8) + 0.07 * n7.at(x * 2.2 + 3, z * 2.2)
        + 0.5 * exp(-(pow(x + 1.5, 2) / 1.4 + pow(z - 3.7, 2) / 1.1)) + 0.36 * exp(-(pow(x - 1.7, 2) / 1.1 + pow(z - 3.2, 2) / 0.9))
    }
    // The floor in front is the same in every scene. The hills replace it further back; the
    // peak is added on top of it, so it only ever rises.
    func floorAt(_ x: Float, _ z: Float) -> Float { 0.1 + 0.045 * n7.at(x * 0.8, z * 0.8) + 0.025 * n7.at(x * 2.2 + 3, z * 2.2) }
    hills = [Float](repeating: 0, count: COLS * NZ)
    peak = hills
    for iz in 0..<NZ {
      let z = ZN + Float(iz) * STEP, t = clamp((z - 0.95) / 0.5, 0, 1), up = t * t * (3 - 2 * t)
      for ix in -NX...NX {
        let i = ix + NX + iz * COLS, x = Float(ix) * STEP, floor = floorAt(x, z)
        hills[i] = floor + up * (hillsAt(x, z) - floor)
        peak[i] = floor + up * max(0, peakAt(x, z))
      }
    }
    var r = Random(seed: 77)
    // Small, and each on its own beat: `w` is how many times a millisecond it comes round (once in
    // four to ten seconds), `p` where in that it starts.
    for _ in 0..<STARS {
      let x = r.next() * W, y = r.next() * 330, radius = 0.3 + r.next() * 0.5, a = 0.35 + r.next() * 0.6, w = 0.0001 + r.next() * 0.00015, p = r.next() * 50
      stars.append((x, y, radius, a, w, p))
    }
  }
}

// m: how far the hills have risen into the peak. lo and hi: the points' colours in shade and in
// light. g0 and g1: the ground under them. skies: how much of each sky shows (dawn, night with a
// glow behind the peak, plain night, aurora).
private struct Look: Equatable {
  var m: Float, lo: SIMD3<Float>, hi: SIMD3<Float>, g0: SIMD3<Float>, g1: SIMD3<Float>, bg: SIMD3<Float>
  var light: SIMD3<Float>, dim: Float, stars: Float, aurora: Float, skies: SIMD4<Float>

  static func hex(_ value: UInt32) -> SIMD3<Float> {
    SIMD3(Float((value >> 16) & 255), Float((value >> 8) & 255), Float(value & 255)) / 255
  }
  static let scenes: [String: Look] = [
    "wallet": Look(m: 0, lo: hex(0x4A2C86), hi: hex(0xFFC6A0), g0: hex(0x22123F), g1: hex(0x0C0A13), bg: hex(0x0C0A13), light: SIMD3(0.55, 0.5, 0.62), dim: 1, stars: 0, aurora: 0, skies: SIMD4(1, 0, 0, 0)),
    "locked": Look(m: 1, lo: hex(0x22272C), hi: hex(0xA3B0BD), g0: hex(0x07090B), g1: hex(0x08090B), bg: hex(0x08090B), light: SIMD3(-0.58, 0.6, -0.48), dim: 0.7, stars: 1, aurora: 0, skies: SIMD4(0, 1, 0, 0)),
    "open": Look(m: 1, lo: hex(0x0E5546), hi: hex(0xC4FFE6), g0: hex(0x061F1A), g1: hex(0x07100E), bg: hex(0x07100E), light: SIMD3(-0.58, 0.6, -0.48), dim: 1, stars: 0, aurora: 1, skies: SIMD4(0, 0, 0, 1)),
    // Before there is a vault, and before there is a wallet: the hills at night.
    "first": Look(m: 0, lo: hex(0x2B2548), hi: hex(0xA79FC6), g0: hex(0x100D1E), g1: hex(0x08090B), bg: hex(0x08090B), light: SIMD3(-0.3, 0.6, -0.5), dim: 0.75, stars: 1, aurora: 0, skies: SIMD4(0, 0, 1, 0)),
  ]
  static func blend(_ a: Look, _ b: Look, _ t: Float) -> Look {
    func mix<T: SIMD>(_ x: T, _ y: T) -> T where T.Scalar == Float { x + (y - x) * t }
    return Look(m: a.m + (b.m - a.m) * t, lo: mix(a.lo, b.lo), hi: mix(a.hi, b.hi), g0: mix(a.g0, b.g0), g1: mix(a.g1, b.g1), bg: mix(a.bg, b.bg),
                light: mix(a.light, b.light), dim: a.dim + (b.dim - a.dim) * t, stars: a.stars + (b.stars - a.stars) * t,
                aurora: a.aurora + (b.aurora - a.aurora) * t, skies: mix(a.skies, b.skies))
  }
}

// What the sky's shader is told each frame. Laid out to match `Frame` in the shader source.
private struct Frame {
  var skies: SIMD4<Float>
  var bg: SIMD4<Float>
  // Drawable size in pixels, pixels per design unit, and the time in milliseconds.
  var size: SIMD4<Float>
  // Aurora amount, then how far the sky has moved with the camera's turn (across, down).
  var more: SIMD4<Float>
}

private let shaders = """
#include <metal_stdlib>
using namespace metal;

struct Frame { float4 skies; float4 bg; float4 size; float4 more; };

struct SkyOut { float4 position [[position]]; };
vertex SkyOut sky_vertex(uint id [[vertex_id]]) {
  float2 corner = float2((id << 1) & 2, id & 2);
  SkyOut out; out.position = float4(corner * 2 - 1, 0, 1); return out;
}

static float seg(float t, float a, float b) { return clamp((t - a) / (b - a), 0.0, 1.0); }
static float3 rgb(float r, float g, float b) { return float3(r, g, b) / 255.0; }
// A glow over a sky, as a radial gradient is laid over a linear one: premultiplied, source over.
static float3 over(float4 glow, float3 sky) { return glow.rgb + sky * (1 - glow.a); }
// Distance from a glow's centre, 1 at its edge. Sizes are fractions of the sky (390 by 560).
static float glow_d(float2 p, float2 centre, float2 radii) { return length((p - centre * float2(390, 560)) / (radii * float2(390, 560))); }
static float4 glow2(float d, float3 c, float a) { float k = clamp(1 - d, 0.0, 1.0) * a; return float4(c * k, k); }
static float4 glow3(float d, float3 c0, float a0, float3 c1, float a1, float s) {
  if (d >= 1) return float4(0);
  if (d < s) return mix(float4(c0 * a0, a0), float4(c1 * a1, a1), d / s);
  float k = a1 * (1 - (d - s) / (1 - s)); return float4(c1 * k, k);
}

static float3 dawn(float2 p) {
  float t = p.y / 560;
  float3 c = rgb(18, 12, 54);
  c = mix(c, rgb(46, 26, 114), seg(t, 0, .22)); c = mix(c, rgb(107, 46, 150), seg(t, .22, .38)); c = mix(c, rgb(184, 69, 127), seg(t, .38, .5));
  c = mix(c, rgb(232, 106, 95), seg(t, .5, .57)); c = mix(c, rgb(42, 22, 63), seg(t, .57, .62));
  return over(glow3(glow_d(p, float2(.74, .54), float2(.46, .20)), rgb(255, 196, 142), 1, rgb(255, 150, 110), .55, .38), c);
}
static float3 night_glow(float2 p) {
  float t = p.y / 560;
  float3 c = mix(mix(rgb(5, 7, 10), rgb(11, 16, 22), seg(t, 0, .5)), rgb(8, 9, 11), seg(t, .5, 1));
  return over(glow3(glow_d(p, float2(.5, .44), float2(.95, .58)), rgb(98, 122, 158), .25, rgb(98, 122, 158), .09, .55), c);
}
static float3 night(float2 p) {
  float t = p.y / 560;
  float3 c = mix(mix(rgb(5, 6, 8), rgb(10, 13, 17), seg(t, 0, .5)), rgb(8, 9, 11), seg(t, .5, 1));
  return over(glow2(glow_d(p, float2(.5, .58), float2(.60, .30)), rgb(120, 140, 160), .16), c);
}
static float3 aurora_sky(float2 p) {
  float t = p.y / 560;
  float3 c = rgb(3, 11, 16);
  c = mix(c, rgb(4, 22, 26), seg(t, 0, .3)); c = mix(c, rgb(6, 38, 32), seg(t, .3, .58)); c = mix(c, rgb(7, 16, 14), seg(t, .58, 1));
  return over(glow2(glow_d(p, float2(.5, .6), float2(.60, .34)), rgb(40, 190, 150), .34), c);
}

// One curtain of the aurora: a soft band of light that follows a slow wave and drifts.
static float4 curtain(float2 p, float amount, float ms, float y0, float sway, float k, float phase, float len0, float speed, float3 colour) {
  float drift = ms * speed;
  float y = y0 + sway * sin(p.x * k + phase + drift) + 14 * sin(p.x * .05 + phase + drift * 2.3);
  float len = len0 * (.35 + .65 * amount);
  // Rays of uneven strength side by side, blurred into each other until only a slow unevenness is left.
  float streak = .75 + .05 * sin(p.x * .13 + phase * 3.1) + .04 * sin(p.x * .071 + phase * 1.7);
  float strength = amount * (.25 + .75 * abs(sin(p.x * .021 + phase * 2 + drift * 1.4)) * streak);
  float u = (p.y - (y - len)) / (len + 26);
  float shape = smoothstep(-.05, .75, u) * (1 - smoothstep(.72, 1.14, u));
  float a = clamp(.7 * strength * shape, 0.0, 1.0);
  return float4(colour * a, a);
}

fragment float4 sky_fragment(SkyOut in [[stage_in]], constant Frame &frame [[buffer(0)]]) {
  float2 p = in.position.xy / frame.size.z - frame.more.yz;
  float3 c = frame.bg.rgb;
  if (p.y < 560) {
    if (frame.skies.x > .001) c = mix(c, dawn(p), frame.skies.x);
    if (frame.skies.y > .001) c = mix(c, night_glow(p), frame.skies.y);
    if (frame.skies.z > .001) c = mix(c, night(p), frame.skies.z);
    if (frame.skies.w > .001) c = mix(c, aurora_sky(p), frame.skies.w);
    float amount = frame.more.x;
    if (amount > .01) {
      float ms = frame.size.w;
      float4 light = curtain(p, amount, ms, 150, 46, .011, 1.2, 150, .00021, rgb(70, 255, 170));
      float4 next = curtain(p, amount, ms, 96, 30, .017, 4, 110, -.00016, rgb(90, 200, 255));
      light = next + light * (1 - next.a);
      next = curtain(p, amount, ms, 210, 36, .009, 2.6, 90, .00012, rgb(160, 120, 255));
      light = next + light * (1 - next.a);
      // Light adds to the sky without burning it out.
      c = c + light.rgb - c * light.rgb;
    }
  }
  return float4(c, 1);
}

struct GroundIn { float2 position; float4 colour; };
struct GroundOut { float4 position [[position]]; float4 colour; };
vertex GroundOut ground_vertex(uint id [[vertex_id]], const device GroundIn *vertices [[buffer(0)]], constant Frame &frame [[buffer(1)]]) {
  GroundOut out;
  float2 pixel = vertices[id].position * frame.size.z;
  out.position = float4(pixel.x / frame.size.x * 2 - 1, 1 - pixel.y / frame.size.y * 2, 0, 1);
  out.colour = vertices[id].colour;
  return out;
}
fragment float4 ground_fragment(GroundOut in [[stage_in]]) { return in.colour; }

// The picture again, blurred until only its colours are left: a page's backdrop. It is drawn
// small and blurred there, and its middle is stretched over the screen here. A little colour is added
// back and a little light taken away, so white text reads on it; the grain hides the steps that
// stretching eight-bit colour so far would show. `more.w` is how much larger the picture is drawn.
fragment float4 soft_fragment(SkyOut in [[stage_in]], texture2d<float> picture [[texture(0)]], constant Frame &frame [[buffer(0)]]) {
  constexpr sampler smooth(filter::linear, address::clamp_to_edge);
  float3 c = picture.sample(smooth, .5 + (in.position.xy / frame.size.xy - .5) / max(frame.more.w, 1.0)).rgb;
  float grey = dot(c, float3(.299, .587, .114));
  c = mix(float3(grey), c, 1.3);
  c = mix(c, rgb(10, 8, 20), \(max(0, -SOFT_LIGHT))) * \(1 + max(0, SOFT_LIGHT));
  float grain = fract(sin(dot(in.position.xy, float2(12.9898, 78.233))) * 43758.5453) - .5;
  c = clamp(c + grain / 255.0, 0.0, 1.0);
  float a = frame.more.w > 0.0 ? 1.0 : 0.0;
  return float4(c * a, a);
}

// The picture as another landscape on screen has just drawn it: for the copy laid over the content.
fragment float4 copy_fragment(SkyOut in [[stage_in]], texture2d<float> picture [[texture(0)]]) {
  constexpr sampler exact(filter::nearest, address::clamp_to_edge);
  return float4(picture.sample(exact, in.position.xy / float2(picture.get_width(), picture.get_height())).rgb, 1);
}

// x, y and radius in design units, and whether it is land; then the colour, not yet multiplied
// by its alpha. Land is given where it is looking straight ahead, which does not change from one
// frame to the next, and is moved here to where the turned camera sees it. A star only moves
// with the sky.
struct Dot { float4 place; float4 colour; };
struct DotOut { float4 position [[position]]; float4 colour; float2 offset; float radius; };
vertex DotOut dot_vertex(uint id [[vertex_id]], uint instance [[instance_id]], const device Dot *dots [[buffer(0)]], constant Frame &frame [[buffer(1)]]) {
  Dot d = dots[instance];
  float2 corner = float2(id & 1, (id >> 1) & 1) * 2 - 1;
  float2 at = d.place.xy + frame.more.yz;
  if (d.place.w > .5) {
    // The sky's move across is the turn's tangent times the camera's depth.
    float tanTurn = -frame.more.y / \(F), cosTurn = 1 / sqrt(1 + tanTurn * tanTurn), sinTurn = tanTurn * cosTurn;
    float near = 1 / (d.place.x * sinTurn / \(F) + cosTurn);
    at = float2(\(W / 2) + (d.place.x * cosTurn - \(F) * sinTurn) * near, \(EYE) + (d.place.y - \(EYE)) * near + frame.more.z);
  }
  // The radius in pixels, with a pixel to spare for the soft edge.
  float radius = d.place.z * frame.size.z;
  float2 pixel = at * frame.size.z + corner * (radius + 1);
  DotOut out;
  out.position = float4(pixel.x / frame.size.x * 2 - 1, 1 - pixel.y / frame.size.y * 2, 0, 1);
  out.colour = d.colour; out.offset = corner * (radius + 1); out.radius = radius;
  return out;
}
fragment float4 dot_fragment(DotOut in [[stage_in]]) {
  float a = in.colour.a * clamp(in.radius - length(in.offset) + .5, 0.0, 1.0);
  return float4(in.colour.rgb * a, a);
}
"""

// How the phone is being held, as a small turn of the camera: it stays where it stands on the
// land and looks a little to one side, or a little up or down, as the phone is tilted, so the
// whole view (the far hills and the sky with them) swings past, as it does on turning your head.
// One reading for every landscape on screen, so the picture and the copy of it that fades the
// content move as one. It measures a lean from however the phone was being held a few seconds
// ago, so any way of holding it comes to rest level, and it only runs while a landscape asks.
private final class Lean {
  static let shared = Lean()
  // From -1 to 1 each way, sideways and up and down: where the hand has it, and where the camera
  // has got to. The camera follows on every frame drawn, not at the sensor's own slower beat.
  private var target = SIMD2<Float>(0, 0)
  private(set) var now = SIMD2<Float>(0, 0)
  private var settled: CFTimeInterval = 0
  private let motion = CMMotionManager()
  private let views = NSHashTable<LandscapeView>.weakObjects()
  private var level: SIMD2<Double>?

  func follow(_ view: LandscapeView) {
    views.add(view)
    guard !motion.isDeviceMotionActive, !UIAccessibility.isReduceMotionEnabled else { return }
    #if targetEnvironment(simulator)
    // A simulator has no motion: `ANZEN_LEAN=x,y` holds a lean, for looking at what one does.
    let held = (ProcessInfo.processInfo.environment["ANZEN_LEAN"] ?? "").split(separator: ",").compactMap { Float($0) }
    if held.count == 2 { target = SIMD2(held[0], held[1]); now = target }
    #else
    guard motion.isDeviceMotionAvailable else { return }
    level = nil
    motion.deviceMotionUpdateInterval = 1 / 60
    motion.startDeviceMotionUpdates(to: .main) { [weak self] reading, _ in
      guard let self, let gravity = reading?.gravity else { return }
      let held = SIMD2(gravity.x, gravity.y)
      // What counts as level follows the hand, over a few seconds.
      let level = self.level.map { $0 + (held - $0) * 0.006 } ?? held
      self.level = level
      // About fourteen degrees either way is as far as it goes.
      let lean = simd_clamp(SIMD2<Float>(Float(held.x - level.x), Float(held.y - level.y)) * 4.2, SIMD2(repeating: -1), SIMD2(repeating: 1))
      self.target += (lean - self.target) * 0.3
      // A phone lying still asks for nothing to be drawn.
      if simd_length(self.target - self.now) > Self.still { for view in self.views.allObjects { view.leaned() } }
    }
    #endif
  }

  private static let still: Float = 0.0008
  // Brings the camera on towards the hand by as much as the time since it was last asked allows.
  // Says whether it is still on its way.
  func settle(at time: CFTimeInterval) -> Bool {
    let passed = Float(min(1 / 30, max(0, time - settled)))
    settled = time
    let gap = target - now
    if simd_length(gap) <= Self.still { return false }
    now += gap * (1 - exp(-passed * 7))
    return true
  }

  func leave(_ view: LandscapeView) {
    views.remove(view)
    if views.count == 0 { motion.stopDeviceMotionUpdates() }
  }
}

final class LandscapeView: ExpoView, MTKViewDelegate {
  private static let land = Land()
  private static let ease: (Float) -> Float = { t in t < 0.5 ? 4 * t * t * t : 1 - pow(-2 * t + 2, 3) / 2 }
  private static let morph: Double = 1.1

  // One device and one queue for every landscape on screen, so a copy's frame is drawn after
  // the picture it copies.
  private static let device = MTLCreateSystemDefaultDevice()
  private static let queue = device?.makeCommandQueue()
  private static let all = NSHashTable<LandscapeView>.weakObjects()
  // The shaders, compiled once: a page's backdrop is a landscape made as the page opens, and
  // compiling them again there would hold the page up.
  private struct Pipelines { let sky, ground, dot, soft, copy: MTLRenderPipelineState }
  private static let format = MTLPixelFormat.bgra8Unorm
  private static let pipelines: Pipelines? = {
    guard let device else { return nil }
    let library: MTLLibrary
    do { library = try device.makeLibrary(source: shaders, options: nil) }
    catch { NSLog("Anzen landscape: shaders did not compile: %@", String(describing: error)); return nil }
    func pipeline(_ vertex: String, _ fragment: String, blend: Bool) -> MTLRenderPipelineState? {
      let descriptor = MTLRenderPipelineDescriptor()
      descriptor.vertexFunction = library.makeFunction(name: vertex)
      descriptor.fragmentFunction = library.makeFunction(name: fragment)
      let colour = descriptor.colorAttachments[0]!
      colour.pixelFormat = format
      if blend {
        // Colours arrive multiplied by their alpha.
        colour.isBlendingEnabled = true
        colour.sourceRGBBlendFactor = .one; colour.sourceAlphaBlendFactor = .one
        colour.destinationRGBBlendFactor = .oneMinusSourceAlpha; colour.destinationAlphaBlendFactor = .oneMinusSourceAlpha
      }
      do { return try device.makeRenderPipelineState(descriptor: descriptor) }
      catch { NSLog("Anzen landscape: no pipeline for %@: %@", vertex, String(describing: error)); return nil }
    }
    guard let sky = pipeline("sky_vertex", "sky_fragment", blend: false), let ground = pipeline("ground_vertex", "ground_fragment", blend: false),
          let dot = pipeline("dot_vertex", "dot_fragment", blend: true), let soft = pipeline("sky_vertex", "soft_fragment", blend: true),
          let copy = pipeline("sky_vertex", "copy_fragment", blend: false) else { return nil }
    return Pipelines(sky: sky, ground: ground, dot: dot, soft: soft, copy: copy)
  }()

  private var metal: MTKView?
  private var queue: MTLCommandQueue?
  private var skyPipeline: MTLRenderPipelineState?, groundPipeline: MTLRenderPipelineState?, dotPipeline: MTLRenderPipelineState?
  // A landscape with a fade is a copy of the one behind the content. It draws nothing of its
  // own: the one behind draws the picture once, into `picture`, and both show that.
  private var copyPipeline: MTLRenderPipelineState?
  private var picture: MTLTexture?
  private var lead: LandscapeView? {
    guard fade != nil else { return nil }
    let others = Self.all.allObjects.filter { $0 !== self && $0.fade == nil && $0.window != nil && $0.copyPipeline != nil }
    // The picture behind the content: not the blurred one a page brings with it.
    return others.first { !$0.soft } ?? others.first
  }
  private var copies: [LandscapeView] {
    fade != nil || soft || copyPipeline == nil ? [] : Self.all.allObjects.filter { $0 !== self && $0.fade != nil && $0.window != nil && !$0.unseen }
  }
  // Hidden or clear, or inside something that is: there is no one to draw for.
  private var unseen: Bool {
    var view: UIView? = self
    while let here = view { if here.isHidden || here.alpha < 0.01 { return true }; view = here.superview }
    return false
  }
  // Asks for a frame. A copy has none of its own: it is drawn when the picture it copies is.
  private func wake() {
    if let lead { lead.metal?.isPaused = false } else { metal?.isPaused = false }
  }
  // The blurred picture: the scene drawn small, then blurred, then stretched over the screen.
  private var softPipeline: MTLRenderPipelineState?
  private var small: MTLTexture?, blurred: MTLTexture?, blurs: [Float: MPSImageGaussianBlur] = [:]
  private var dotBuffer: MTLBuffer?, groundBuffer: MTLBuffer?
  private let maxDots = COLS * NZ + STARS
  private let columns = Int(W) + 1

  private var scene = "wallet"
  private var now = Look.scenes["wallet"]!, from = Look.scenes["wallet"]!, to = Look.scenes["wallet"]!
  private var started: CFTimeInterval = 0, length: CFTimeInterval = 0
  // A drag between two scenes: where it began, where it is heading, and how far it has got.
  private var scrubFrom: Look?, scrubTo = "", scrubbed: Float = 0
  // One clock for every landscape on screen, so they twinkle and drift as one picture.
  private static let born = CACurrentMediaTime()
  // Working room for the points, outside Swift's checked storage: it is read and written for
  // every point, and the checks cost more than the sums.
  private let horizonCount = Int(W) + 2 + PAD * 2
  private let horizon = UnsafeMutablePointer<Float>.allocate(capacity: Int(W) + 2 + PAD * 2)
  private let rowX = UnsafeMutablePointer<Float>.allocate(capacity: COLS), rowY = UnsafeMutablePointer<Float>.allocate(capacity: COLS)
  // The land as it was last worked out: for which look and height of screen, and how many points.
  // It only changes while one scene is turning into another.
  private var filled: (look: Look, height: Float, count: Int)?

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    isUserInteractionEnabled = false
    backgroundColor = UIColor(red: 12 / 255, green: 10 / 255, blue: 19 / 255, alpha: 1)
    horizon.initialize(repeating: 0, count: horizonCount)
    Self.all.add(self)
    guard let device = Self.device, let pipelines = Self.pipelines else { return }
    let view = MTKView(frame: bounds, device: device)
    view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.colorPixelFormat = Self.format
    view.framebufferOnly = true
    view.isOpaque = true
    view.preferredFramesPerSecond = 60
    view.delegate = self
    addSubview(view)
    metal = view
    queue = Self.queue
    skyPipeline = pipelines.sky; groundPipeline = pipelines.ground; dotPipeline = pipelines.dot
    softPipeline = pipelines.soft; copyPipeline = pipelines.copy
    dotBuffer = device.makeBuffer(length: maxDots * 8 * MemoryLayout<Float>.stride, options: .storageModeShared)
    groundBuffer = device.makeBuffer(length: columns * 2 * 8 * MemoryLayout<Float>.stride, options: .storageModeShared)
  }

  // What the app asks for: the scene to show, and while a finger drags towards another scene,
  // which one and how far it has got. Set together, then applied once by `update`.
  var wanted = "wallet", wantedScrubTo = "", wantedScrub: Float = 0
  // The same picture again, laid over the screen's content and shown only in a band at the top
  // and a band at the bottom, each fading away towards the middle: what scrolls under the bar at
  // the top, or under the buttons at the bottom, fades into the landscape. Heights in points.
  // Whether the camera leans with the phone: on the wallet's and the vault's own screens, where
  // the landscape is what there is to look at. How much of the lean it takes eases in and out.
  var leans = false { didSet { if leans != oldValue { follows() } } }
  private var leaning: Float = 0
  // Whether the picture is blurred to its colours, as the backdrop of a page laid over it.
  var soft = false { didSet { if soft != oldValue { wake() } } }
  // Whether it has been told what to show yet. What it shows first, it shows at once.
  private var begun = false
  private var softness: Float = 0
  // How far the sky has moved with the camera's turn this frame, in the design's points.
  private var pan = SIMD2<Float>(0, 0)
  private func follows() {
    if leans && window != nil { Lean.shared.follow(self) } else { Lean.shared.leave(self) }
    wake()
  }
  fileprivate func leaned() { if leans { wake() } }
  deinit {
    Lean.shared.leave(self)
    horizon.deallocate(); rowX.deallocate(); rowY.deallocate()
  }
  var fadeTop: Double = 0 { didSet { applyFade() } }
  var fadeBottom: Double = 0 { didSet { applyFade() } }
  private var fade: CAGradientLayer?

  private func applyFade() {
    guard let metal else { return }
    guard fadeTop > 0 || fadeBottom > 0 else { metal.layer.mask = nil; fade = nil; return }
    let mask = fade ?? CAGradientLayer()
    let tall = max(1, Double(metal.bounds.height)), top = fadeTop / tall, bottom = fadeBottom / tall
    // Whole at each edge, gone by the inner end of its band.
    var stops: [(Double, CGFloat)] = top > 0 ? [(0, 1), (top * 0.5, 1), (top * 0.78, 0.62), (top, 0)] : [(0, 0)]
    stops += bottom > 0 ? [(1 - bottom, 0), (1 - bottom * 0.78, 0.62), (1 - bottom * 0.5, 1), (1, 1)] : [(1, 0)]
    mask.colors = stops.map { UIColor(white: 0, alpha: $0.1).cgColor }
    mask.locations = stops.map { NSNumber(value: $0.0) }
    mask.frame = metal.bounds
    // Nothing of its own behind the picture: where it fades, the screen under it shows. The
    // layer is set too: React Native's view keeps the colour and paints it on the layer only
    // when it next has a reason to, which a view first shown with no wallet may never get.
    backgroundColor = .clear
    layer.backgroundColor = UIColor.clear.cgColor
    metal.backgroundColor = .clear
    metal.isOpaque = false
    metal.layer.isOpaque = false
    metal.layer.mask = mask
    fade = mask
    wake()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    if fade != nil { applyFade() }
    wake()
  }

  func update() {
    if Look.scenes[wantedScrubTo] != nil {
      if scrubFrom == nil { scrubFrom = now }
      scrubTo = wantedScrubTo; scrubbed = min(1, max(0, wantedScrub)); length = 0
      wake()
      return
    }
    guard let look = Look.scenes[wanted] else { return }
    if !begun {
      begun = true
      now = look; from = look; to = look; scene = wanted; length = 0
      wake()
      return
    }
    if scrubFrom != nil {
      // Let go of a drag: finish what is left of the change, or settle back, in proportion.
      let carried = Double(wanted == scrubTo ? 1 - scrubbed : scrubbed)
      scrubFrom = nil; scrubTo = ""
      morph(to: look, share: carried)
    } else if wanted != scene {
      morph(to: look, share: 1)
    }
    scene = wanted
  }

  // Changing scene morphs from whatever is on screen now.
  private func morph(to look: Look, share: Double) {
    from = now; to = look; started = CACurrentMediaTime()
    length = UIAccessibility.isReduceMotionEnabled ? 0.001 : max(0.26, Self.morph * share)
    wake()
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    metal?.isPaused = window == nil
    follows()
  }

  func mtkView(_ view: MTKView, drawableSizeWillChange size: CGSize) { wake() }

  // A copy's frame: the picture the landscape behind the content has just drawn. It is asked for
  // by that landscape, once it has drawn; asked for at any other time, it has that one draw.
  private func drawCopy(of lead: LandscapeView, in view: MTKView) {
    view.isPaused = true
    guard let picture = lead.picture else { lead.metal?.isPaused = false; return }
    guard let queue, let copyPipeline, let pass = view.currentRenderPassDescriptor, let drawable = view.currentDrawable,
          let commands = queue.makeCommandBuffer() else { return }
    pass.colorAttachments[0].loadAction = .dontCare
    guard let encoder = commands.makeRenderCommandEncoder(descriptor: pass) else { return }
    encoder.setRenderPipelineState(copyPipeline)
    encoder.setFragmentTexture(picture, index: 0)
    encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
    encoder.endEncoding()
    commands.present(drawable)
    commands.commit()
  }

  func draw(in view: MTKView) {
    if let lead { drawCopy(of: lead, in: view); return }
    guard let queue, let skyPipeline, let groundPipeline, let dotPipeline, let dotBuffer, let groundBuffer,
          let pass = view.currentRenderPassDescriptor, let drawable = view.currentDrawable,
          view.drawableSize.width > 0, bounds.width > 0 else { return }
    let time = CACurrentMediaTime()
    var moving = false
    if let scrubFrom, let target = Look.scenes[scrubTo] { now = Look.blend(scrubFrom, target, scrubbed); moving = true }
    else if length > 0 {
      let t = Float(min(1, (time - started) / length))
      now = Look.blend(from, to, Self.ease(t))
      if t >= 1 { length = 0 }
      moving = true
    }
    // Taking up the phone's lean, or letting it go, takes a moment: except behind a page, where
    // the blur hides it and there is nothing to ease.
    let wanted: Float = leans ? 1 : 0
    if soft { leaning = wanted }
    if abs(wanted - leaning) > 0.004 { leaning += (wanted - leaning) * 0.1; moving = true } else { leaning = wanted }
    if leaning > 0, Lean.shared.settle(at: time) { moving = true }
    let ms = Float((time - Self.born) * 1000)
    // Pixels per design unit, and the design's height on this screen.
    let scale = Float(view.drawableSize.width) / W
    let height = Float(view.drawableSize.height) / scale
    let count = fill(dots: dotBuffer, ground: groundBuffer, ms: ms, height: height)

    // Behind a page the picture is blurred, at once: the blur is simply there, and simply gone.
    softness = soft ? 1 : 0
    let far = softBlur(self.scene), zoom = softZoom(far)
    guard let commands = queue.makeCommandBuffer() else { return }
    // The scene, drawn into whatever a pass is for: the screen, or the small picture to blur.
    func scene(_ encoder: MTLRenderCommandEncoder, _ frame: inout Frame) {
      encoder.setRenderPipelineState(skyPipeline)
      encoder.setFragmentBytes(&frame, length: MemoryLayout<Frame>.stride, index: 0)
      encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
      encoder.setRenderPipelineState(dotPipeline)
      encoder.setVertexBuffer(dotBuffer, offset: 0, index: 0)
      encoder.setVertexBytes(&frame, length: MemoryLayout<Frame>.stride, index: 1)
      // The stars first: the land is drawn over those it hides.
      if count.stars > 0 { encoder.drawPrimitives(type: .triangleStrip, vertexStart: 0, vertexCount: 4, instanceCount: count.stars) }
      encoder.setRenderPipelineState(groundPipeline)
      encoder.setVertexBuffer(groundBuffer, offset: 0, index: 0)
      encoder.setVertexBytes(&frame, length: MemoryLayout<Frame>.stride, index: 1)
      encoder.drawPrimitives(type: .triangleStrip, vertexStart: 0, vertexCount: columns * 2)
      if count.dots > 0 {
        encoder.setRenderPipelineState(dotPipeline)
        encoder.setVertexBuffer(dotBuffer, offset: STARS * 8 * MemoryLayout<Float>.stride, index: 0)
        encoder.setVertexBytes(&frame, length: MemoryLayout<Frame>.stride, index: 1)
        encoder.drawPrimitives(type: .triangleStrip, vertexStart: 0, vertexCount: 4, instanceCount: count.dots)
      }
    }
    var frame = Frame(skies: now.skies, bg: SIMD4(now.bg, 1),
                      size: SIMD4(Float(view.drawableSize.width), Float(view.drawableSize.height), scale, ms), more: SIMD4(now.aurora, pan.x, pan.y, softness * zoom))
    // The blurred picture, when any of it shows: the same scene at a fraction of the size, which
    // is all a picture blurred this far needs, then the blur itself.
    var softPicture: MTLTexture?
    if softness > 0.001, softPipeline != nil, let device = view.device {
      // The blur for this scene, made once: at the small picture's size, and before the picture is enlarged.
      let blur = blurs[far] ?? {
        let made = MPSImageGaussianBlur(device: device, sigma: far / zoom * SOFT_WIDE / W)
        made.edgeMode = .clamp
        blurs[far] = made
        return made
      }()
      let wide = Int(SOFT_WIDE), tall = max(1, Int((height * SOFT_WIDE / W).rounded(.up)))
      if small?.width != wide || small?.height != tall {
        let descriptor = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: view.colorPixelFormat, width: wide, height: tall, mipmapped: false)
        descriptor.usage = [.renderTarget, .shaderRead, .shaderWrite]
        descriptor.storageMode = .private
        small = view.device?.makeTexture(descriptor: descriptor)
        blurred = view.device?.makeTexture(descriptor: descriptor)
      }
      if let small, let blurred {
        let target = MTLRenderPassDescriptor()
        target.colorAttachments[0].texture = small
        target.colorAttachments[0].loadAction = .dontCare
        target.colorAttachments[0].storeAction = .store
        if let encoder = commands.makeRenderCommandEncoder(descriptor: target) {
          var little = frame
          little.size = SIMD4(Float(wide), Float(tall), SOFT_WIDE / W, ms)
          scene(encoder, &little)
          encoder.endEncoding()
          blur.encode(commandBuffer: commands, sourceTexture: small, destinationTexture: blurred)
          softPicture = blurred
        }
      }
    }
    // With a copy of it over the content, the picture is drawn once into a texture that both
    // then show; with none, straight to the screen.
    let copies = self.copies
    var shared: MTLTexture?
    if !copies.isEmpty {
      let wide = drawable.texture.width, tall = drawable.texture.height
      if picture?.width != wide || picture?.height != tall {
        let descriptor = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: view.colorPixelFormat, width: wide, height: tall, mipmapped: false)
        descriptor.usage = [.renderTarget, .shaderRead]
        descriptor.storageMode = .private
        picture = view.device?.makeTexture(descriptor: descriptor)
      }
      shared = picture
    } else { picture = nil }
    let into: MTLRenderPassDescriptor
    if let shared {
      into = MTLRenderPassDescriptor()
      into.colorAttachments[0].texture = shared
      into.colorAttachments[0].storeAction = .store
    } else { into = pass }
    into.colorAttachments[0].loadAction = .dontCare
    guard let encoder = commands.makeRenderCommandEncoder(descriptor: into) else { return }
    // The sharp picture, unless the blurred one covers it whole; then the blurred one over it.
    if softPicture == nil || softness < 0.999 { scene(encoder, &frame) }
    if let softPicture, let softPipeline {
      encoder.setRenderPipelineState(softPipeline)
      encoder.setFragmentTexture(softPicture, index: 0)
      encoder.setFragmentBytes(&frame, length: MemoryLayout<Frame>.stride, index: 0)
      encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
    }
    encoder.endEncoding()
    if let shared, let copyPipeline {
      pass.colorAttachments[0].loadAction = .dontCare
      guard let screen = commands.makeRenderCommandEncoder(descriptor: pass) else { return }
      screen.setRenderPipelineState(copyPipeline)
      screen.setFragmentTexture(shared, index: 0)
      screen.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
      screen.endEncoding()
    }
    commands.present(drawable)
    commands.commit()
    for copy in copies { copy.metal?.draw() }
    // At rest only the stars and the aurora move, and slowly: half the frames, or none at all.
    // Behind a page none of that can be seen through the blur: one picture is drawn, and kept.
    let ambient = (now.stars > 0.01 || now.aurora > 0.01) && !soft
    view.preferredFramesPerSecond = moving ? 60 : 30
    if !moving && !ambient { view.isPaused = true }
  }

  // Works out this frame's points: how the light falls on each, and whether nearer land hides
  // it. Returns how many stars and points there are to draw.
  //
  // The camera is turned by the phone's lean: where it stands does not change, only where it
  // looks. Sideways it turns about its own upright, so every point swings round it; up and down
  // is slight enough to be the whole view rising or falling. Small enough that the land still
  // reaches both edges of the screen at every depth.
  //
  // A camera that only turns sees exactly the same points wherever it looks: nothing comes out
  // from behind anything. So the land is worked out looking straight ahead, where it does not
  // change from one frame to the next, and kept until the scene changes; the turn only moves
  // what is drawn, which the shader does. Working out afresh in the turned view which points
  // are hidden made points on a ridge flicker as they crossed a pixel.
  private func fill(dots: MTLBuffer, ground: MTLBuffer, ms: Float, height: Float) -> (stars: Int, dots: Int) {
    let land = Self.land, look = now
    let turn = Lean.shared.now * SIMD2<Float>(0.02, 0.01) * leaning
    let sinTurn = sin(turn.x), cosTurn = cos(turn.x), lift = turn.y * F
    // What is too far away to have a place (the sky and its stars) moves by as much as the far land.
    pan = SIMD2(-tan(turn.x) * F, lift)
    let out = dots.contents().bindMemory(to: Float.self, capacity: maxDots * 8)
    var stars = 0
    if look.stars > 0.01 {
      // A star is not always there. Each time its beat comes round it either stays dark or swells
      // up out of the dark and sinks back, to a brightness of that time's own, shimmering a little
      // while it is out: so the sky is mostly dark, with stars showing here and there.
      for (index, star) in land.stars.enumerated() {
        let beat = ms * star.w + star.p, round = beat.rounded(.down), part = beat - round
        let drawn = sin(round * 12.9898 + Float(index) * 78.233) * 43758.5453, chance = drawn - drawn.rounded(.down)
        let swell = sin(part * .pi), shimmer = 0.8 + 0.2 * sin(ms * 0.0052 + Float(index) * 1.7)
        let a = chance < 0.5 ? look.stars * star.a * (0.5 + chance) * swell * swell * shimmer : 0, at = stars * 8
        out[at] = star.x; out[at + 1] = star.y; out[at + 2] = star.r; out[at + 3] = 0
        out[at + 4] = 1; out[at + 5] = 1; out[at + 6] = 1; out[at + 7] = a
        stars += 1
      }
    }
    let horizon = self.horizon, horizonCount = self.horizonCount
    var count = filled?.count ?? 0
    if filled?.look != look || filled?.height != height {
      count = 0
      let rowX = self.rowX, rowY = self.rowY
      let m = look.m, light = look.light, lightLength = sqrt(light.x * light.x + light.y * light.y + light.z * light.z)
      for i in 0..<horizonCount { horizon[i] = height + 20 }
      let base = STARS * 8
      land.hills.withUnsafeBufferPointer { hills in
        land.peak.withUnsafeBufferPointer { peak in
          @inline(__always) func at(_ i: Int) -> Float { hills[i] + (peak[i] - hills[i]) * m }
          for iz in 0..<NZ {
            let z = ZN + Float(iz) * STEP, n = min(NX, Int((W / 2 / F * z * REACH / STEP).rounded(.up))), scale = F / z, row = iz * COLS + NX
            // Far points fade into haze; the nearest ones are held back a little so they sit quietly under the content.
            let fog = clamp((5.1 - z) / 2.6, 0.12, 1) * clamp(0.3 + z * 0.62, 0.5, 1), radius = clamp(0.55 + 1.15 / z, 0.55, 3)
            var k = 0
            for ix in -n...n {
              // Where the point is looking straight ahead, which decides whether it is hidden.
              let i = row + ix, y = at(i), across = Float(ix) * STEP * scale, ahead = EYE + (CAM - y) * scale
              rowX[k] = W / 2 + across; rowY[k] = ahead; k += 1
              let px = Int((W / 2 + across).rounded())
              if px < -PAD || px > Int(W) + PAD || ahead >= horizon[px + PAD] - 0.4 { continue }
              let hx = (at(ix < NX ? i + 1 : i) - at(ix > -NX ? i - 1 : i)) / (2 * STEP)
              let hz = (at(iz < NZ - 1 ? i + COLS : i) - at(iz > 0 ? i - COLS : i)) / (2 * STEP)
              let lit = max(0, (-hx * light.x + light.y - hz * light.z) / (sqrt(hx * hx + 1 + hz * hz) * lightLength))
              let b = clamp(0.1 + 0.95 * lit, 0, 1), t = pow(b, 1.25), colour = look.lo + (look.hi - look.lo) * t
              let slot = base + count * 8
              // Marked as land, for the shader to turn.
              out[slot] = across; out[slot + 1] = ahead; out[slot + 2] = radius; out[slot + 3] = 1
              out[slot + 4] = colour.x; out[slot + 5] = colour.y; out[slot + 6] = colour.z; out[slot + 7] = (0.16 + 0.84 * b) * fog * look.dim
              count += 1
            }
            if k > 1 {
              for j in 1..<k {
                let x0 = rowX[j - 1], x1 = rowX[j], y0 = rowY[j - 1], y1 = rowY[j]
                let first = max(-PAD, Int(x0.rounded(.up))), last = min(Int(W) + PAD, Int(x1.rounded(.down)))
                if first > last { continue }
                let span = x1 - x0 == 0 ? 1 : x1 - x0
                for px in first...last {
                  let sy = y0 + (y1 - y0) * (Float(px) - x0) / span
                  if sy < horizon[px + PAD] { horizon[px + PAD] = sy }
                }
              }
            }
          }
        }
      }
      filled = (look, height, count)
    }
    // The ground under the points, from the skyline down: it hides the sky and the stars behind it.
    let strip = ground.contents().bindMemory(to: Float.self, capacity: columns * 2 * 8)
    for x in 0..<columns {
      // The skyline in this column of the turned view, from where it is looking straight ahead.
      let turned = Float(x) - W / 2, across = F * (turned * cosTurn + F * sinTurn) / (F * cosTurn - turned * sinTurn)
      let place = min(max(W / 2 + across + Float(PAD), 0), Float(horizonCount - 2)), left = Int(place), part = place - Float(left)
      let ahead = horizon[left] + (horizon[left + 1] - horizon[left]) * part
      let skyline = EYE + (ahead - EYE) / (across * sinTurn / F + cosTurn) + lift
      let top = min(height, skyline), share = clamp((top - 80) / (height - 80), 0, 1), colour = look.g0 + (look.g1 - look.g0) * share
      let at = x * 16
      strip[at] = Float(x); strip[at + 1] = top; strip[at + 2] = 0; strip[at + 3] = 0
      strip[at + 4] = colour.x; strip[at + 5] = colour.y; strip[at + 6] = colour.z; strip[at + 7] = 1
      strip[at + 8] = Float(x); strip[at + 9] = height; strip[at + 10] = 0; strip[at + 11] = 0
      strip[at + 12] = look.g1.x; strip[at + 13] = look.g1.y; strip[at + 14] = look.g1.z; strip[at + 15] = 1
    }
    return (stars, count)
  }
}
