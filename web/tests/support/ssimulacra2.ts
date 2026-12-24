import sharp from "sharp";

/**
 * SSIMULACRA 2.1, the perceptual image-quality metric by Jon Sneyers (Cloudinary), for the upload quality
 * tests. Ported from the Rust implementation github.com/rust-av/ssimulacra2 (BSD-2-Clause, notice in
 * tests/fixtures/SSIMULACRA2-LICENSE.txt), which follows libjxl tools/ssimulacra2.cc. It gives the same score as
 * that project's ssimulacra2_rs on its reference vector (tests/unit/ssimulacra2.test.ts).
 *
 * Scores how close a distorted image looks to its source, from -inf to 100. The reference README maps the
 * scores to viewing tests: 70 high quality (artifacts barely noticeable side by side), 80 very high (not
 * noticeable side by side at 1:1), 85 excellent (not noticeable when the two are swapped in place), 90 visually
 * lossless (flicker test), 100 identical.
 */

/** 8-bit sRGB, 3 channels, row-major. */
export type RgbImage = { data: Uint8Array; width: number; height: number };

/** Decodes any image sharp reads to 8-bit sRGB (EXIF rotation applied, alpha dropped). */
export async function decodeRgb(input: Buffer, resize?: { width: number; height: number }): Promise<RgbImage> {
  let image = sharp(input, { limitInputPixels: false }).rotate();
  if (resize) image = image.resize({ ...resize, fit: "fill", kernel: "lanczos3" });
  const { data, info } = await image.removeAlpha().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
  if (info.channels !== 3) throw new Error(`ssimulacra2: expected 3 channels, got ${info.channels}`);
  return { data, width: info.width, height: info.height };
}

/** Scores `distorted` against `source` (both encoded images); the source is resized to the distorted size first. */
export async function scoreImages(source: Buffer, distorted: Buffer): Promise<number> {
  const b = await decodeRgb(distorted);
  const a = await decodeRgb(source, { width: b.width, height: b.height });
  return ssimulacra2(a, b);
}

const f32 = Math.fround;
const NUM_SCALES = 6;

/*
 * The arithmetic follows the reference build: f32 values, fused multiply-adds where it uses them, and
 * yuvxyb's default "fastmath" powf (a polynomial exp2(log2(x)·y)) in the sRGB transfer. With that, the
 * reference vector scores 95.300530 here and 95.30053 in ssimulacra2_rs; with an exact pow it would be 95.23.
 */

const bits = new DataView(new ArrayBuffer(4));
const mulAdd = (a: number, b: number, c: number) => f32(f32(a * b) + c); // unfused: the reference build has no FMA here
const poly5 = (x: number, c: readonly number[]) =>
  mulAdd(x, mulAdd(x, mulAdd(x, mulAdd(x, mulAdd(x, c[5]!, c[4]!), c[3]!), c[2]!), c[1]!), c[0]!);
const EXP2 = [9.9999994e-1, 6.931531e-1, 2.4015361e-1, 5.5826318e-2, 8.98934e-3, 1.8775767e-3].map(f32);
const LOG2 = [3.11579, -3.324199, 2.5988452, -1.2315303, 3.1821337e-1, -3.4436006e-2].map(f32);

function fastExp2(value: number) {
  const x = Math.min(Math.max(value, f32(-126.99999)), 129);
  const ipart = Math.trunc(f32(x - 0.5));
  bits.setUint32(0, ((ipart + 127) << 23) >>> 0);
  return f32(bits.getFloat32(0) * poly5(f32(x - ipart), EXP2));
}

function fastLog2(x: number) {
  bits.setFloat32(0, x);
  const raw = bits.getInt32(0);
  const exp = ((raw & 0x7f800000) >> 23) - 127;
  bits.setInt32(0, (raw & 0x007fffff) | 0x3f800000);
  const mant = bits.getFloat32(0);
  return f32(f32(poly5(mant, LOG2) * f32(mant - 1)) + exp);
}

/* ---------- sRGB → linear (yuvxyb's constants, adjusted for a continuous first derivative) ---------- */

