import { describe, expect, it } from 'vitest';

import {
  compareIntentRequirementsSemanticallyV1,
  INTENT_REQUIREMENT_SEMANTIC_CONFIDENCE_THRESHOLD_V1,
} from './intent-lock-semantic.js';

describe('IntentLock semantic comparison', () => {
  it('accepts a high-confidence paraphrase only with a real evidence span', async () => {
    const original = 'Return the result as JSON.';
    const generated = 'Provide a machine-readable JSON response.';
    const result = await compareIntentRequirementsSemanticallyV1(
      original,
      generated,
      async ({ requirements, generatedText }) => [{
        requirementId: requirements[0]!.id,
        verdict: 'equivalent',
        confidence: 0.97,
        evidenceStart: 0,
        evidenceEnd: generatedText.length,
      }],
    );

    expect(result.confidenceThreshold).toBe(INTENT_REQUIREMENT_SEMANTIC_CONFIDENCE_THRESHOLD_V1);
    expect(result.counts).toMatchObject({
      total: 1,
      preserved: 1,
      notPreserved: 0,
      needsReview: 0,
      evaluated: 1,
    });
    expect(result.findings[0]).toMatchObject({
      status: 'preserved',
      verdict: 'equivalent',
      assessmentSource: 'semantic_evaluator',
      evidence: generated,
    });
  });

  it('reports a high-confidence semantic mismatch without blocking or claiming a send decision', async () => {
    const original = 'Do not change src/API.ts.';
    const generated = 'Modify src/API.ts.';
    const result = await compareIntentRequirementsSemanticallyV1(
      original,
      generated,
      async ({ requirements }) => [{
        requirementId: requirements[0]!.id,
        verdict: 'different',
        confidence: 0.99,
        evidenceStart: 0,
        evidenceEnd: generated.length,
      }],
    );

    expect(result.findings[0]).toMatchObject({
      status: 'not_preserved',
      verdict: 'different',
      evidence: generated,
    });
    expect(result.counts.notPreserved).toBe(1);
  });

  it('keeps low-confidence equivalence at human review', async () => {
    const generated = 'Provide a machine-readable JSON response.';
    const result = await compareIntentRequirementsSemanticallyV1(
      'Return the result as JSON.',
      generated,
      async ({ requirements }) => [{
        requirementId: requirements[0]!.id,
        verdict: 'equivalent',
        confidence: 0.89,
        evidenceStart: 0,
        evidenceEnd: generated.length,
      }],
    );

    expect(result.findings[0]?.status).toBe('needs_review');
    expect(result.counts.preserved).toBe(0);
  });

  it('rejects an evidence span that does not fit inside the generated text', async () => {
    const generated = 'Provide a machine-readable JSON response.';
    const result = await compareIntentRequirementsSemanticallyV1(
      'Return the result as JSON.',
      generated,
      async ({ requirements }) => [{
        requirementId: requirements[0]!.id,
        verdict: 'equivalent',
        confidence: 0.99,
        evidenceStart: 0,
        evidenceEnd: generated.length + 1,
      }],
    );

    expect(result.findings[0]?.status).toBe('needs_review');
    expect(result.findings[0]?.assessmentSource).toBe('fallback');
  });

  it('falls back to human review when the evaluator throws', async () => {
    const result = await compareIntentRequirementsSemanticallyV1(
      'Return the result as JSON.',
      'Provide a machine-readable JSON response.',
      async () => {
        throw new Error('provider unavailable');
      },
    );

    expect(result.counts.needsReview).toBe(1);
    expect(result.findings[0]?.assessmentSource).toBe('fallback');
  });

  it('does not call the evaluator when normalized original wording is present', async () => {
    let called = false;
    const result = await compareIntentRequirementsSemanticallyV1(
      'Return the result as JSON.',
      'return the result as json',
      async () => {
        called = true;
        return [];
      },
    );

    expect(called).toBe(false);
    expect(result.findings[0]).toMatchObject({
      status: 'preserved',
      assessmentSource: 'phrase_match',
      confidence: 1,
    });
  });

  it('fails closed on duplicate evaluator records', async () => {
    const generated = 'Provide a machine-readable JSON response.';
    const result = await compareIntentRequirementsSemanticallyV1(
      'Return the result as JSON.',
      generated,
      async ({ requirements }) => {
        const assessment = {
          requirementId: requirements[0]!.id,
          verdict: 'equivalent',
          confidence: 0.99,
          evidenceStart: 0,
          evidenceEnd: generated.length,
        };
        return [assessment, assessment];
      },
    );

    expect(result.findings[0]?.status).toBe('needs_review');
    expect(result.findings[0]?.assessmentSource).toBe('fallback');
  });
});


describe('IntentLock semantic evaluator malformed-batch handling', () => {
  it('fails closed when a malformed row is mixed with an otherwise valid assessment', async () => {
    const generated = 'Provide a machine-readable JSON response.';
    const result = await compareIntentRequirementsSemanticallyV1(
      'Return the result as JSON.',
      generated,
      async ({ requirements }) => [
        null,
        {
          requirementId: requirements[0]!.id,
          verdict: 'equivalent',
          confidence: 0.99,
          evidenceStart: 0,
          evidenceEnd: generated.length,
        },
      ],
    );

    expect(result.findings[0]).toMatchObject({
      status: 'needs_review',
      verdict: null,
      evidence: null,
      assessmentSource: 'fallback',
    });
    expect(result.counts).toMatchObject({
      preserved: 0,
      notPreserved: 0,
      needsReview: 1,
      evaluated: 0,
    });
  });
});

describe('IntentLock semantic evaluator input isolation', () => {
  it('does not let an evaluator mutate requirement data returned in the report', async () => {
    const original = 'Do not change src/API.ts.';
    const generated = 'Keep src/API.ts unchanged.';
    const result = await compareIntentRequirementsSemanticallyV1(
      original,
      generated,
      async ({ requirements }) => {
        try {
          (requirements as unknown as { text: string }[])[0]!.text = 'tampered requirement';
        } catch {
          // Frozen defensive copies may reject mutation in strict mode.
        }
        return [{
          requirementId: requirements[0]!.id,
          verdict: 'equivalent',
          confidence: 0.99,
          evidenceStart: 0,
          evidenceEnd: generated.length,
        }];
      },
    );

    expect(result.findings[0]?.requirement.text).toBe(original);
    expect(result.findings[0]?.status).toBe('preserved');
  });
});
