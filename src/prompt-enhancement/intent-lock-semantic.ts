/**
 * IntentLock optional semantic comparison.
 *
 * Provider-neutral, injected evaluator. Evaluator output is untrusted and is
 * diagnostic only; it never changes Nexpath's send/block decision.
 */
import {
  analyzeIntentRequirementsV1,
  type IntentRequirementFindingV1,
  type IntentRequirementV1,
} from './intent-lock-requirements.js';

export const INTENT_REQUIREMENT_SEMANTIC_VERSION_V1 = '1.0.0' as const;
export const INTENT_REQUIREMENT_SEMANTIC_CONFIDENCE_THRESHOLD_V1 = 0.9 as const;

export type IntentRequirementSemanticVerdictV1 =
  | 'equivalent'
  | 'different'
  | 'uncertain';

export type IntentRequirementSemanticStatusV1 =
  | 'preserved'
  | 'not_preserved'
  | 'needs_review';

export interface IntentRequirementSemanticEvaluatorInputV1 {
  readonly requirements: readonly IntentRequirementV1[];
  readonly generatedText: string;
}

/** Unknown is intentional: provider responses must pass runtime validation. */
export type IntentRequirementSemanticEvaluatorV1 = (
  input: IntentRequirementSemanticEvaluatorInputV1,
) => Promise<unknown>;

export interface IntentRequirementSemanticFindingV1 {
  readonly requirement: IntentRequirementV1;
  readonly deterministicStatus: 'preserved' | 'not_found' | 'needs_review';
  readonly status: IntentRequirementSemanticStatusV1;
  readonly verdict: IntentRequirementSemanticVerdictV1 | null;
  readonly confidence: number | null;
  readonly evidence: string | null;
  readonly assessmentSource: 'phrase_match' | 'semantic_evaluator' | 'fallback';
  readonly explanation: string;
}

export interface IntentRequirementSemanticComparisonV1 {
  readonly version: typeof INTENT_REQUIREMENT_SEMANTIC_VERSION_V1;
  readonly confidenceThreshold: typeof INTENT_REQUIREMENT_SEMANTIC_CONFIDENCE_THRESHOLD_V1;
  readonly counts: Readonly<{
    total: number;
    preserved: number;
    notPreserved: number;
    needsReview: number;
    evaluated: number;
  }>;
  readonly findings: readonly IntentRequirementSemanticFindingV1[];
}