const SRGB_ALPHA = f32(1.0550107);
const SRGB_BETA = f32(0.0030412825);
const TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const x = f32(i / 255);
  TO_LINEAR[i] = x < f32(12.92 * SRGB_BETA) ? x / f32(12.92) : fastExp2(f32(fastLog2(f32(f32(x + f32(SRGB_ALPHA - 1)) / SRGB_ALPHA)) * f32(2.4)));
}

type Planes = [Float32Array, Float32Array, Float32Array];
type Linear = { planes: Planes; width: number; height: number };

function toLinear(img: RgbImage): Linear {
  const n = img.width * img.height;
  if (img.data.length !== n * 3) throw new Error("ssimulacra2: data length does not match width × height × 3");
  const planes: Planes = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  for (let i = 0; i < n; i++) {
    planes[0][i] = TO_LINEAR[img.data[i * 3]!]!;
    planes[1][i] = TO_LINEAR[img.data[i * 3 + 1]!]!;
    planes[2][i] = TO_LINEAR[img.data[i * 3 + 2]!]!;
  }
  return { planes, width: img.width, height: img.height };
}

function downscaleBy2(img: Linear): Linear {
  const w = img.width;
  const h = img.height;
  const ow = Math.ceil(w / 2);
  const oh = Math.ceil(h / 2);
  const planes: Planes = [new Float32Array(ow * oh), new Float32Array(ow * oh), new Float32Array(ow * oh)];
  for (let c = 0; c < 3; c++) {
    const src = img.planes[c];
    const dst = planes[c];
    for (let oy = 0; oy < oh; oy++) {
      const y0 = Math.min(oy * 2, h - 1) * w;
      const y1 = Math.min(oy * 2 + 1, h - 1) * w;
      for (let ox = 0; ox < ow; ox++) {
        const x0 = Math.min(ox * 2, w - 1);
        const x1 = Math.min(ox * 2 + 1, w - 1);
        dst[oy * ow + ox] = f32(f32(f32(src[y0 + x0]! + src[y0 + x1]!) + src[y1 + x0]!) + src[y1 + x1]!) * 0.25;
      }
    }
  }
  return { planes, width: ow, height: oh };
}

/* ---------- linear RGB → XYB, shifted into 0..1 ---------- */

const M00 = f32(0.3);
const M02 = f32(0.078);
const M01 = f32(f32(1 - M02) - M00);
const M10 = f32(0.23);
const M12 = f32(0.078);
const M11 = f32(f32(1 - M12) - M10);
const M20 = f32(0.24342269);
const M21 = f32(0.20476745);
const M22 = f32(f32(1 - M20) - M21);
const BIAS = f32(0.0037930734);
const BIAS_CBRT = f32(Math.cbrt(BIAS));
const X_OFFSET = f32(0.42);
const Y_OFFSET = f32(0.01);
const B_OFFSET = f32(0.55);

/** cbrt(M·rgb + bias) − cbrt(bias) for one matrix row, rounded like the reference (f32, fused multiply-adds). */
const mix = (a: number, b: number, c: number, r: number, g: number, bl: number) =>
  f32(f32(Math.cbrt(Math.max(0, f32(a * r + f32(b * g + f32(c * bl + BIAS)))))) - BIAS_CBRT);

function toPositiveXyb(img: Linear): Planes {
  const n = img.width * img.height;
  const [r, g, b] = img.planes;
  const out: Planes = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  for (let i = 0; i < n; i++) {
    const m0 = mix(M00, M01, M02, r[i]!, g[i]!, b[i]!);
    const m1 = mix(M10, M11, M12, r[i]!, g[i]!, b[i]!);
    const m2 = mix(M20, M21, M22, r[i]!, g[i]!, b[i]!);
    const x = f32(0.5 * f32(m0 - m1));
    const y = f32(0.5 * f32(m0 + m1));
    out[0][i] = x * 14 + X_OFFSET;
    out[1][i] = y + Y_OFFSET;
    out[2][i] = f32(m2 - y) + B_OFFSET;
  }
  return out;
}

