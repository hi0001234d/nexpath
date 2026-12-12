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
    expect(analysis.findings[0]?.evidence).toBe('Do not change src/API.ts');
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

describe('IntentLock requirement extraction — compound instructions', () => {
  it('splits independent requirements joined in the same sentence and preserves source offsets', () => {
    const prompt = 'Do not change src/API.ts and run the tests, and return the result as JSON.';
    const requirements = extractIntentRequirementsV1(prompt);

    expect(requirements.map((item) => item.kind)).toEqual([
      'must_not',
      'verification',
      'output_format',
    ]);
    for (const item of requirements) {
      expect(prompt.slice(item.start, item.end)).toBe(item.text);
    }
  });

  it('does not split ordinary prose when the next clause has no requirement marker', () => {
    const requirements = extractIntentRequirementsV1(
      'Make the landing page faster and improve the layout.',
    );

    expect(requirements).toEqual([]);
  });
});

describe('IntentLock evidence matching — inserted wording and technical identities', () => {
  it('accepts a close ordered wording match with up to two inserted words', () => {
    const analysis = analyzeIntentRequirementsV1(
      'Return the result as JSON.',
      'Return the result as formatted structured JSON.',
    );

    expect(analysis.counts.preserved).toBe(1);
    expect(analysis.findings[0]?.evidence).toBe('Return the result as formatted structured JSON');
  });

  it('does not accept reordered requirement words as preserved', () => {
    const analysis = analyzeIntentRequirementsV1(
      'Do not change src/API.ts.',
      'Change src/API.ts, but do not.',
    );

    expect(analysis.counts.preserved).toBe(0);
  });

  it('preserves numbered and project issue identifiers exactly', () => {
    const original = 'Make sure PROJ-4821 and #317 remain unchanged.';
    const preserved = analyzeIntentRequirementsV1(
      original,
      'Make sure PROJ-4821 and #317 remain unchanged.',
    );
    const changed = analyzeIntentRequirementsV1(
      original,
      'Make sure PROJ-4821 and #318 remain unchanged.',
    );

    expect(preserved.counts.preserved).toBe(1);
    expect(changed.counts.preserved).toBe(0);
  });

  it('treats terminal sentence punctuation as outside a URL identity', () => {
    const analysis = analyzeIntentRequirementsV1(
      'Make sure to check https://example.test/RunBook.',
      'Make sure to check https://example.test/RunBook',
    );

    expect(analysis.counts.preserved).toBe(1);
  });
});


describe('IntentLock evidence matching — semantic controls and sentence boundaries', () => {
  it('does not assemble a requirement from separate generated sentences', () => {
    const analysis = analyzeIntentRequirementsV1(
      'Do not change the public API.',
      'Do not change anything. The public API stays unchanged.',
    );

    expect(analysis.counts.preserved).toBe(0);
    expect(analysis.counts.notFound).toBe(1);
  });

  it('does not let a correct technical identity elsewhere rescue a changed path', () => {
    const analysis = analyzeIntentRequirementsV1(
      'Do not change src/API.ts.',
      'Do not change src/api.ts. The original path was src/API.ts.',
    );

    expect(analysis.counts.preserved).toBe(0);
    expect(analysis.counts.notFound).toBe(1);
  });

  it('does not treat an inserted negation as preservation', () => {
    const analysis = analyzeIntentRequirementsV1(
      'You must change the public API.',
      'You must not change the public API.',
    );

    expect(analysis.counts.preserved).toBe(0);
    expect(analysis.counts.needsReview).toBe(1);
  });

  it('does not treat a leading negation as preservation', () => {
    const analysis = analyzeIntentRequirementsV1(
      'Ensure backward compatibility remains intact.',
      'Do not ensure backward compatibility remains intact.',
    );

    expect(analysis.counts.preserved).toBe(0);
    expect(analysis.counts.needsReview).toBe(1);
  });

  it('does not treat a contracted leading negation as preservation', () => {
    const analysis = analyzeIntentRequirementsV1(
      'Ensure backward compatibility remains intact.',
      "Don't ensure backward compatibility remains intact.",
    );

    expect(analysis.counts.preserved).toBe(0);
    expect(analysis.counts.needsReview).toBe(1);
  });

  it('allows harmless inserted wording while preserving the same control words', () => {
    const analysis = analyzeIntentRequirementsV1(
      'Do not change src/API.ts.',
      'Please do not ever change src/API.ts.',
    );

    expect(analysis.counts.preserved).toBe(1);
  });
});

describe('IntentLock requirement extraction — approval, scope, and prohibition language', () => {
  it('recognizes common approval and scope formulations', () => {
    const requirements = extractIntentRequirementsV1(
      'Wait for my approval before deployment. Only update the retry handler. Verify the result with unit tests.',
    );

    expect(requirements.map((item) => item.kind)).toEqual([
      'permission',
      'scope',
      'verification',
    ]);
  });

  it('recognizes explicit no-change and conditional approval constraints', () => {
    const requirements = extractIntentRequirementsV1(
      'No changes to src/API.ts. Do not proceed until I confirm.',
    );

    expect(requirements.map((item) => item.kind)).toEqual([
      'must_not',
      'permission',
    ]);
  });
});


describe('IntentLock requirement extraction — imperative and incomplete wording', () => {
  it('recognizes direct implementation instructions without extracting ordinary first-person prose', () => {
    const requirements = extractIntentRequirementsV1(
      'Use TypeScript. I use Python at school. Prefer the existing database.',
    );

    expect(requirements.map((item) => item.text)).toEqual([
      'Use TypeScript.',
      'Prefer the existing database.',
    ]);
    expect(requirements.map((item) => item.kind)).toEqual(['must', 'must']);
  });

  it('recognizes plural test instructions as verification requirements', () => {
    const requirements = extractIntentRequirementsV1(
      'Add unit tests. Include regression tests.',
    );

    expect(requirements.map((item) => item.kind)).toEqual([
      'verification',
      'verification',
    ]);
  });

  it('recognizes output-only format constraints', () => {
    const requirements = extractIntentRequirementsV1(
      'Return only JSON. Respond with CSV.',
    );

    expect(requirements.map((item) => item.kind)).toEqual([
      'output_format',
      'output_format',
    ]);
  });

  it('recognizes explicit uncertainty conditions', () => {
    const requirements = extractIntentRequirementsV1(
      'If unclear, request more context. Review whether the cause is known.',
    );

    expect(requirements.map((item) => item.kind)).toEqual([
      'uncertainty',
      'uncertainty',
    ]);
  });

  it('splits compound instructions when the second requirement is an imperative', () => {
    const prompt = 'Do not change src/API.ts, and use TypeScript.';
    const requirements = extractIntentRequirementsV1(prompt);

    expect(requirements.map((item) => item.text)).toEqual([
      'Do not change src/API.ts',
      'use TypeScript.',
    ]);
    for (const item of requirements) {
      expect(prompt.slice(item.start, item.end)).toBe(item.text);
    }
  });
});
