#!/usr/bin/env node
import { resolveOpenAIKey } from '../src/config/ApiKeyResolver.js';
import { createOpenAIIntentRequirementSemanticEvaluatorV1 } from '../src/prompt-enhancement/intent-lock-semantic-openai.js';
import { runIntentLockSemanticBenchmarkV1 } from '../src/prompt-enhancement/intent-lock-semantic-benchmark.js';

async function main(): Promise<void> {
  const key = await resolveOpenAIKey(process.cwd());
  if (!key) {
    console.error('Live IntentLock benchmark requires an existing Nexpath/OpenAI-compatible credential.');
    process.exitCode = 2;
    return;
  }
  const result = await runIntentLockSemanticBenchmarkV1(createOpenAIIntentRequirementSemanticEvaluatorV1());
  console.log(JSON.stringify(result, null, 2));
  if (result.falsePreserved > 0 || result.accuracy < 0.75) {
    console.error('Benchmark did not meet the review threshold; inspect the case-level results.');
    process.exitCode = 1;
  }
}
void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'IntentLock benchmark failed.');
  process.exitCode = 1;
});