interface ValidAssessment {
  readonly requirementId: string;
  readonly verdict: IntentRequirementSemanticVerdictV1;
  readonly confidence: number;
  readonly evidenceStart: number;
  readonly evidenceEnd: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isVerdict(value: unknown): value is IntentRequirementSemanticVerdictV1 {
  return value === 'equivalent' || value === 'different' || value === 'uncertain';
}

function validateAssessment(
  value: unknown,
  requirementIds: ReadonlySet<string>,
  generatedText: string,
): ValidAssessment | null {
  if (!isRecord(value)) return null;

  const { requirementId, verdict, confidence, evidenceStart, evidenceEnd } = value;
  if (
    typeof requirementId !== 'string'
    || !requirementIds.has(requirementId)
    || !isVerdict(verdict)
    || typeof confidence !== 'number'
    || !Number.isFinite(confidence)
    || confidence < 0
    || confidence > 1
    || !Number.isSafeInteger(evidenceStart)
    || !Number.isSafeInteger(evidenceEnd)
    || (evidenceStart as number) < 0
    || (evidenceEnd as number) <= (evidenceStart as number)
    || (evidenceEnd as number) > generatedText.length
  ) {
    return null;
  }

  const evidence = generatedText.slice(evidenceStart as number, evidenceEnd as number);
  const evidenceTokens = evidence.match(/[\p{L}\p{N}]+/gu) ?? [];
  // A one-token citation (for example, just `JSON`) is not enough evidence to
  // support a semantic equivalence verdict. Keep these cases at human review.
  if (evidence.trim().length < 3 || evidenceTokens.length < 2) return null;

  return {
    requirementId,
    verdict,
    confidence,
    evidenceStart: evidenceStart as number,
    evidenceEnd: evidenceEnd as number,
  };
}

function fallbackFinding(
  requirement: IntentRequirementV1,
  deterministicStatus: 'not_found' | 'needs_review',
): IntentRequirementSemanticFindingV1 {
  return {
    requirement,
    deterministicStatus,
    status: 'needs_review',
    verdict: null,
    confidence: null,
    evidence: null,
    assessmentSource: 'fallback',
    explanation: 'Semantic evaluation was unavailable or invalid; human review is required.',
  };
}

/**
 * Compare extracted requirements using a caller-supplied semantic evaluator.
 *
 * Exact normalized phrase matches are accepted deterministically and are not
 * sent to the evaluator. For other requirements, only a valid verdict with a
 * verifiable generated-text evidence span and confidence >= 0.9 is accepted.
 * Missing, malformed, uncertain, low-confidence, or failed evaluations become
 * needs_review. Evidence must span at least two lexical tokens. Results are diagnostic only and must never authorize sending.
 */
export async function compareIntentRequirementsSemanticallyV1(
  originalPrompt: string,
  generatedText: string,
  evaluate: IntentRequirementSemanticEvaluatorV1,
): Promise<IntentRequirementSemanticComparisonV1> {
  if (typeof generatedText !== 'string') {
    throw new TypeError('IntentLock: generatedText must be a string.');
  }
  if (typeof evaluate !== 'function') {
    throw new TypeError('IntentLock: semantic evaluator must be a function.');
  }

  const deterministic = analyzeIntentRequirementsV1(originalPrompt, generatedText);
  const findingsById = new Map<string, IntentRequirementSemanticFindingV1>();
  const unresolved = deterministic.findings.filter(
    (finding): finding is IntentRequirementFindingV1 & {
      status: 'not_found' | 'needs_review';
    } => finding.status !== 'preserved',
  );

  for (const finding of deterministic.findings) {
    if (finding.status === 'preserved') {
      findingsById.set(finding.requirement.id, {
        requirement: finding.requirement,
        deterministicStatus: 'preserved',
        status: 'preserved',
        verdict: 'equivalent',
        confidence: 1,
        evidence: finding.evidence,
        assessmentSource: 'phrase_match',
        explanation: 'The normalized original requirement phrase is present in the generated text.',
      });
    }
  }

  let acceptedAssessments = new Map<string, ValidAssessment>();
  let evaluatorFailed = false;

  if (unresolved.length > 0) {
    const requirementIds = new Set(unresolved.map((finding) => finding.requirement.id));

    try {
      // The evaluator is an untrusted integration boundary. Pass frozen defensive
      // copies so provider code cannot mutate the requirement objects later returned
      // in the report, even when it ignores the TypeScript readonly annotations.
      const evaluatorRequirements = Object.freeze(
        unresolved.map((finding) => Object.freeze({ ...finding.requirement })),
      );
      const rawAssessments = await evaluate({
        requirements: evaluatorRequirements,
        generatedText,
      });

      if (!Array.isArray(rawAssessments)) {
        evaluatorFailed = true;
      } else {
        const seen = new Set<string>();
        for (const rawAssessment of rawAssessments) {
          // A partially malformed response is not a trustworthy batch. Do not
          // silently skip invalid rows while accepting other evaluator decisions.
          if (!isRecord(rawAssessment) || typeof rawAssessment.requirementId !== 'string') {
            evaluatorFailed = true;
            break;
          }

          const id = rawAssessment.requirementId;
          if (!requirementIds.has(id) || seen.has(id)) {
            evaluatorFailed = true;
            break;
          }
          seen.add(id);

          const assessment = validateAssessment(rawAssessment, requirementIds, generatedText);
          if (!assessment) {
            evaluatorFailed = true;
            break;
          }
          acceptedAssessments.set(id, assessment);
        }
      }
    } catch {
      evaluatorFailed = true;
    }

    for (const finding of unresolved) {
      const assessment = acceptedAssessments.get(finding.requirement.id);
      if (evaluatorFailed || !assessment) {
        findingsById.set(finding.requirement.id, fallbackFinding(
          finding.requirement,
          finding.status,
        ));
        continue;
      }

      const evidence = generatedText.slice(assessment.evidenceStart, assessment.evidenceEnd);
      const confident = assessment.confidence >= INTENT_REQUIREMENT_SEMANTIC_CONFIDENCE_THRESHOLD_V1;

      if (!confident || assessment.verdict === 'uncertain') {
        findingsById.set(finding.requirement.id, {
          requirement: finding.requirement,
          deterministicStatus: finding.status,
          status: 'needs_review',
          verdict: assessment.verdict,
          confidence: assessment.confidence,
          evidence,
          assessmentSource: 'semantic_evaluator',
          explanation: 'The semantic evaluator could not establish equivalence with sufficient confidence.',
        });
      } else if (assessment.verdict === 'equivalent') {
        findingsById.set(finding.requirement.id, {
          requirement: finding.requirement,
          deterministicStatus: finding.status,
          status: 'preserved',
          verdict: assessment.verdict,
          confidence: assessment.confidence,
          evidence,
          assessmentSource: 'semantic_evaluator',
          explanation: 'The semantic evaluator judged the cited generated-text span equivalent at sufficient confidence.',
        });
      } else {
        findingsById.set(finding.requirement.id, {
          requirement: finding.requirement,
          deterministicStatus: finding.status,
          status: 'not_preserved',
          verdict: assessment.verdict,
          confidence: assessment.confidence,
          evidence,
          assessmentSource: 'semantic_evaluator',
          explanation: 'The semantic evaluator judged the cited generated-text span different at sufficient confidence; review before acting.',
        });
      }
    }
  }

  const findings = deterministic.requirements.map((requirement) => (
    findingsById.get(requirement.id)
      ?? fallbackFinding(requirement, 'needs_review')
  ));

  return {
    version: INTENT_REQUIREMENT_SEMANTIC_VERSION_V1,
    confidenceThreshold: INTENT_REQUIREMENT_SEMANTIC_CONFIDENCE_THRESHOLD_V1,
    counts: {
      total: findings.length,
      preserved: findings.filter((finding) => finding.status === 'preserved').length,
      notPreserved: findings.filter((finding) => finding.status === 'not_preserved').length,
      needsReview: findings.filter((finding) => finding.status === 'needs_review').length,
      evaluated: findings.filter((finding) => finding.assessmentSource === 'semantic_evaluator').length,
    },
    findings,
  };
}


/** Content-free summary attached to prepare results; never contains requirement or prompt text. */
export interface IntentRequirementSemanticSummaryV1 {
  readonly version: typeof INTENT_REQUIREMENT_SEMANTIC_VERSION_V1;
  readonly provider: 'openai-compatible';
  readonly model: string;
  readonly status: 'completed' | 'completed_with_review' | 'unavailable' | 'not_needed';
  readonly counts: Readonly<{ total: number; preserved: number; notPreserved: number; needsReview: number; evaluated: number }>;
}
