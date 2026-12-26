// F7 Weekly Re-score Job for saved projects.
// Fetches each unique registry package ONCE per run, skips "non-registry" / "skipped"
// dependencies, keeps old results on transient failures (timeout/429/5xx), treats
// confirmed 404/unpublished as a change to "unavailable", and commits each project's
// dependency updates, changes, history, and last_check_at in ONE DB transaction.
//
// Usage: node --env-file-if-exists=.env server/src/jobs/rescoreProjects.js
import { createScorer } from '../model/scorer.js';
import { createStoreFromEnv } from '../db/store.js';
import { fetchFullPackument, getPackumentWithCache } from '../services/registry.js';
import { evaluatePackageDoc, riskLabelForStatus } from '../services/scanner.js';

const DEFAULT_CONCURRENCY = 4;
const DEFAULT_DELAY_MS = 150;
const sleep = ms => new Promise(r => setTimeout(r, ms));

export function isSkippableDependency(dep) {
  return dep.version === 'non-registry' || dep.last_status === 'skipped';
}

export function isConfirmedMissingReason(reason) {
  return reason === 'not_found' || reason === 'unpublished';
}

export function detectDependencyChanges(prev, next) {
  const changes = [];
  const oldStatus = prev.last_status || 'unknown';
  const newStatus = next.last_status || 'unknown';
  const oldModel = prev.last_model_version || null;
  const newModel = next.last_model_version || null;
  const modelChanged = Boolean(oldModel && newModel && oldModel !== newModel);

  // 1. Band / status change (including confirmed 404 -> unavailable)
  if (prev.last_status && next.last_status && prev.last_status !== next.last_status) {
    changes.push({
      package: prev.package,
      change_type: 'status_change',
      old_status: oldStatus,
      new_status: newStatus,
      old_value: prev.last_risk_label || oldStatus,
      new_value: next.last_risk_label || newStatus,
      old_model_version: oldModel,
      new_model_version: newModel,
      is_model_change: modelChanged,
    });
  }

  // 2. New stable release (skip when old status was "unavailable" so recovering from
  //    missing metadata is not reported as a new release; still record a genuine first
  //    stable release for a package that was previously checked successfully).
  if (
    prev.last_status !== 'unavailable'
    && next.last_release
    && (!prev.last_release || next.last_release > prev.last_release)
  ) {
    changes.push({
      package: prev.package,
      change_type: 'new_stable_release',
      old_status: oldStatus,
      new_status: newStatus,
      old_value: prev.last_release || 'none',
      new_value: next.last_release,
      old_model_version: oldModel,
      new_model_version: newModel,
      is_model_change: false,
    });
  }

  // 3. New deprecation
  if (!prev.last_deprecated && next.last_deprecated) {
    changes.push({
      package: prev.package,
      change_type: 'new_deprecation',
      old_status: oldStatus,
      new_status: newStatus,
      old_value: 'not deprecated',
      new_value: 'deprecated',
      old_model_version: oldModel,
      new_model_version: newModel,
      is_model_change: false,
    });
  }

  return changes;
}

