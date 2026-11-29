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
    expect(analysis.findings[1]?.status).toBe('not_found');
    expect(analysis.findings[1]?.explanation).toContain('not proof of contradiction');
  });

  it('routes missing medium-confidence candidates to human review', () => {\n    const analysis = analyzeIntentRequirementsV1(\n      'Make sure the README is included.',\n      'Update the source files.',\n    );\n\n    expect(analysis.counts.needsReview).toBe(1);\n    expect(analysis.findings[0]?.status).toBe('needs_review');\n  });\n\n  it('does not treat case or punctuation differences as lost requirements', () => {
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
