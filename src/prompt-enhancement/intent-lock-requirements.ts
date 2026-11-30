/**
 * IntentLock structured requirement analysis.
 *
 * This module adds deterministic, evidence-backed requirement records without
 * pretending that lexical matching is full semantic understanding. It is
 * intentionally additive: callers can adopt it without changing v1 reports.
 */

export type IntentRequirementKindV1 =
  | 'must'
  | 'must_not'
  | 'scope'
  | 'permission'
  | 'output_format'
  | 'verification'
  | 'non_goal'
  | 'uncertainty';

export type IntentRequirementStatusV1 =
  | 'preserved'
  | 'not_found'
  | 'needs_review';

export interface IntentRequirementV1 {
  readonly id: string;
  readonly kind: IntentRequirementKindV1;
  readonly text: string;
  readonly start: number;
  readonly end: number;
  readonly confidence: 'high' | 'medium';
}

export interface IntentRequirementFindingV1 {
  readonly requirement: IntentRequirementV1;
  readonly status: IntentRequirementStatusV1;
  readonly evidence: string | null;
  readonly explanation: string;
}

export interface IntentRequirementAnalysisV1 {
  readonly version: '1.0.0';
  readonly requirements: readonly IntentRequirementV1[];
  readonly findings: readonly IntentRequirementFindingV1[];
  readonly counts: Readonly<{
    total: number;
    preserved: number;
    notFound: number;
    needsReview: number;
  }>;
}

