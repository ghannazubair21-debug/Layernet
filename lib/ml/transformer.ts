/**
 * CPU inference for `layernet-account-transformer.v1` in plain TypeScript.
 *
 * Evaluation-mode arithmetic of ml/src/layernet_ml/account_transformer.py
 * (AccountTransformer.forward with dropout off), in float64:
 *   x = features · Wᵢₙᵀ + bᵢₙ + position
 *   per layer: x = LN(x + Attn(x)), x = LN(x + W₂·relu(W₁·x))
 *   logit = head(x[last])
 * Padded keys are excluded from attention. No dependencies, no I/O.
 */
import type { TransformerConfig, WeightMap } from "./modelBundle";

const LAYER_NORM_EPS = 1e-5;

function weight(weights: WeightMap, name: string, shape: readonly number[]): Float64Array {
  const entry = weights.get(name);
  if (!entry) throw new Error(`Model weight ${name} is missing.`);
  if (entry.shape.length !== shape.length || entry.shape.some((dimension, index) => dimension !== shape[index])) {
    throw new Error(`Model weight ${name} has shape ${entry.shape.join("x")}, expected ${shape.join("x")}.`);
  }
  return entry.values;
}

/** y[r] = x[r] · Wᵀ + b for row-major x [rows, in], W [out, in]. */
function linear(x: Float64Array, rows: number, inWidth: number, w: Float64Array, b: Float64Array, outWidth: number): Float64Array {
  const y = new Float64Array(rows * outWidth);
  for (let r = 0; r < rows; r += 1) {
    const xo = r * inWidth;
    for (let o = 0; o < outWidth; o += 1) {
      let sum = b[o];
      const wo = o * inWidth;
      for (let i = 0; i < inWidth; i += 1) sum += x[xo + i] * w[wo + i];
      y[r * outWidth + o] = sum;
    }
  }
  return y;
}

function layerNormInPlace(x: Float64Array, rows: number, width: number, gamma: Float64Array, beta: Float64Array): void {
  for (let r = 0; r < rows; r += 1) {
    const offset = r * width;
    let mean = 0;
    for (let i = 0; i < width; i += 1) mean += x[offset + i];
    mean /= width;
    let variance = 0;
    for (let i = 0; i < width; i += 1) variance += (x[offset + i] - mean) ** 2;
    variance /= width;
    const scale = 1 / Math.sqrt(variance + LAYER_NORM_EPS);
    for (let i = 0; i < width; i += 1) x[offset + i] = (x[offset + i] - mean) * scale * gamma[i] + beta[i];
  }
}

export interface ForwardModel {
  config: TransformerConfig;
  weights: WeightMap;
}

/** The model's logit for one encoded sequence (features [L][F], mask [L]; last row must be real). */
export function transformerLogit(model: ForwardModel, features: readonly (readonly number[])[], mask: readonly boolean[]): number {
  const { config, weights } = model;
  const L = config.sequence_length;
  const F = config.feature_count;
  const D = config.model_width;
  const H = config.heads;
  const dh = D / H;
  const FF = config.feedforward_width;
  if (features.length !== L || mask.length !== L || !mask[L - 1]) throw new RangeError("Sequence does not match the model's input shape.");

  const input = new Float64Array(L * F);
  features.forEach((row, r) => {
    if (row.length !== F) throw new RangeError("Token width does not match the model.");
    row.forEach((value, f) => {
      if (!Number.isFinite(value)) throw new RangeError("Features must be finite.");
      input[r * F + f] = value;
    });
  });

  let x = linear(input, L, F, weight(weights, "input_projection.weight", [D, F]), weight(weights, "input_projection.bias", [D]), D);
  const position = weight(weights, "position", [L, D]);
  for (let i = 0; i < L * D; i += 1) x[i] += position[i];

  const scale = 1 / Math.sqrt(dh);
  for (let layer = 0; layer < config.layers; layer += 1) {
    const p = `layers.${layer}.`;
    const q = linear(x, L, D, weight(weights, `${p}query.weight`, [D, D]), weight(weights, `${p}query.bias`, [D]), D);
    const k = linear(x, L, D, weight(weights, `${p}key.weight`, [D, D]), weight(weights, `${p}key.bias`, [D]), D);
    const v = linear(x, L, D, weight(weights, `${p}value.weight`, [D, D]), weight(weights, `${p}value.bias`, [D]), D);
    const attended = new Float64Array(L * D);
    const scores = new Float64Array(L);
    for (let h = 0; h < H; h += 1) {
      const ho = h * dh;
      for (let i = 0; i < L; i += 1) {
        let max = -Infinity;
        for (let j = 0; j < L; j += 1) {
          if (!mask[j]) continue;
          let dot = 0;
          for (let c = 0; c < dh; c += 1) dot += q[i * D + ho + c] * k[j * D + ho + c];
          scores[j] = dot * scale;
          if (scores[j] > max) max = scores[j];
        }
        let total = 0;
        for (let j = 0; j < L; j += 1) {
          if (!mask[j]) continue;
          scores[j] = Math.exp(scores[j] - max);
          total += scores[j];
        }
        for (let j = 0; j < L; j += 1) {
          if (!mask[j]) continue;
          const weightJ = scores[j] / total;
          for (let c = 0; c < dh; c += 1) attended[i * D + ho + c] += weightJ * v[j * D + ho + c];
        }
      }
    }
    const projected = linear(attended, L, D, weight(weights, `${p}attention_out.weight`, [D, D]), weight(weights, `${p}attention_out.bias`, [D]), D);
    for (let i = 0; i < L * D; i += 1) projected[i] += x[i];
    layerNormInPlace(projected, L, D, weight(weights, `${p}norm1.weight`, [D]), weight(weights, `${p}norm1.bias`, [D]));
    x = projected;

    const hidden = linear(x, L, D, weight(weights, `${p}ff1.weight`, [FF, D]), weight(weights, `${p}ff1.bias`, [FF]), FF);
    for (let i = 0; i < hidden.length; i += 1) if (hidden[i] < 0) hidden[i] = 0;
    const out = linear(hidden, L, FF, weight(weights, `${p}ff2.weight`, [D, FF]), weight(weights, `${p}ff2.bias`, [D]), D);
    for (let i = 0; i < L * D; i += 1) out[i] += x[i];
    layerNormInPlace(out, L, D, weight(weights, `${p}norm2.weight`, [D]), weight(weights, `${p}norm2.bias`, [D]));
    x = out;
  }

  const last = x.subarray((L - 1) * D, L * D);
  const head = weight(weights, "head.weight", [1, D]);
  let logit = weight(weights, "head.bias", [1])[0];
  for (let i = 0; i < D; i += 1) logit += last[i] * head[i];
  return logit;
}

export function sigmoid(value: number): number {
  return value >= 0 ? 1 / (1 + Math.exp(-value)) : Math.exp(value) / (1 + Math.exp(value));
}

/** Platt calibration fitted on validation data: probability = sigmoid(a · logit + b). */
export function calibratedProbability(logit: number, calibration: { a: number; b: number }): number {
  return sigmoid(calibration.a * logit + calibration.b);
}