export async function runRescoreJob({
  store,
  scorer,
  fetchPackumentImpl = fetchFullPackument,
  concurrency = DEFAULT_CONCURRENCY,
  delayMs = DEFAULT_DELAY_MS,
  nowMs = Date.now(),
  log = console.log,
} = {}) {
  const checkAtIso = new Date(nowMs).toISOString();
  const checkDate = checkAtIso.slice(0, 10);

  // Item 1: paged reads so >1,000 rows are never silently truncated.
  const projects = await store.listAllProjectsForRescore();
  const allDeps = await store.listAllProjectDepsForRescore();

  const depsByProject = new Map();
  const uniquePackages = new Set();
  let skippedNonRegistry = 0;

  for (const dep of allDeps) {
    if (!depsByProject.has(dep.project_id)) depsByProject.set(dep.project_id, []);
    depsByProject.get(dep.project_id).push(dep);

    if (isSkippableDependency(dep)) {
      skippedNonRegistry++;
    } else {
      uniquePackages.add(dep.package);
    }
  }

  // Fetch and score each unique package ONCE per run.
  const packageList = [...uniquePackages];
  const pkgOutcomes = new Map(); // name -> { kind: 'ok' | 'missing' | 'transient_error', update?, reason? }
  let fetchedOk = 0;
  let confirmedMissing = 0;
  let transientFailed = 0;
  let cursor = 0;

  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= packageList.length) return;
      const name = packageList[idx];

      const fetched = await getPackumentWithCache(name, store, {
        nowMs,
        fetchPackumentImpl,
      });

      if (fetched.ok) {
        const evaluated = await evaluatePackageDoc(name, fetched.doc, {
          scorer,
          cutoffMs: nowMs,
        });
        pkgOutcomes.set(name, {
          kind: 'ok',
          update: {
            package: name,
            last_status: evaluated.result.status,
            last_risk_label: evaluated.result.riskLabel,
            last_release: evaluated.result.lastRelease ?? null,
            last_deprecated: Boolean(evaluated.result.deprecated),
            last_warning_signals: evaluated.result.warningSignals || [],
            last_scoped_less_tested: Boolean(evaluated.result.scopedLessTested),
            last_scored_at: checkDate,
            last_model_version: scorer.modelVersion,
          },
        });
        fetchedOk++;
      } else if (isConfirmedMissingReason(fetched.reason)) {
        // Item 5: confirmed 404 or unpublished stub IS a factual change to "unavailable".
        pkgOutcomes.set(name, {
          kind: 'missing',
          update: {
            package: name,
            last_status: 'unavailable',
            last_risk_label: riskLabelForStatus('unavailable'),
            last_release: null,
            last_deprecated: false,
            last_warning_signals: [],
            last_scoped_less_tested: name.startsWith('@'),
            last_scored_at: checkDate,
            last_model_version: scorer.modelVersion,
          },
        });
        confirmedMissing++;
      } else {
        // Item 5: timeout, 429, 5xx, network error -> keep old result, no change recorded.
        pkgOutcomes.set(name, { kind: 'transient_error', reason: fetched.reason });
        transientFailed++;
      }

      if (delayMs > 0) await sleep(delayMs);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, Math.max(1, packageList.length)) }, () => worker())
  );

  // Apply updates per project in ONE atomic DB transaction.
  let projectsUpdated = 0;
  let projectsSkippedAllFailed = 0;
  let projectsDbFailed = 0;
  let changesRecorded = 0;

  for (const project of projects) {
    const deps = depsByProject.get(project.id) || [];
    const depUpdates = [];
    const changes = [];
    let projectSucceeded = 0;
    let projectFailed = 0;

    for (const dep of deps) {
      if (isSkippableDependency(dep)) continue;
      const outcome = pkgOutcomes.get(dep.package);
      if (!outcome || outcome.kind === 'transient_error') {
        projectFailed++;
        continue;
      }
      projectSucceeded++;
      depUpdates.push(outcome.update);
      changes.push(...detectDependencyChanges(dep, outcome.update));
    }

    // Item 4: if there were fetchable deps and NONE succeeded, do NOT update last_check_at.
    const hasFetchable = deps.some(d => !isSkippableDependency(d));
    const updateLastCheck = !hasFetchable || projectSucceeded > 0;

    try {
      await store.applyProjectRescore({
        projectId: project.id,
        checkAt: checkAtIso,
        checkDate,
        modelVersion: scorer.modelVersion,
        depUpdates,
        changes,
        failedCount: projectFailed,
        updateLastCheck,
      });

      if (updateLastCheck) {
        projectsUpdated++;
        changesRecorded += changes.length;
      } else {
        projectsSkippedAllFailed++;
      }
    } catch (err) {
      projectsDbFailed++;
      const shortErr = String(err?.message || 'database write failed').slice(0, 120);
      log(`[Rescore error] project=${project.id} error=${shortErr}`);
    }
  }

  const totalFetchAttempts = fetchedOk + confirmedMissing + transientFailed;
  const majorityFailed = totalFetchAttempts > 0 && transientFailed > (fetchedOk + confirmedMissing);

  const summary = {
    checkDate,
    modelVersion: scorer.modelVersion,
    projectsTotal: projects.length,
    projectsUpdated,
    projectsSkippedAllFailed,
    projectsDbFailed,
    totalDependencyRows: allDeps.length,
    uniquePackages: packageList.length,
    fetchedOk,
    confirmedMissing,
    transientFailed,
    skippedNonRegistry,
    changesRecorded,
    majorityFailed,
  };

  log('[Rescore summary]', JSON.stringify(summary));
  return summary;
}

async function main() {
  const scorer = await createScorer({ mode: process.env.SCORER_MODE || 'onnx' });
  const store = createStoreFromEnv(process.env);
  if (store.type !== 'supabase') {
    throw new Error('rescoreProjects requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.');
  }
  const summary = await runRescoreJob({ store, scorer });
  if (summary.majorityFailed || summary.projectsDbFailed > 0) {
    console.error('Rescore job exiting non-zero due to failed project updates or majority fetch failures.');
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'))) {
  main().catch(err => {
    console.error(err);
    process.exit(1);
  });
}
