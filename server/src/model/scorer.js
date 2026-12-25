// Swappable scorer interface for DepCast.
// Calls ONNX (lgbm-no-dl-v1) by default. NEVER silently falls back to the rule
// if the ONNX model fails to load, is missing, or inference fails.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ort from 'onnxruntime-node';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../..');
const DEFAULT_ONNX_PATH = path.join(REPO_ROOT, 'ml/model_no_downloads.onnx');
const DEFAULT_LOCK_PATH = path.join(REPO_ROOT, 'ml/m2-lock.json');

export const MODEL_VERSION_ONNX = 'lgbm-no-dl-v1';
export const MODEL_VERSION_RULE = 'rule-days-v1';

export const FEATURE_ORDER = [
  'age_days',
  'days_since_release',
  'releases_12m',
  'releases_24m',
  'total_releases',
  'median_gap_days',
  'publishers_24m',
  'dependency_count',
];

export function bandFromScore(score, thresholds) {
  if (score >= thresholds.high_min) return 'high';
  if (score >= thresholds.medium_min) return 'medium';
  return 'low';
}

export function buildFeatureVector(features, featureOrder = FEATURE_ORDER) {
  if (!features || typeof features !== 'object') {
    throw new Error('features must be an object');
  }
  const vec = new Float32Array(featureOrder.length);
  for (let i = 0; i < featureOrder.length; i++) {
    const key = featureOrder[i];
    const val = features[key];
    if (val === null || val === undefined || (typeof val === 'number' && Number.isNaN(val))) {
      vec[i] = Number.NaN;
    } else if (typeof val === 'number' && Number.isFinite(val)) {
      vec[i] = val;
    } else {
      throw new Error(`Invalid feature value for ${key}: ${String(val)}`);
    }
  }
  return vec;
}

export async function createScorer({
  mode = process.env.SCORER_MODE || 'onnx',
  onnxPath = DEFAULT_ONNX_PATH,
  lockPath = DEFAULT_LOCK_PATH,
} = {}) {
  const lock = JSON.parse(await readFile(lockPath, 'utf8'));

  if (mode === 'rule') {
    const thresholds = lock.baselines_valid_2022.rule_days_since_release_thresholds_2022;
    return {
      mode: 'rule',
      modelVersion: MODEL_VERSION_RULE,
      thresholds,
      async score(features) {
        if (!features || typeof features.days_since_release !== 'number' || !Number.isFinite(features.days_since_release)) {
          throw new Error('Invalid days_since_release for rule scorer');
        }
        const s = features.days_since_release;
        return {
          score: s,
          status: bandFromScore(s, thresholds),
          modelVersion: MODEL_VERSION_RULE,
        };
      },
    };
  }

  if (mode !== 'onnx') {
    throw new Error(`Unknown scorer mode: ${mode}`);
  }

  // Intentionally no try/catch fallback to the rule: fail loudly if ONNX cannot load.
  const thresholds = lock.models.model_no_downloads.risk_thresholds_2022;
  const session = await ort.InferenceSession.create(onnxPath);
  const inputName = session.inputNames[0];

  return {
    mode: 'onnx',
    modelVersion: MODEL_VERSION_ONNX,
    thresholds,
    async score(features) {
      const vec = buildFeatureVector(features, FEATURE_ORDER);
      const tensor = new ort.Tensor('float32', vec, [1, FEATURE_ORDER.length]);
      const output = await session.run({ [inputName]: tensor });
      const probTensor = output[session.outputNames[1]];
      if (!probTensor?.data || probTensor.data.length < 2) {
        throw new Error('Unexpected ONNX probability output shape');
      }
      const prob = Number(probTensor.data[1]);
      if (!Number.isFinite(prob)) {
        throw new Error(`ONNX returned non-finite score: ${prob}`);
      }
      return {
        score: prob,
        status: bandFromScore(prob, thresholds),
        modelVersion: MODEL_VERSION_ONNX,
      };
    },
  };
}
