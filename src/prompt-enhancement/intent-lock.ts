
/**
 * IntentLock — Nexpath Prompt Enhancement
 *
 * Version: 1.0.1
 *
 * Structured reporting for the existing prompt-preservation engine.
 *
 * Design principles:
 * - Reuse Nexpath's existing preservation-floor engine.
 * - Preserve the exact original requirement text.
 * - Never silently discard malformed findings.
 * - Deduplicate equivalent findings deterministically.
 * - Keep report ordering stable.
 * - Leave final send/block decisions to safety-sendability.ts.
 */

import type {
  PromptEnhancementPreservationFloorIdV1,
  PromptEnhancementPreservationFloorViolationV1,
} from './preservation-floors.js';

/* ============================================================
 * 1. PUBLIC CONSTANTS AND TYPES
 * ============================================================
 */

export const INTENT_LOCK_VERSION_V1 = '1.0.1' as const;

export type IntentLockRuleIdV1 =
  PromptEnhancementPreservationFloorIdV1;

export type IntentLockStatusV1 =
  | 'safe'
  | 'violations_found';

export interface IntentLockViolationV1 {
  readonly ruleId: IntentLockRuleIdV1;

  /**
   * Exact requirement text supplied by the preservation engine.
   * Do not normalize or rewrite this value.
   */
  readonly lostRequirement: string;

  /**
   * Original explanation supplied by the preservation engine.
   */
  readonly explanation: string;
}

export interface IntentLockReportV1 {
  readonly version: typeof INTENT_LOCK_VERSION_V1;
  readonly safe: boolean;
  readonly violationCount: number;
  readonly status: IntentLockStatusV1;
  readonly violations: readonly IntentLockViolationV1[];
}

/* ============================================================
 * 2. RULE REGISTRY
 * ============================================================
 *
 * Keep this list synchronized with
 * PromptEnhancementPreservationFloorIdV1.
 *
 * The imported TypeScript type remains authoritative.
 */

const RULE_ORDER: readonly IntentLockRuleIdV1[] = [
  'commands',
  'file_paths',
  'module_api_names',
  'branch_names',
  'issue_ids',
  'stack_traces',
  'error_names',
  'test_names',
  'urls',
  'output_format_instructions',
  'constraints',
  'non_goals',
  'do_not_statements',
  'permission_boundaries',
  'data_safety_boundaries',
  'rollback_verification_requests',
  'uncertainty_language',
  'sensitive_action_verb_mood',
];

const RULE_ORDER_INDEX: ReadonlyMap<string, number> = new Map(
  RULE_ORDER.map((rule, index) => [rule, index]),
);

/* ============================================================
 * 3. INTERNAL TYPES
 * ============================================================
 */

interface NormalizedFinding {
  readonly ruleId: IntentLockRuleIdV1;
  readonly lostRequirement: string;
  readonly explanation: string;
  readonly deduplicationKey: string;
}

/* ============================================================
 * 4. NORMALIZATION
 * ============================================================
 */

/**
 * Normalize text only for comparisons.
 *
 * Important:
 * The displayed requirement itself is never modified.
 */
function normalizeForComparison(value: string): string {
  // Keep comparison case-sensitive: paths, commands, and identifiers may be
  // case-sensitive on the target platform or in the user's toolchain.
  return value
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n+/g, ' ')
    .trim();
}

/**
 * Create a stable duplicate-detection key.
 */
function createDeduplicationKey(
  finding: Pick<NormalizedFinding, 'ruleId' | 'lostRequirement'>,
): string {
  return [
    finding.ruleId,
    normalizeForComparison(finding.lostRequirement),
  ].join(':');
}

/* ============================================================
 * 5. RUNTIME INPUT VALIDATION
 * ============================================================
 */

function isValidFinding(
  value: unknown,
): value is PromptEnhancementPreservationFloorViolationV1 {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const finding = value as Record<string, unknown>;

  return (
    typeof finding.floorId === 'string'
    && RULE_ORDER_INDEX.has(finding.floorId)
    && typeof finding.lostFromOriginal === 'string'
    && finding.lostFromOriginal.trim().length > 0
    && typeof finding.hardFailReason === 'string'
    && finding.hardFailReason.trim().length > 0
  );
}

/**
 * Invalid internal findings are treated as programming errors.
 *
 * They are never silently converted into an empty successful report.
 */
function assertValidFindings(
  findings: unknown,
): asserts findings is readonly PromptEnhancementPreservationFloorViolationV1[] {
  if (!Array.isArray(findings)) {
    throw new TypeError(
      'IntentLock: findings must be an array.',
    );
  }

  for (let index = 0; index < findings.length; index += 1) {
    if (!isValidFinding(findings[index])) {
      throw new TypeError(
        `IntentLock: invalid preservation finding at index ${index}.`,
      );
    }
  }
}

/* ============================================================
 * 6. FINDING CONVERSION
 * ============================================================
 */

function normalizeFinding(
  finding: PromptEnhancementPreservationFloorViolationV1,
): NormalizedFinding {
  /**
   * Preserve exact source text.
   *
   * Trimming is used only to reject empty strings.
   * It is not applied to the stored requirement or explanation.
   */
  const normalized: Omit<
    NormalizedFinding,
    'deduplicationKey'
  > = {
    ruleId: finding.floorId,
    lostRequirement: finding.lostFromOriginal,
    explanation: finding.hardFailReason,
  };

  return {
    ...normalized,
    deduplicationKey: createDeduplicationKey(normalized),
  };
}

/* ============================================================
 * 7. DEDUPLICATION
 * ============================================================
 */

