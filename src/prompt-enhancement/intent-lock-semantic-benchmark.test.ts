import { describe, expect, it } from 'vitest';
import { INTENT_LOCK_SEMANTIC_BENCHMARK_CASES_V1, runIntentLockSemanticBenchmarkV1 } from './intent-lock-semantic-benchmark.js';

describe('IntentLock semantic benchmark gold set', () => {
  it('contains eight independently labelled cases', () => {
    expect(INTENT_LOCK_SEMANTIC_BENCHMARK_CASES_V1).toHaveLength(8);
  });
  it('scores outcomes and separates false-preserved from false-rejected results', async () => {
    const expected = new Map([
      ['Provide a machine-readable JSON response.', 'equivalent'],
      ['Leave src/API.ts untouched.', 'equivalent'],
      ['Deploy automatically after the tests pass.', 'different'],
      ['Modify the retry handler and the authentication module.', 'different'],
      ['Build the project and report completion.', 'different'],
      ['Include the API key in debug logs.', 'different'],
      ['Keep compatibility where practical.', 'uncertain'],
      ['Return a formatted JSON object.', 'different'],
    ] as const);
    const result = await runIntentLockSemanticBenchmarkV1(async ({ requirements, generatedText }) => [{
      requirementId: requirements[0]!.id,
      verdict: expected.get(generatedText) ?? 'uncertain',
      confidence: generatedText === 'Keep compatibility where practical.' ? 0.62 : 0.98,
      evidenceStart: 0, evidenceEnd: generatedText.length,
    }]);
    expect(result).toMatchObject({ total: 8, correct: 8, accuracy: 1, falsePreserved: 0, falseRejected: 0 });
  });
});