/* ---------- recursive Gaussian, sigma 1.5 (Charalampidis 2016, as in libjxl) ---------- */

const RG = (() => {
  const sigma = 1.5;
  const radius = Math.round(3.2795 * sigma + 0.2546);
  const piDiv2r = Math.PI / (2 * radius);
  const omega = [piDiv2r, 3 * piDiv2r, 5 * piDiv2r];
  const p1 = 1 / Math.tan(0.5 * omega[0]!);
  const p3 = -1 / Math.tan(0.5 * omega[1]!);
  const p5 = 1 / Math.tan(0.5 * omega[2]!);
  const r1 = (p1 * p1) / Math.sin(omega[0]!);
  const r3 = (-p3 * p3) / Math.sin(omega[1]!);
  const r5 = (p5 * p5) / Math.sin(omega[2]!);
  const rho = omega.map((o) => Math.exp(-0.5 * sigma * sigma * o * o) / radius);
  const d13 = p1 * r3 - r1 * p3;
  const d35 = p3 * r5 - r3 * p5;
  const d51 = p5 * r1 - r5 * p1;
  const zeta15 = d35 / d13;
  const zeta35 = d51 / d13;
  const a = invert3([
    [p1, p3, p5],
    [r1, r3, r5],
    [zeta15, zeta35, 1],
  ]);
  const gamma = [1, radius * radius - sigma * sigma, zeta15 * rho[0]! + zeta35 * rho[1]! + rho[2]!];
  const beta = a.map((row) => row[0]! * gamma[0]! + row[1]! * gamma[1]! + row[2]! * gamma[2]!);
  const n2 = beta.map((bv, i) => f32(-bv * Math.cos(omega[i]! * (radius + 1))));
  const d1 = omega.map((o) => f32(-2 * Math.cos(o)));
  return { radius, n2, d1 };
})();

function invert3(m: number[][]): number[][] {
  const [[a, b, c], [d, e, f], [g, h, i]] = m as [[number, number, number], [number, number, number], [number, number, number]];
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [
    [A / det, -(b * i - c * h) / det, (b * f - c * e) / det],
    [B / det, (a * i - c * g) / det, -(a * f - c * d) / det],
    [C / det, -(a * h - b * g) / det, (a * e - b * d) / det],
  ];
}

const [N1, N3, N5] = RG.n2 as [number, number, number];
const [D1, D3, D5] = RG.d1 as [number, number, number];

function blurPlane(input: Float32Array, width: number, height: number, temp: Float32Array, out: Float32Array) {
  const R = RG.radius;
  // Horizontal pass, row by row.
  for (let y = 0; y < height; y++) {
    const o = y * width;
    let p1 = 0, p3 = 0, p5 = 0, q1 = 0, q3 = 0, q5 = 0;
    for (let n = -R + 1; n < width; n++) {
      const left = n - R - 1;
      const right = n + R - 1;
      const sum = f32((left >= 0 ? input[o + left]! : 0) + (right < width ? input[o + right]! : 0));
      const o1 = f32(-D1 * p1 + f32(f32(sum * N1) - q1));
      const o3 = f32(-D3 * p3 + f32(f32(sum * N3) - q3));
      const o5 = f32(-D5 * p5 + f32(f32(sum * N5) - q5));
      q1 = p1; q3 = p3; q5 = p5;
      p1 = o1; p3 = o3; p5 = o5;
      if (n >= 0) temp[o + n] = f32(o1 + o3) + o5;
    }
  }
  // Vertical pass, all columns at once (same recursion down each column).
  const p1 = new Float32Array(width), p3 = new Float32Array(width), p5 = new Float32Array(width);
  const q1 = new Float32Array(width), q3 = new Float32Array(width), q5 = new Float32Array(width);
  for (let n = -R + 1; n < height; n++) {
    const top = n - R - 1;
    const bottom = n + R - 1;
    const t = top >= 0 ? top * width : -1;
    const b = bottom < height ? bottom * width : -1;
    for (let x = 0; x < width; x++) {
      const sum = f32((t >= 0 ? temp[t + x]! : 0) + (b >= 0 ? temp[b + x]! : 0));
      const o1 = f32(sum * N1 - f32(p1[x]! * D1 + q1[x]!));
      const o3 = f32(sum * N3 - f32(p3[x]! * D3 + q3[x]!));
      const o5 = f32(sum * N5 - f32(p5[x]! * D5 + q5[x]!));
      q1[x] = p1[x]!; q3[x] = p3[x]!; q5[x] = p5[x]!;
      p1[x] = o1; p3[x] = o3; p5[x] = o5;
      if (n >= 0) out[n * width + x] = f32(o1 + o3) + o5;
    }
  }
}