function deduplicateFindings(
  findings: readonly NormalizedFinding[],
): readonly NormalizedFinding[] {
  const seen = new Set<string>();
  const unique: NormalizedFinding[] = [];

  for (const finding of findings) {
    if (seen.has(finding.deduplicationKey)) {
      continue;
    }

    seen.add(finding.deduplicationKey);
    unique.push(finding);
  }

  return unique;
}

/* ============================================================
 * 8. DETERMINISTIC SORTING
 * ============================================================
 */

function sortFindings(
  findings: readonly NormalizedFinding[],
): readonly NormalizedFinding[] {
  return findings
    .map((finding, originalIndex) => ({
      finding,
      originalIndex,
    }))
    .sort((left, right) => {
      const leftOrder =
        RULE_ORDER_INDEX.get(left.finding.ruleId)
        ?? Number.MAX_SAFE_INTEGER;

      const rightOrder =
        RULE_ORDER_INDEX.get(right.finding.ruleId)
        ?? Number.MAX_SAFE_INTEGER;

      if (leftOrder !== rightOrder) {
        return leftOrder - rightOrder;
      }

      return left.originalIndex - right.originalIndex;
    })
    .map(({ finding }) => finding);
}

/* ============================================================
 * 9. REPORT CREATION
 * ============================================================
 */

/**
 * Convert preservation-floor findings into an IntentLock report.
 *
 * Throws TypeError for malformed internal input.
 * Never returns a successful report after silently dropping data.
 */
export function createIntentLockReportV1(
  findings: readonly PromptEnhancementPreservationFloorViolationV1[],
): IntentLockReportV1 {
  assertValidFindings(findings);

  const normalizedFindings = findings.map(normalizeFinding);

  const uniqueFindings = deduplicateFindings(
    normalizedFindings,
  );

  const orderedFindings = sortFindings(
    uniqueFindings,
  );

  const violations: readonly IntentLockViolationV1[] =
    orderedFindings.map((finding) => ({
      ruleId: finding.ruleId,
      lostRequirement: finding.lostRequirement,
      explanation: finding.explanation,
    }));

  const safe = violations.length === 0;

  return {
    version: INTENT_LOCK_VERSION_V1,
    safe,
    violationCount: violations.length,
    status: safe ? 'safe' : 'violations_found',
    violations,
  };
}

/* ============================================================
 * 10. RULE QUERY HELPERS
 * ============================================================
 */

/**
 * Check whether a particular preservation rule failed.
 */
export function intentLockHasRuleViolationV1(
  report: IntentLockReportV1,
  ruleId: IntentLockRuleIdV1,
): boolean {
  return report.violations.some(
    (violation) => violation.ruleId === ruleId,
  );
}

/**
 * Return all violations for a particular rule.
 */
export function getIntentLockViolationsByRuleV1(
  report: IntentLockReportV1,
  ruleId: IntentLockRuleIdV1,
): readonly IntentLockViolationV1[] {
  return report.violations.filter(
    (violation) => violation.ruleId === ruleId,
  );
}

/**
 * Return unique failed rules in stable report order.
 */
export function getIntentLockFailedRulesV1(
  report: IntentLockReportV1,
): readonly IntentLockRuleIdV1[] {
  const seen = new Set<IntentLockRuleIdV1>();
  const rules: IntentLockRuleIdV1[] = [];

  for (const violation of report.violations) {
    if (seen.has(violation.ruleId)) {
      continue;
    }

    seen.add(violation.ruleId);
    rules.push(violation.ruleId);
  }

  return rules;
}

/* ============================================================
 * 11. REPORT SUMMARY
 * ============================================================
 */

/**
 * Generate presentation-only summary text.
 *
 * This summary must never be used as a send authorization decision.
 */
export function summarizeIntentLockReportV1(
  report: IntentLockReportV1,
): string {
  if (report.safe) {
    return 'IntentLock: all preservation checks passed.';
  }

  const ruleCount = getIntentLockFailedRulesV1(report).length;

  return (
    `IntentLock: ${report.violationCount} preservation violation(s) found. `
    + `${ruleCount} distinct rule(s) affected.`
  );
}

/* ============================================================
 * 12. REPORT INTEGRITY VALIDATION
 * ============================================================
 */

/**
 * Validate a report received across a serialization or
 * application boundary.
 */
export function isValidIntentLockReportV1(
  value: unknown,
): value is IntentLockReportV1 {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const report = value as Record<string, unknown>;

  if (
    report.version !== INTENT_LOCK_VERSION_V1
    || typeof report.safe !== 'boolean'
    || typeof report.violationCount !== 'number'
    || !Number.isSafeInteger(report.violationCount)
    || report.violationCount < 0
    || !Array.isArray(report.violations)
  ) {
    return false;
  }

  const violations = report.violations;

  if (violations.length !== report.violationCount) {
    return false;
  }

  const expectedStatus: IntentLockStatusV1 =
    report.safe ? 'safe' : 'violations_found';

  if (report.status !== expectedStatus) {
    return false;
  }

  if (report.safe !== (violations.length === 0)) {
    return false;
  }

  return violations.every((value: unknown) => {
    if (typeof value !== 'object' || value === null) {
      return false;
    }

    const violation = value as Record<string, unknown>;

    return (
      typeof violation.ruleId === 'string'
      && RULE_ORDER_INDEX.has(violation.ruleId)
      && typeof violation.lostRequirement === 'string'
      && violation.lostRequirement.trim().length > 0
      && typeof violation.explanation === 'string'
      && violation.explanation.trim().length > 0
    );
  });
}
