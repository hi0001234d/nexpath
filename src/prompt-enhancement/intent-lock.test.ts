import { describe, expect, it } from 'vitest';

import {
  createIntentLockReportV1,
  getIntentLockFailedRulesV1,
  getIntentLockViolationsByRuleV1,
  intentLockHasRuleViolationV1,
  isValidIntentLockReportV1,
  summarizeIntentLockReportV1,
} from './intent-lock.js';
import type { PromptEnhancementPreservationFloorViolationV1 } from './preservation-floors.js';

function finding(
  overrides: Partial<PromptEnhancementPreservationFloorViolationV1> = {},
): PromptEnhancementPreservationFloorViolationV1 {
  return {
    floorId: 'constraints',
    lostFromOriginal: 'Do not change the public API.',
    hardFailReason: 'The generated body dropped the constraint.',
    ...overrides,
  };
}

describe('IntentLock report construction', () => {
  it('creates a safe report when the preservation engine reports no violations', () => {
    const report = createIntentLockReportV1([]);

    expect(report).toEqual({
      version: '1.0.1',
      safe: true,
      violationCount: 0,
      status: 'safe',
      violations: [],
    });
    expect(isValidIntentLockReportV1(report)).toBe(true);
  });

  it('maps preservation-floor findings without rewriting their source text', () => {
    const source = finding({
      lostFromOriginal: '  Do NOT rename src/PaymentAPI.ts  ',
      hardFailReason: '  Keep the exact path and casing.  ',
    });
    const report = createIntentLockReportV1([source]);

    expect(report.violations).toEqual([{
      ruleId: 'constraints',
      lostRequirement: source.lostFromOriginal,
      explanation: source.hardFailReason,
    }]);
    expect(report.safe).toBe(false);
    expect(report.status).toBe('violations_found');
    expect(report.violationCount).toBe(1);
  });

  it('deduplicates identical findings after whitespace normalization', () => {
    const report = createIntentLockReportV1([
      finding({ lostFromOriginal: 'keep   this path' }),
      finding({ lostFromOriginal: 'keep this path' }),
    ]);

    expect(report.violationCount).toBe(1);
  });

  it('does not merge case-sensitive paths or identifiers', () => {
    const report = createIntentLockReportV1([
      finding({ floorId: 'file_paths', lostFromOriginal: 'src/API.ts' }),
      finding({ floorId: 'file_paths', lostFromOriginal: 'src/api.ts' }),
    ]);

    expect(report.violationCount).toBe(2);
    expect(report.violations.map((item) => item.lostRequirement)).toEqual([
      'src/API.ts',
      'src/api.ts',
    ]);
  });

  it('orders violations by the preservation-floor registry', () => {
    const report = createIntentLockReportV1([
      finding({ floorId: 'urls', lostFromOriginal: 'https://example.test' }),
      finding({ floorId: 'commands', lostFromOriginal: 'npm run test' }),
      finding({ floorId: 'constraints', lostFromOriginal: 'no API changes' }),
    ]);

    expect(report.violations.map((item) => item.ruleId)).toEqual([
      'commands',
      'urls',
      'constraints',
    ]);
  });

  it('rejects malformed findings instead of silently returning a safe report', () => {
    expect(() => createIntentLockReportV1([
      null,
    ] as unknown as readonly PromptEnhancementPreservationFloorViolationV1[]))
      .toThrow(TypeError);

    expect(() => createIntentLockReportV1([
      finding({ floorId: 'not_a_real_rule' as never }),
    ])).toThrow(/invalid preservation finding at index 0/);

    expect(() => createIntentLockReportV1([
      finding({ lostFromOriginal: '   ' }),
    ])).toThrow(/invalid preservation finding at index 0/);
  });
});

describe('IntentLock report helpers', () => {
  const report = createIntentLockReportV1([
    finding({ floorId: 'commands', lostFromOriginal: 'npm run test' }),
    finding({ floorId: 'constraints', lostFromOriginal: 'no API changes' }),
    finding({ floorId: 'constraints', lostFromOriginal: 'do not add dependencies' }),
  ]);

  it('answers rule queries', () => {
    expect(intentLockHasRuleViolationV1(report, 'commands')).toBe(true);
    expect(intentLockHasRuleViolationV1(report, 'urls')).toBe(false);
    expect(getIntentLockViolationsByRuleV1(report, 'constraints')).toHaveLength(2);
  });

  it('returns unique failed rules in stable order', () => {
    expect(getIntentLockFailedRulesV1(report)).toEqual(['commands', 'constraints']);
  });

  it('summarizes the report without exposing raw requirement text', () => {
    expect(summarizeIntentLockReportV1(report))
      .toBe('IntentLock: 3 preservation violation(s) found. 2 distinct rule(s) affected.');
    expect(summarizeIntentLockReportV1(createIntentLockReportV1([])))
      .toBe('IntentLock: all preservation checks passed.');
  });

  it('validates report invariants', () => {
    expect(isValidIntentLockReportV1(report)).toBe(true);
    expect(isValidIntentLockReportV1({
      ...report,
      violationCount: 99,
    })).toBe(false);
    expect(isValidIntentLockReportV1(null)).toBe(false);
  });
});