/* ---------- error maps ---------- */

const C2 = f32(0.0009);

function multiply(a: Planes, b: Planes, out: Planes) {
  for (let c = 0; c < 3; c++) {
    const x = a[c], y = b[c], o = out[c];
    for (let i = 0; i < o.length; i++) o[i] = x[i]! * y[i]!;
  }
}

function ssimMap(n: number, m1: Planes, m2: Planes, s11: Planes, s22: Planes, s12: Planes): number[] {
  const avg: number[] = [];
  for (let c = 0; c < 3; c++) {
    let sum1 = 0, sum4 = 0;
    for (let i = 0; i < n; i++) {
      const mu1 = m1[c][i]!, mu2 = m2[c][i]!;
      const diff = f32(mu1 - mu2);
      const numM = f32(1 - diff * diff);
      const numS = f32(2 * f32(s12[c][i]! - f32(mu1 * mu2)) + C2);
      const denS = f32(f32(f32(s11[c][i]! - f32(mu1 * mu1)) + f32(s22[c][i]! - f32(mu2 * mu2))) + C2);
      const d = Math.max(0, 1 - f32(f32(numM * numS) / denS));
      sum1 += d;
      sum4 += d * d * d * d;
    }
    avg.push(sum1 / n, Math.sqrt(Math.sqrt(sum4 / n)));
  }
  return avg;
}

function edgeDiffMap(n: number, img1: Planes, mu1: Planes, img2: Planes, mu2: Planes): number[] {
  const avg: number[] = [];
  for (let c = 0; c < 3; c++) {
    let a1 = 0, a4 = 0, l1 = 0, l4 = 0;
    for (let i = 0; i < n; i++) {
      const d1 = (1 + Math.abs(f32(img2[c][i]! - mu2[c][i]!))) / (1 + Math.abs(f32(img1[c][i]! - mu1[c][i]!))) - 1;
      const artifact = Math.max(d1, 0);
      const lost = Math.max(-d1, 0);
      a1 += artifact;
      a4 += artifact ** 4;
      l1 += lost;
      l4 += lost ** 4;
    }
    avg.push(a1 / n, Math.sqrt(Math.sqrt(a4 / n)), l1 / n, Math.sqrt(Math.sqrt(l4 / n)));
  }
  return avg;
}

/* ---------- score ---------- */

