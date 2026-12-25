import { createScorer } from './model/scorer.js';
import { createStoreFromEnv } from './db/store.js';
import { createApp } from './app.js';

const PORT = Number(process.env.PORT || 3001);

async function start() {
  const scorer = await createScorer({ mode: process.env.SCORER_MODE || 'onnx' });
  const store = createStoreFromEnv(process.env);
  const app = createApp({ scorer, store });

  app.listen(PORT, () => {
    console.log(`DepCast API listening on http://localhost:${PORT} (scorer=${scorer.modelVersion}, store=${store.type})`);
  });
}

start().catch(err => {
  console.error('Failed to start DepCast API:', err);
  process.exit(1);
});