describe('IntentLock mutation resistance — tampered report invariants', () => {
  const validReport = createIntentLockReportV1([
    finding({
      floorId: 'file_paths',
      lostFromOriginal: 'src/API.ts',
      hardFailReason: 'The generated body changed the path identity.',
    }),
  ]);

  const invalidMutations: readonly {
    name: string;
    mutate: (report: typeof validReport) => unknown;
  }[] = [
    {
      name: 'safe flag flipped while violations remain',
      mutate: (report) => ({ ...report, safe: true }),
    },
    {
      name: 'status changed independently of safe',
      mutate: (report) => ({ ...report, status: 'safe' }),
    },
    {
      name: 'violation count incremented',
      mutate: (report) => ({ ...report, violationCount: report.violationCount + 1 }),
    },
    {
      name: 'fractional violation count',
      mutate: (report) => ({ ...report, violationCount: 1.5 }),
    },
    {
      name: 'unsafe version substituted',
      mutate: (report) => ({ ...report, version: '9.9.9' }),
    },
    {
      name: 'unknown rule identifier injected',
      mutate: (report) => ({
        ...report,
        violations: [{ ...report.violations[0], ruleId: 'unknown_rule' }],
      }),
    },
    {
      name: 'empty lost requirement injected',
      mutate: (report) => ({
        ...report,
        violations: [{ ...report.violations[0], lostRequirement: '   ' }],
      }),
    },
    {
      name: 'empty explanation injected',
      mutate: (report) => ({
        ...report,
        violations: [{ ...report.violations[0], explanation: '' }],
      }),
    },
    {
      name: 'violation removed without updating count',
      mutate: (report) => ({ ...report, violations: [] }),
    },
    {
      name: 'negative count substituted',
      mutate: (report) => ({ ...report, violationCount: -1 }),
    },
  ];

  it.each(invalidMutations)('rejects mutation: $name', ({ mutate }) => {
    expect(isValidIntentLockReportV1(mutate(validReport))).toBe(false);
  });

  it('rejects a report whose empty status is mutated into a violation status', () => {
    const safeReport = createIntentLockReportV1([]);
    expect(isValidIntentLockReportV1({
      ...safeReport,
      status: 'violations_found',
    })).toBe(false);
  });

  it('keeps the exact original requirement when report creation receives a case-only variant', () => {
    const upper = createIntentLockReportV1([
      finding({ floorId: 'file_paths', lostFromOriginal: 'src/API.ts' }),
    ]);
    const lower = createIntentLockReportV1([
      finding({ floorId: 'file_paths', lostFromOriginal: 'src/api.ts' }),
    ]);

    expect(upper.violations[0]?.lostRequirement).toBe('src/API.ts');
    expect(lower.violations[0]?.lostRequirement).toBe('src/api.ts');
    expect(upper.violations[0]?.lostRequirement).not.toBe(lower.violations[0]?.lostRequirement);
  });

  it('rejects duplicate violations introduced after report creation', () => {
    const duplicateReport = {
      ...validReport,
      violationCount: 2,
      violations: [
        ...validReport.violations,
        { ...validReport.violations[0] },
      ],
    };

    expect(isValidIntentLockReportV1(duplicateReport)).toBe(false);
  });

  it('rejects duplicate requirements hidden by whitespace changes', () => {
    const duplicateReport = {
      ...validReport,
      violationCount: 2,
      violations: [
        ...validReport.violations,
        {
          ...validReport.violations[0],
          lostRequirement: '  src/API.ts  ',
        },
      ],
    };

    expect(isValidIntentLockReportV1(duplicateReport)).toBe(false);
  });

  it('rejects reports whose rule order is not canonical', () => {
    const unsorted = createIntentLockReportV1([
      finding({ floorId: 'commands', lostFromOriginal: 'npm run test' }),
      finding({ floorId: 'file_paths', lostFromOriginal: 'src/index.ts' }),
    ]);
    const mutated = {
      ...unsorted,
      violations: [...unsorted.violations].reverse(),
    };

    expect(isValidIntentLockReportV1(mutated)).toBe(false);
  });

  it('accepts multiple findings from the same rule in stable order', () => {
    const sameRule = createIntentLockReportV1([
      finding({ floorId: 'file_paths', lostFromOriginal: 'src/a.ts' }),
      finding({ floorId: 'file_paths', lostFromOriginal: 'src/b.ts' }),
    ]);

    expect(isValidIntentLockReportV1(sameRule)).toBe(true);
  });
});