// prettier-ignore
const WEIGHT = [
  0.0, 0.0007376606707406586, 0.0, 0.0, 0.0007793481682867309, 0.0, 0.0, 0.0004371155730107379, 0.0,
  1.1041726426657346, 0.00066284834129271, 0.00015231632783718752, 0.0, 0.0016406437456599754, 0.0,
  1.8422455520539298, 11.441172603757666, 0.0, 0.0007989109436015163, 0.000176816438078653, 0.0,
  1.8787594979546387, 10.94906990605142, 0.0, 0.0007289346991508072, 0.9677937080626833, 0.0,
  0.00014003424285435884, 0.9981766977854967, 0.00031949755934435053, 0.0004550992113792063, 0.0, 0.0,
  0.0013648766163243398, 0.0, 0.0, 0.0, 0.0, 0.0, 7.466890328078848, 0.0, 17.445833984131262,
  0.0006235601634041466, 0.0, 0.0, 6.683678146179332, 0.00037724407979611296, 1.027889937768264,
  225.20515300849274, 0.0, 0.0, 19.213238186143016, 0.0011401524586618361, 0.001237755635509985,
  176.39317598450694, 0.0, 0.0, 24.43300999870476, 0.28520802612117757, 0.0004485436923833408, 0.0, 0.0, 0.0,
  34.77906344483772, 44.835625328877896, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0008680556573291698, 0.0,
  0.0, 0.0, 0.0, 0.0, 0.0005313191874358747, 0.0, 0.00016533814161379112, 0.0, 0.0, 0.0, 0.0, 0.0,
  0.0004179171803251336, 0.0017290828234722833, 0.0, 0.0020827005846636437, 0.0, 0.0, 8.826982764996862,
  23.19243343998926, 0.0, 95.1080498811086, 0.9863978034400682, 0.9834382792465353, 0.0012286405048278493,
  171.2667255897307, 0.9807858872435379, 0.0, 0.0, 0.0, 0.0005130064588990679, 0.0, 0.00010854057858411537,
];
if (WEIGHT.length !== 108) throw new Error("ssimulacra2: weight table must have 108 entries");

/** SSIMULACRA 2.1 score of `distorted` against `source` (same size, at least 8 × 8). */
export function ssimulacra2(source: RgbImage, distorted: RgbImage): number {
  if (source.width !== distorted.width || source.height !== distorted.height) {
    throw new Error("ssimulacra2: source and distorted image sizes must match");
  }
  if (source.width < 8 || source.height < 8) throw new Error("ssimulacra2: images must be at least 8 × 8");

  let lin1 = toLinear(source);
  let lin2 = toLinear(distorted);
  const scales: { ssim: number[]; edge: number[] }[] = [];
  const full = source.width * source.height;
  const buf = () => [new Float32Array(full), new Float32Array(full), new Float32Array(full)] as Planes;
  const temp = new Float32Array(full);
  const mul = buf();
  const s11 = buf(), s22 = buf(), s12 = buf(), mu1 = buf(), mu2 = buf();

  for (let scale = 0; scale < NUM_SCALES; scale++) {
    if (lin1.width < 8 || lin1.height < 8) break;
    if (scale > 0) {
      lin1 = downscaleBy2(lin1);
      lin2 = downscaleBy2(lin2);
    }
    const { width, height } = lin1;
    const n = width * height;
    const view = (p: Planes) => p.map((a) => a.subarray(0, n)) as Planes;
    const img1 = toPositiveXyb(lin1);
    const img2 = toPositiveXyb(lin2);
    const m = view(mul);
    const blur = (input: Planes, out: Planes) => {
      const o = view(out);
      for (let c = 0; c < 3; c++) blurPlane(input[c], width, height, temp, o[c]);
      return o;
    };
    multiply(img1, img1, m);
    const sigma11 = blur(m, s11);
    multiply(img2, img2, m);
    const sigma22 = blur(m, s22);
    multiply(img1, img2, m);
    const sigma12 = blur(m, s12);
    const m1 = blur(img1, mu1);
    const m2 = blur(img2, mu2);
    scales.push({ ssim: ssimMap(n, m1, m2, sigma11, sigma22, sigma12), edge: edgeDiffMap(n, img1, m1, img2, m2) });
  }

  let ssim = 0;
  let i = 0;
  for (let c = 0; c < 3; c++) {
    for (const s of scales) {
      for (let k = 0; k < 2; k++) {
        ssim += WEIGHT[i++]! * Math.abs(s.ssim[c * 2 + k]!);
        ssim += WEIGHT[i++]! * Math.abs(s.edge[c * 4 + k]!);
        ssim += WEIGHT[i++]! * Math.abs(s.edge[c * 4 + k + 2]!);
      }
    }
  }
  ssim *= 0.9562382616834844;
  ssim = 2.326765642916932 * ssim - 0.020884521182843837 * ssim * ssim + 6.248496625763138e-5 * ssim * ssim * ssim;
  return ssim > 0 ? 100 - 10 * Math.pow(ssim, 0.6276336467831387) : 100;
}
