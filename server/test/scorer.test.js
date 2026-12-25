import test from 'node:test';
import assert from 'node:assert/strict';
import { createScorer, MODEL_VERSION_ONNX, MODEL_VERSION_RULE } from '../src/model/scorer.js';

const sampleFeatures = {
  age_days: 1200,
  days_since_release: 180,
  releases_12m: 3,
  releases_24m: 6,
  total_releases: 15,
  median_gap_days: 30,
  publishers_24m: 1,
  dependency_count: 2,
};

test('createScorer throws instead of silently falling back when ONNX model is missing', async () => {
  await assert.rejects(
    () => createScorer({ mode: 'onnx', onnxPath: '/tmp/does-not-exist-depcast.onnx' }),
    /Load model|no such file|ENOENT|cannot/i
  );
});

test('createScorer rejects unknown mode', async () => {
  await assert.rejects(
    () => createScorer({ mode: 'magic' }),
    /Unknown scorer mode/
  );
});

test('ONNX scorer rejects non-numeric feature values instead of falling back', async () => {
  const scorer = await createScorer({ mode: 'onnx' });
  assert.equal(scorer.modelVersion, MODEL_VERSION_ONNX);
  await assert.rejects(
    () => scorer.score({ ...sampleFeatures, age_days: 'not-a-number' }),
    /Invalid feature value/
  );
});

test('Rule scorer works only when explicitly selected', async () => {
  const scorer = await createScorer({ mode: 'rule' });
  assert.equal(scorer.modelVersion, MODEL_VERSION_RULE);
  const res = await scorer.score(sampleFeatures);
  assert.equal(res.status, 'low');
  assert.equal(res.modelVersion, MODEL_VERSION_RULE);
});
