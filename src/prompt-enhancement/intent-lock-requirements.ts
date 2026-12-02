/**
 * IntentLock structured requirement analysis.
 *
 * Deterministic, evidence-backed candidate extraction. This module intentionally
 * distinguishes visible wording evidence from semantic equivalence: it never
 * treats a missing phrase as proof of a contradiction.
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
  { kind: 'permission', pattern: /\b(?:ask (?:me )?before|ask first|ask me first|confirm before|confirm with (?:me|the user) first|wait for (?:my|the user's) approval|wait for approval|(?:get|obtain) (?:my|the user's) approval before|only after (?:i|we|the user) approve|do not proceed until (?:i|we|the user) confirm|not allowed to|with (?:my|the user's) permission|do not deploy|don't deploy|read[- ]only|approval required)\b/i, confidence: 'high' },
  { kind: 'must_not', pattern: /\b(?:do not|don't|never|must not|mustn't|should not|shouldn't|cannot|can't|avoid|refrain from|without|under no circumstances|no (?:changes|modifications|edits|deletions|deployments) to)\b/i, confidence: 'high' },
  { kind: 'output_format', pattern: /\b(?:return only|return .* as|provide .* as|respond (?:in|with)|output (?:only )?(?:as|in)|as json|in json|as a table|in markdown|as csv|json only|csv only|bullet points|one[- ]line|one line|as a list)\b/i, confidence: 'high' },
  { kind: 'verification', pattern: /\b(?:verify|validation|validate|run (?:the )?tests?|run (?:the )?test suite|(?:add|include|write|create) (?:a )?(?:(?:unit|integration|regression) )?tests?|regression tests?|test (?:the )?(?:change|result|implementation)|rollback|roll back|backup first|dry[- ]run)\b/i, confidence: 'high' },
  { kind: 'non_goal', pattern: /\b(?:out of scope|not in scope|do not touch|leave .* unchanged|no need to|skip .*|don't change)\b/i, confidence: 'high' },
  { kind: 'scope', pattern: /\b(?:only|exactly|without changing|keep .* unchanged|do not modify|no other files|limit .* to)\b/i, confidence: 'medium' },
  { kind: 'uncertainty', pattern: /\b(?:maybe|possibly|might|not sure|check whether|check if|review whether|if applicable|if unclear|when unclear|if unsure|when uncertain|ask if unclear|i think)\b/i, confidence: 'medium' },
  { kind: 'must', pattern: /^(?:please\s+)?(?:use|prefer|implement|maintain|follow|support|provide|build)\b|\b(?:must|required|need to|needs to|should|make sure|ensure|always|include|preserve|keep)\b/i, confidence: 'medium' },
];

/**
 * A connector is considered a requirement boundary only when the text after it
 * starts with a known instruction marker. This avoids splitting ordinary prose
 * such as "update the parser and improve performance".
 */