const RULES: readonly {
  kind: IntentRequirementKindV1;
  pattern: RegExp;
  confidence: 'high' | 'medium';
}[] = [
  { kind: 'permission', pattern: /\b(?:ask (?:me )?before|ask first|with (?:my|the user's) permission|do not deploy|read[- ]only|approval required)\b/i, confidence: 'high' },
  { kind: 'must_not', pattern: /\b(?:do not|don't|never|must not|mustn't|avoid)\b/i, confidence: 'high' },
  { kind: 'output_format', pattern: /\b(?:as json|in json|as a table|in markdown|as csv|bullet points|one[- ]line|as a list)\b/i, confidence: 'high' },
  { kind: 'verification', pattern: /\b(?:verify|validation|run (?:the )?tests|add (?:a )?test|regression test|rollback|roll back|backup first|dry[- ]run)\b/i, confidence: 'high' },
  { kind: 'non_goal', pattern: /\b(?:out of scope|not in scope|do not touch|leave .* unchanged|no need to|skip .*|don't change)\b/i, confidence: 'high' },
  { kind: 'scope', pattern: /\b(?:only|exactly|without changing|keep .* unchanged|do not modify|no other files)\b/i, confidence: 'medium' },
  { kind: 'uncertainty', pattern: /\b(?:maybe|possibly|might|not sure|check whether|review whether|if applicable)\b/i, confidence: 'medium' },
  { kind: 'must', pattern: /\b(?:must|required|make sure|ensure|always|include|preserve|keep)\b/i, confidence: 'medium' },
];

function splitClauses(text: string): readonly { text: string; start: number; end: number }[] {
  const clauses: { text: string; start: number; end: number }[] = [];
  const expression = /[^!?;\n]+?(?:[!?;]+|\.(?=\s|$)|\n|$)/g;
  for (const match of text.matchAll(expression)) {
    const raw = match[0] ?? '';
    const leading = raw.search(/\S/);
    if (leading < 0) continue;
    const value = raw.trim();
    const start = (match.index ?? 0) + leading;
    if (value.length >= 8) clauses.push({ text: value, start, end: start + value.length });
  }
  return clauses;
}

function classifyClause(value: string): { kind: IntentRequirementKindV1; confidence: 'high' | 'medium' } | null {
  for (const rule of RULES) {
    if (rule.pattern.test(value)) return { kind: rule.kind, confidence: rule.confidence };
  }
  return null;
}

function normalize(value: string): string {
  return value.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function findNormalizedPhraseEvidence(requirementText: string, generatedText: string): string | null {
  const tokens = normalize(requirementText).split(' ').filter(Boolean);
  if (tokens.length === 0) return null;

  // Only normalized letter/number tokens enter this expression. Separators may
  // differ (spaces, punctuation, paths), but the returned evidence is source text.
  const expression = new RegExp(
    '(^|[^\\p{L}\\p{N}])('
      + tokens.join('[^\\p{L}\\p{N}]+')
      + ')(?=$|[^\\p{L}\\p{N}])',
    'iu',
  );
  return expression.exec(generatedText)?.[2] ?? null;
}

function exactTechnicalIdentitiesPreserved(requirementText: string, generatedText: string): boolean {
  const patterns = [
    /(?:[A-Za-z0-9_.-]+\/)+[A-Za-z0-9_.-]+\.[A-Za-z0-9]+/g,
    /https?:\/\/[^\s<>"']+/gi,
    /\b(?:feature|fix|release|hotfix|chore|origin)\/[\w.-]+/gi,
    /\b[A-Z][A-Z0-9]+-\d+\b/g,
    /\b[a-z][a-zA-Z0-9]*[A-Z][A-Za-z0-9]*\b/g,
    /\b[A-Z][a-z]+(?:[A-Z][A-Za-z0-9]*)+\b/g,
  ];
  const identities = new Set(patterns.flatMap((pattern) => requirementText.match(pattern) ?? []));
  return [...identities].every((identity) => generatedText.includes(identity));
}
/**
 * Extract explicit, independently reviewable requirements with source offsets.
 * This is a deterministic candidate extractor, not an interpretation oracle.
 */
export function extractIntentRequirementsV1(originalPrompt: string): readonly IntentRequirementV1[] {
  if (typeof originalPrompt !== 'string') {
    throw new TypeError('IntentLock: originalPrompt must be a string.');
  }
  return splitClauses(originalPrompt).flatMap((clause, index) => {
    const classification = classifyClause(clause.text);
    if (!classification) return [];
    return [{
      id: `req_${String(index + 1).padStart(4, '0')}`,
      kind: classification.kind,
      text: clause.text,
      start: clause.start,
      end: clause.end,
      confidence: classification.confidence,
    }];
  });
}

/**
 * Compare extracted requirements against generated text using conservative
 * normalized phrase evidence. A missing phrase is never called a contradiction:
 * it is reported as not_found for human review.
 */
export function analyzeIntentRequirementsV1(
  originalPrompt: string,
  generatedText: string,
): IntentRequirementAnalysisV1 {
  if (typeof generatedText !== 'string') {
    throw new TypeError('IntentLock: generatedText must be a string.');
  }

  const requirements = extractIntentRequirementsV1(originalPrompt);
  const normalizedGenerated = normalize(generatedText);
  const findings: IntentRequirementFindingV1[] = requirements.map((requirement) => {
    const normalizedRequirement = normalize(requirement.text);
    const phrasePreserved = normalizedRequirement.length > 0
      && (' ' + normalizedGenerated + ' ').includes(' ' + normalizedRequirement + ' ');
    const evidence = phrasePreserved
      && exactTechnicalIdentitiesPreserved(requirement.text, generatedText)
      ? findNormalizedPhraseEvidence(requirement.text, generatedText)
      : null;
    const preserved = evidence !== null;

    return {
      requirement,
      status: preserved
        ? 'preserved'
        : requirement.confidence === 'high' ? 'not_found' : 'needs_review',
      evidence,
      explanation: preserved
        ? 'The original requirement text is present in the generated text.'
        : requirement.confidence === 'high'
          ? 'No normalized phrase match was found; this is a review signal, not proof of contradiction.'
          : 'No normalized phrase match was found for this medium-confidence candidate; review whether it is a true requirement.',
    };
  });

  const preserved = findings.filter((item) => item.status === 'preserved').length;
  const notFound = findings.filter((item) => item.status === 'not_found').length;
  const needsReview = findings.filter((item) => item.status === 'needs_review').length;

  return {
    version: '1.0.0',
    requirements,
    findings,
    counts: {
      total: findings.length,
      preserved,
      notFound,
      needsReview,
    },
  };
}
