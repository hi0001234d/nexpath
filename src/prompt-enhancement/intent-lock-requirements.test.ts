import { describe, expect, it } from 'vitest';

import {
  analyzeIntentRequirementsV1,
  extractIntentRequirementsV1,
} from './intent-lock-requirements.js';

describe('IntentLock structured requirements', () => {
  it('extracts typed requirements with exact source text and offsets', () => {
    const prompt = 'Update the parser. Do not change src/API.ts. Run the tests.';
    const requirements = extractIntentRequirementsV1(prompt);

    expect(requirements).toHaveLength(2);
    expect(requirements[0]).toMatchObject({
      kind: 'must_not',
      text: 'Do not change src/API.ts.',
      confidence: 'high',
    });
    expect(prompt.slice(requirements[0]!.start, requirements[0]!.end))
      .toBe(requirements[0]!.text);
    expect(requirements[1]).toMatchObject({
      kind: 'verification',
      text: 'Run the tests.',
    });
  });

  it('recognizes output, permission, and non-goal requirements', () => {
    const requirements = extractIntentRequirementsV1(
      'Return the result as JSON. Ask me before deploying. Leave the billing module unchanged.',
    );

    expect(requirements.map((item) => item.kind)).toEqual([
      'output_format',
      'permission',
      'non_goal',
    ]);
  });

  it('reports phrase evidence without claiming semantic equivalence', () => {
    const original = 'Do not change src/API.ts. Run the tests.';
    const analysis = analyzeIntentRequirementsV1(
      original,
      'Do not change src/API.ts.',
    );

    expect(analysis.version).toBe('1.0.0');
    expect(analysis.counts).toEqual({
      total: 2,
      preserved: 1,
      notFound: 1,
      needsReview: 0,
    });
    expect(analysis.findings[0]?.status).toBe('preserved');
    expect(analysis.findings[0]?.evidence).toBe('Do not change src/API.ts.');
    expect(analysis.findings[1]?.status).toBe('not_found');
    expect(analysis.findings[1]?.explanation).toContain('not proof of contradiction');
  });

  it('routes missing medium-confidence candidates to human review', () => {
    const analysis = analyzeIntentRequirementsV1(
      'Make sure the README is included.',
      'Update the source files.',
    );

    expect(analysis.counts.needsReview).toBe(1);
    expect(analysis.findings[0]?.status).toBe('needs_review');
  });

  it('does not treat case or punctuation differences as lost requirements', () => {
    const analysis = analyzeIntentRequirementsV1(
      'Return the result as JSON.',
      'return the result as json',
    );

    expect(analysis.counts.preserved).toBe(1);
    expect(analysis.counts.notFound).toBe(0);
  });

  it('rejects non-string inputs at runtime', () => {
    expect(() => extractIntentRequirementsV1(null as unknown as string))
      .toThrow(TypeError);
    expect(() => analyzeIntentRequirementsV1('Keep this unchanged.', null as unknown as string))
      .toThrow(TypeError);
  });
});


describe('IntentLock structured technical identity preservation', () => {
  it('does not case-fold a file path when reporting a requirement as preserved', () => {
    const analysis = analyzeIntentRequirementsV1(
      'Do not change src/API.ts.',
      'Do not change src/api.ts.',
    );

    expect(analysis.counts.preserved).toBe(0);
    expect(analysis.counts.notFound).toBe(1);
  });

  it('keeps ordinary natural-language comparison case-insensitive', () => {
    const analysis = analyzeIntentRequirementsV1(
      'Return the result as JSON.',
      'return the result as json',
    );

    expect(analysis.counts.preserved).toBe(1);
  });

  it('preserves exact case for camel-case identifiers inside requirements', () => {
    const analysis = analyzeIntentRequirementsV1(
      'Keep importCsv unchanged.',
      'Keep importCSV unchanged.',
    );

    expect(analysis.counts.preserved).toBe(0);
    expect(analysis.counts.needsReview).toBe(1);
  });
});


describe('IntentLock phrase evidence precision', () => {
  it('does not match a required phrase as a substring inside a different word', () => {
    const analysis = analyzeIntentRequirementsV1(
      'Do not change the API.',
      'Undo not change the API.',
    );

    expect(analysis.counts.preserved).toBe(0);
    expect(analysis.counts.notFound).toBe(1);
  });

  it('returns the actual generated wording as evidence', () => {
    const generated = 'return the result as json';
    const analysis = analyzeIntentRequirementsV1(
      'Return the result as JSON.',
      generated,
    );

    expect(analysis.findings[0]?.evidence).toBe(generated);
  });
});