const REQUIREMENT_PREFIX = /^(?:(?:please\s+)?(?:do not|don't|never|must not|mustn't|should not|shouldn't|cannot|can't|avoid|refrain from|without|under no circumstances|no (?:changes|modifications|edits|deletions|deployments) to|not allowed to|ask (?:me )?before|ask first|ask me first|confirm before|confirm with (?:me|the user) first|wait for (?:my|the user's) approval|wait for approval|(?:get|obtain) (?:my|the user's) approval before|only after (?:i|we|the user) approve|do not proceed until (?:i|we|the user) confirm|with (?:my|the user's) permission|approval required|read[- ]only|return|provide|respond|format|write|give|run|execute|test|verify|validate|check (?:whether|if)|review whether|make sure|ensure|must|required|need to|needs to|should|always|include|preserve|keep|use|prefer|implement|maintain|follow|support|provide|build|only|exactly|out of scope|not in scope|no need to|leave|skip|rollback|roll back|backup first|dry[- ]run|maybe|possibly|might|not sure|i think)\b)/i;

interface TextSlice {
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

function trimSlice(text: string, start: number, end: number, absoluteStart: number): TextSlice | null {
  const raw = text.slice(start, end);
  const leading = raw.search(/\S/);
  if (leading < 0) return null;

  const value = raw.trim();
  if (value.length < 8) return null;

  const sliceStart = start + leading;
  return {
    text: value,
    start: absoluteStart + sliceStart,
    end: absoluteStart + sliceStart + value.length,
  };
}

function splitCompoundClause(clause: TextSlice): readonly TextSlice[] {
  const result: TextSlice[] = [];
  const separator = /(?:,\s*(?:and\s+)?|\s+\b(?:and|also|but)\b\s+)/gi;
  let cursor = 0;

  for (const match of clause.text.matchAll(separator)) {
    const separatorStart = match.index ?? 0;
    const rightRawStart = separatorStart + match[0].length;
    const rightText = clause.text.slice(rightRawStart).trimStart();

    if (!REQUIREMENT_PREFIX.test(rightText)) continue;

    const left = trimSlice(clause.text, cursor, separatorStart, clause.start);
    if (left) result.push(left);

    const rightLeading = clause.text.slice(rightRawStart).search(/\S/);
    cursor = rightRawStart + Math.max(0, rightLeading);
  }

  const last = trimSlice(clause.text, cursor, clause.text.length, clause.start);
  if (last) result.push(last);

  return result.length > 0 ? result : [clause];
}

function splitClauses(text: string): readonly TextSlice[] {
  const clauses: TextSlice[] = [];
  const expression = /[^!?;\n]+?(?:[!?;]+|\.(?=\s|$)|\n|$)/g;

  for (const match of text.matchAll(expression)) {
    const raw = match[0] ?? '';
    const leading = raw.search(/\S/);
    if (leading < 0) continue;

    const value = raw.trim();
    if (value.length < 8) continue;

    const start = (match.index ?? 0) + leading;
    const clause: TextSlice = {
      text: value,
      start,
      end: start + value.length,
    };
    clauses.push(...splitCompoundClause(clause));
  }

  return clauses;
}

function classifyClause(value: string): { kind: IntentRequirementKindV1; confidence: 'high' | 'medium' } | null {
  for (const rule of RULES) {
    if (rule.pattern.test(value)) return { kind: rule.kind, confidence: rule.confidence };
  }
  return null;
}

interface WordToken {
  readonly value: string;
  readonly start: number;
  readonly end: number;
}

function wordTokens(text: string): readonly WordToken[] {
  const tokens: WordToken[] = [];
  const expression = /[\p{L}\p{N}_]+(?:['’][\p{L}\p{N}_]+)?/gu;

  for (const match of text.matchAll(expression)) {
    const value = match[0];
    const start = match.index ?? 0;
    tokens.push({
      value: value.normalize('NFC').replace(/[’]/gu, "'").toLowerCase(),
      start,
      end: start + value.length,
    });
  }

  return tokens;
}

/**
 * Find a local, ordered token match while tolerating up to two inserted words
 * between original words. This accepts formatting/qualifier insertions but
 * does not claim that synonyms or reordered instructions are equivalent.
 */
const REQUIREMENT_CONTROL_TOKENS: ReadonlySet<string> = new Set([
  'not', 'never', 'no', 'without', 'cannot', "can't", "don't", "doesn't", "didn't",
  'must', "mustn't", 'should', "shouldn't", 'would', "wouldn't", 'could', "couldn't",
  'may', 'might', 'can', 'will', "won't", 'shall', 'only', 'unless', 'until', 'always',
]);

function hasSentenceBoundaryBetween(text: string, leftEnd: number, rightStart: number): boolean {
  // Include the first character of the right token so a dot inside an
  // identifier or URL (API.ts, example.test) is not mistaken for sentence end.
  return /(?:[!?;](?=\s|$)|\.(?=\s|$)|\r?\n)/u.test(text.slice(leftEnd, rightStart + 1));
}

/**
 * Find local, ordered wording evidence without crossing sentence boundaries.
 * Control words (negation, modality, and exclusivity) must match exactly, and
 * technical identities must be present inside this evidence span rather than
 * somewhere unrelated in the generated body.
 */
function findNormalizedPhraseEvidence(requirementText: string, generatedText: string): string | null {
  const required = wordTokens(requirementText);
  const generated = wordTokens(generatedText);
  if (required.length === 0 || generated.length === 0) return null;

  const requiredControls = required
    .filter((token) => REQUIREMENT_CONTROL_TOKENS.has(token.value))
    .map((token) => token.value);
  const maxTokenIndexGap = 3; // next word plus at most two inserted words

  for (let start = 0; start < generated.length; start += 1) {
    if (generated[start]?.value !== required[0]?.value) continue;

    let cursor = start;
    let matched = true;

    for (let requiredIndex = 1; requiredIndex < required.length; requiredIndex += 1) {
      const target = required[requiredIndex]?.value;
      let next = -1;
      const previous = generated[cursor]!;
      const limit = Math.min(generated.length - 1, cursor + maxTokenIndexGap);

      for (let candidate = cursor + 1; candidate <= limit; candidate += 1) {
        const candidateToken = generated[candidate]!;
        if (hasSentenceBoundaryBetween(generatedText, previous.end, candidateToken.start)) break;
        if (candidateToken.value === target) {
          next = candidate;
          break;
        }
      }

      if (next < 0) {
        matched = false;
        break;
      }
      cursor = next;
    }

    if (!matched) continue;

    const first = generated[start]!;
    const last = generated[cursor]!;
    const evidence = generatedText.slice(first.start, last.end);
    const evidenceControls = generated
      .slice(start, cursor + 1)
      .filter((token) => REQUIREMENT_CONTROL_TOKENS.has(token.value))
      .map((token) => token.value);

    // An inserted "not", "must", "only", etc. can reverse or narrow the
    // instruction even while the ordinary words still appear in order.
    if (
      requiredControls.length !== evidenceControls.length
      || requiredControls.some((token, index) => token !== evidenceControls[index])
    ) continue;

    // Reject a control word introduced immediately before the phrase, e.g.
    // "Change the API" -> "Do not change the API". Ignore prior sentences.
    let leadingControl = false;
    for (let index = start - 1; index >= Math.max(0, start - 3); index -= 1) {
      const previous = generated[index]!;
      const next = generated[index + 1]!;
      if (hasSentenceBoundaryBetween(generatedText, previous.end, next.start)) break;
      if (REQUIREMENT_CONTROL_TOKENS.has(previous.value)) {
        leadingControl = true;
        break;
      }
    }
    if (leadingControl) continue;

    if (!exactTechnicalIdentitiesPreserved(requirementText, evidence)) continue;
    return evidence;
  }

  return null;
}

const TECHNICAL_IDENTITY_PATTERNS: readonly RegExp[] = [
  /(?:[A-Za-z]:[\\/])?(?:[\w.-]+[\\/])+[\w.-]+\.[A-Za-z0-9]+/g,
  /https?:\/\/[^\s<>"']+/gi,
  /\b(?:feature|fix|release|hotfix|chore|origin)\/[\w.-]+/g,
  /#[0-9]+\b|\b[A-Z][A-Z0-9]{1,9}-\d+\b/g,
  /@[\w.-]+\/[\w.-]+/g,
  /\b[a-z][a-zA-Z0-9]*[A-Z][A-Za-z0-9]*\b/g,
  /\b[A-Z][a-z]+(?:[A-Z][A-Za-z0-9]*)+\b/g,
  /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g,
  /\b[0-9a-f]{7,40}\b/gi,
];

function extractTechnicalIdentities(text: string): readonly string[] {
  const identities: string[] = [];

  for (const pattern of TECHNICAL_IDENTITY_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      let identity = match[0];
      // Sentence punctuation is not normally part of a pasted URL. Normalize
      // only terminal punctuation; preserve case and URL path/query spelling.
      // Sentence punctuation is not part of technical names or URLs. Preserve
      // punctuation inside the identity while dropping terminal prose delimiters.
      identity = identity.replace(/[.,!?;:]+$/u, '');
      if (identity.length > 0) identities.push(identity);
    }
  }

  return [...new Set(identities)];
}

function exactTechnicalIdentitiesPreserved(requirementText: string, generatedEvidence: string): boolean {
  const required = extractTechnicalIdentities(requirementText);
  if (required.length === 0) return true;

  const evidence = new Set(extractTechnicalIdentities(generatedEvidence));
  return required.every((identity) => evidence.has(identity));
}

/**
 * Extract explicit, independently reviewable requirements with source offsets.
 * This is a deterministic candidate extractor, not an interpretation oracle.
 */
export function extractIntentRequirementsV1(originalPrompt: string): readonly IntentRequirementV1[] {
  if (typeof originalPrompt !== 'string') {
    throw new TypeError('IntentLock: originalPrompt must be a string.');
  }

  const requirements: IntentRequirementV1[] = [];

  for (const clause of splitClauses(originalPrompt)) {
    const classification = classifyClause(clause.text);
    if (!classification) continue;

    requirements.push({
      id: `req_${String(requirements.length + 1).padStart(4, '0')}`,
      kind: classification.kind,
      text: clause.text,
      start: clause.start,
      end: clause.end,
      confidence: classification.confidence,
    });
  }

  return requirements;
}

/**
 * Compare extracted requirements against generated text using ordered phrase
 * evidence and exact technical-identity checks. A missing match is a review
 * signal, not proof of contradiction.
 */
export function analyzeIntentRequirementsV1(
  originalPrompt: string,
  generatedText: string,
): IntentRequirementAnalysisV1 {
  if (typeof generatedText !== 'string') {
    throw new TypeError('IntentLock: generatedText must be a string.');
  }

  const requirements = extractIntentRequirementsV1(originalPrompt);
  const findings: IntentRequirementFindingV1[] = requirements.map((requirement) => {
    const evidence = findNormalizedPhraseEvidence(requirement.text, generatedText);
    const preserved = evidence !== null;

    return {
      requirement,
      status: preserved
        ? 'preserved'
        : requirement.confidence === 'high' ? 'not_found' : 'needs_review',
      evidence,
      explanation: preserved
        ? 'The original requirement words appear in order within one sentence; control words and detected technical identities retain their exact spelling.'
        : requirement.confidence === 'high'
          ? 'No sufficiently close ordered wording match was found; this is a review signal, not proof of contradiction.'
          : 'No sufficiently close ordered wording match was found for this medium-confidence candidate; review whether it is a true requirement.',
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
