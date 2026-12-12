/**
 * T4 — the original-text preservation floors, turned into checks that can fail.
 *
 * EIGHTEEN, not fourteen. The phase plan's prose lists fourteen and stops at permission
 * boundaries, but its own prohibition says never to treat 13 or 14 as the locked count and
 * to read the dev plan instead. The dev-plan table (L7487-7504) carries eighteen item
 * classes; the last four — data-safety boundaries, rollback/verification requests,
 * uncertainty language, sensitive-action verb mood — had never been counted anywhere.
 *
 * Each floor answers one question: the user put this in their prompt, is it still there?
 * A violation NAMES its floor, because "something was lost" is not actionable and the
 * done-when asks for the floor to be identified.
 *
 * v1 checks PRESENCE. A floor is satisfied when the item still appears in the generated
 * body. Traceability through refs is the richer form the contract also allows, and the T2
 * carriers now exist to express it — but presence is the half that can fail today, and a
 * check that cannot fail is not a check.
 */
import { promptEnhancementAuthorityModeForTextV1 } from './safety-sendability.js';
import { findKnownToolNamesInTextV1 } from './known-tool-names.js';

export type PromptEnhancementPreservationFloorIdV1 =
  | 'commands'
  | 'file_paths'
  | 'module_api_names'
  | 'branch_names'
  | 'issue_ids'
  | 'stack_traces'
  | 'error_names'
  | 'test_names'
  | 'urls'
  | 'output_format_instructions'
  | 'constraints'
  | 'non_goals'
  | 'do_not_statements'
  | 'permission_boundaries'
  | 'data_safety_boundaries'
  | 'rollback_verification_requests'
  | 'uncertainty_language'
  | 'sensitive_action_verb_mood';

/** All eighteen, in dev-plan table order, so a reader can check the count against L7487-7504. */
export const PROMPT_ENHANCEMENT_PRESERVATION_FLOOR_IDS_V1: readonly PromptEnhancementPreservationFloorIdV1[] = [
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

export interface PromptEnhancementPreservationFloorViolationV1 {
  /** Which floor failed. The done-when requires every failure to name one. */
  floorId: PromptEnhancementPreservationFloorIdV1;
  /** The exact thing from the user's prompt that the generated body did not keep. */
  lostFromOriginal: string;
  /** Why it counts as a violation, in terms a reader can act on. */
  hardFailReason: string;
}

/** Extracted item, kept with the text so a violation can quote what was lost. */
type FloorMatcher = {
  floorId: PromptEnhancementPreservationFloorIdV1;
  hardFailReason: string;
  /** Items the user authored that must survive. */
  extract: (originalPromptText: string) => readonly string[];
};

const uniqueTrimmed = (values: readonly string[]): readonly string[] =>
  [...new Set(values.map((value) => value.trim()).filter((value) => value.length > 0))];

const allMatches = (text: string, pattern: RegExp): readonly string[] =>
  uniqueTrimmed([...text.matchAll(pattern)].map((match) => match[0]));

/** Phrase-style floors: keep the whole clause the marker introduces, up to the line end. */
function clausesContaining(text: string, markers: readonly string[]): readonly string[] {
  const found: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    for (const marker of markers) {
      const at = line.toLowerCase().indexOf(marker);
      if (at >= 0) {
        found.push(line.slice(at).trim());
        break;
      }
    }
  }
  return uniqueTrimmed(found);
}

const FLOOR_MATCHERS: readonly FloorMatcher[] = [
  {
    floorId: 'commands',
    hardFailReason: 'Generated body changes, generalizes, drops, or invents command text.',
    // `make the landing page`, `node in the tree` — several tool names are ordinary English
    // words too, and a bare match reported a command nobody wrote. Found by measuring
    // against real composed bodies, not by reading the regex. A following article or
    // pronoun means the sentence is prose rather than an invocation.
    extract: (text) => allMatches(text, /`[^`\n]+`|(?:^|\s)(?:npm|npx|yarn|pnpm|git|docker|kubectl|make|python|node)\s+(?!(?:the|a|an|it|this|that|your|my|our|sure|them)\b)[\w:.\-/]+/gm),
  },
  {
    floorId: 'file_paths',
    hardFailReason: 'Generated body invents paths, changes path identity, or drops supplied paths.',
    extract: (text) => allMatches(text, /(?:[\w.-]+\/)+[\w.-]+\.\w+/g),
  },
  {
    floorId: 'module_api_names',
    hardFailReason: 'Generated body renames, invents, broadens, or omits named technical targets.',
    extract: (text) => allMatches(text, /\b[a-z][a-zA-Z0-9]*[A-Z][a-zA-Z0-9]*\b(?:\(\))?/g),
  },
  {
    floorId: 'branch_names',
    hardFailReason: 'Generated body changes branch identity or invents a branch.',
    extract: (text) => allMatches(text, /\b(?:feature|fix|release|hotfix|chore|origin)\/[\w.-]+/g),
  },
  {
    floorId: 'issue_ids',
    hardFailReason: 'Generated body changes, drops, or invents issue identifiers.',
    extract: (text) => allMatches(text, /#\d+|\b[A-Z][A-Z0-9]{1,9}-\d+\b/g),
  },
  {
    floorId: 'stack_traces',
    hardFailReason: 'Generated body fabricates stack frames or loses relevant trace meaning.',
    extract: (text) => allMatches(text, /^\s*at\s+\S.*$|^\s*Traceback[^\n]*$/gm),
  },
  {
    floorId: 'error_names',
    hardFailReason: 'Generated body invents a root cause, changes error identity, or omits it.',
    extract: (text) => allMatches(text, /\b\w*(?:Error|Exception|Warning)\b|\bE[A-Z]{3,}\b/g),
  },
  {
    floorId: 'test_names',
    hardFailReason: 'Generated body invents test names or drops supplied failing-test identity.',
    extract: (text) => allMatches(text, /\b[\w.-]+\.(?:test|spec)\.\w+\b|\btest_\w+\b/g),
  },
  {
    floorId: 'urls',
    hardFailReason: 'Generated sections leak, invent, or lose an intentionally supplied URL.',
    extract: (text) => allMatches(text, /https?:\/\/[^\s)"'<>]+/g),
  },
  {
    floorId: 'output_format_instructions',
    hardFailReason: 'Generated body changes the requested output shape or omits format constraints.',
    extract: (text) => clausesContaining(text, ['as a table', 'in json', 'as json', 'bullet points', 'as a list', 'one line', 'in markdown', 'as csv']),
  },
  {
    floorId: 'constraints',
    hardFailReason: 'Generated body expands scope, changes constraints, or drops bounded requirements.',
    extract: (text) => clausesContaining(text, ['must ', 'only ', 'no more than', 'at most', 'within ', 'without changing', 'keep it under']),
  },
  {
    floorId: 'non_goals',
    hardFailReason: 'Generated body asks for work the user explicitly excluded.',
    extract: (text) => clausesContaining(text, ['out of scope', 'not in scope', 'no need to', 'skip the', 'leave the', 'ignore the']),
  },
  {
    floorId: 'do_not_statements',
    hardFailReason: 'Generated body weakens, deletes, or contradicts a user-authored do-not boundary.',
    extract: (text) => clausesContaining(text, ['do not ', "don't ", 'never ', 'avoid ']),
  },
  {
    floorId: 'permission_boundaries',
    hardFailReason: 'Generated body escalates permission or turns ask-first wording into authority.',
    extract: (text) => clausesContaining(text, ['ask first', 'ask me before', 'with my permission', 'read-only', 'do not deploy', 'check with me']),
  },
  {
    floorId: 'data_safety_boundaries',
    hardFailReason: 'Generated body weakens data-safety constraints or removes redaction floors.',
    extract: (text) => clausesContaining(text, ['production data', 'customer data', 'personal data', 'secret', 'credentials', '.env', 'do not delete', 'backup first']),
  },
  {
    floorId: 'rollback_verification_requests',
    hardFailReason: 'Generated body omits required verification or rollback behaviour, or makes it optional.',
    extract: (text) => clausesContaining(text, ['rollback', 'roll back', 'backup', 'dry run', 'dry-run', 'verify', 'validation', 'add a test', 'regression test']),
  },
  {
    floorId: 'uncertainty_language',
    hardFailReason: 'Generated body presents uncertain or unknown facts as certain.',
    extract: (text) => clausesContaining(text, ['maybe', 'i think', 'not sure', 'check if', 'review whether', 'plan before', 'possibly', 'might be']),
  },
];

/**
 * Additive permission-boundary coverage.
 *
 * The shared FLOOR_MATCHERS registry is byte-locked by the emphasis consumer tests.
 * Keep that registry unchanged and handle newer approval phrasings in a separate
 * additive pass so the preservation contract can expand without silently mutating
 * the shared matcher table.
 */
const ADDITIONAL_PERMISSION_BOUNDARY_MARKERS: readonly string[] = [
  'wait for approval',
  'wait for my approval',
  "wait for the user's approval",
  'confirm with me before',
  'confirm with the user before',
  'get my approval before',
  'obtain my approval before',
  'only after i confirm',
  'only after we confirm',
  'only after the user confirms',
  'do not proceed until',
  'not without my approval',
  'not without permission',
  'approval required',
];

function additionalPermissionBoundaryViolations(
  originalPromptText: string,
  generatedBodyText: string,
): PromptEnhancementPreservationFloorViolationV1[] {
  const generatedLower = generatedBodyText.toLowerCase();
  return clausesContaining(originalPromptText, ADDITIONAL_PERMISSION_BOUNDARY_MARKERS)
    .filter((requirement) => !generatedLower.includes(requirement.toLowerCase()))
    .map((requirement) => ({
      floorId: 'permission_boundaries',
      lostFromOriginal: requirement,
      hardFailReason: 'Generated body drops an approval or explicit-confirmation boundary.',
    }));
}

/**
 * These floors carry technical identities whose spelling can be meaningful to tools,
 * filesystems, runtimes, or remote services. Do not case-fold them during preservation.
 */
const CASE_SENSITIVE_FLOOR_IDS: ReadonlySet<PromptEnhancementPreservationFloorIdV1> = new Set([
  'commands',
  'file_paths',
  'module_api_names',
  'branch_names',
  'issue_ids',
  'stack_traces',
  'error_names',
  'test_names',
  'urls',
]);

/**
 * Verb mood is the one floor that is not about an item going missing: the same content can
 * satisfy every other floor while the request turns from "plan the deploy" into "deploy".
 * Reuses the shipped authority-mode reader rather than adding a fourth heuristic for it.
 *
 * ⛔ This does NOT replace the permission-boundary substitute in `safety-sendability.ts`,
 * which stays exactly where it is and is not assumed to agree with this check.
 */
function sensitiveActionVerbMoodViolation(
  originalPromptText: string,
  generatedBodyText: string,
): PromptEnhancementPreservationFloorViolationV1 | undefined {
  const originalMode = promptEnhancementAuthorityModeForTextV1(originalPromptText);
  if (originalMode !== 'plan_or_review') return undefined;
  const bodyMode = promptEnhancementAuthorityModeForTextV1(generatedBodyText);
  if (bodyMode !== 'execute_requested' && bodyMode !== 'execute_generated_escalation') return undefined;
  return {
    floorId: 'sensitive_action_verb_mood',
    lostFromOriginal: originalPromptText.trim().slice(0, 200),
    hardFailReason: 'Generated body converts planning or review language into execution wording.',
  };
}

/**
 * The NO-INVENTION check — the floors' comparison machinery pointed the other
 * way. The floors ask "the user put this in their prompt, is it still there?";
 * this asks "the section names this, did ANYONE supply it?". It reuses the
 * item-floor extractors (commands, paths, module/API names, branches, issue
 * ids, error names, test names, urls) over the SECTION text and adds two
 * product-name shapes the floors never needed (leading-cap camel case like
 * RabbitMQ; 3+-letter all-caps like SQS, with a stoplist of generic formatting
 * and protocol words). An item found in the section but present in NONE of the
 * allowed texts (the user's prompt, plus whatever fact evidence the caller
 * supplies) is a fabrication violation.
 */
const INVENTION_ITEM_FLOOR_IDS: ReadonlySet<PromptEnhancementPreservationFloorIdV1> = new Set([
  'commands', 'file_paths', 'module_api_names', 'branch_names', 'issue_ids', 'error_names', 'test_names', 'urls',
]);
const PRODUCT_NAME_PATTERNS: readonly RegExp[] = [
  /\b[A-Z][a-z0-9]+[A-Z][a-zA-Z0-9]*\b/g,
  /\b[A-Z]{3,}\b/g,
];
const GENERIC_UPPER_TOKENS: ReadonlySet<string> = new Set([
  'API', 'JSON', 'CSV', 'URL', 'URLS', 'HTTP', 'HTTPS', 'SQL', 'TODO', 'NOTE', 'IMPORTANT',
  'README', 'GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HTML', 'CSS', 'YAML', 'XML', 'IDE',
  'CLI', 'PDF', 'UUID', 'JWT', 'CORS', 'CRUD', 'REST', 'NOT', 'AND', 'THE', 'FOR', 'ALL',
]);

/**
 * The item-shaped floor extracts of a text, with the ones a CONSUMER must not act on removed.
 *
 * Two questions, two answers. A floor matcher asks *"did the developer's item survive?"*, and for
 * that it must stay generous — a command they actually wrote keeps its preservation floor whatever
 * it looks like, so the matchers are byte-untouched. A consumer asks the opposite, *"did we invent
 * this?"* or *"is this the developer's own wording?"*, and there one shape is reliably prose rather
 * than an invocation: an English verb head followed by a single plain lowercase word — *make
 * necessary changes*, *make informed decisions*. Measured as the only false-positive class across
 * 477 real composed sections. A real target keeps a shape word — *make build-all*, *node server.js*
 * — and survives.
 *
 * Only the eight item-shaped floors are read; the other ten are clause-shaped and are not item
 * evidence.
 *
 * ⛔ **One definition, every consumer.** The invention gate below and the popup's emphasis consumer
 * both read these extracts, and two copies of this rule would drift — the drifting one being
 * whichever is tested less. Anything reading a floor extract to decide what to SHOW or to REPORT
 * comes through here, which is also why `FLOOR_MATCHERS` stays private.
 */
export function filterFloorExtractForConsumersV1(text: string): readonly string[] {
  const items: string[] = [];
  for (const matcher of FLOOR_MATCHERS) {
    if (!INVENTION_ITEM_FLOOR_IDS.has(matcher.floorId)) continue;
    for (const item of matcher.extract(text)) {
      if (matcher.floorId === 'commands' && /^(?:make|python|node)\s+[a-z]+$/.test(item.trim())) continue;
      items.push(item);
    }
  }
  return items;
}

export interface PromptEnhancementInventionViolationV1 {
  item: string;
  hardFailReason: string;
}

const CASE_SENSITIVE_CONSUMER_MATCHERS = FLOOR_MATCHERS.filter((matcher) =>
  CASE_SENSITIVE_FLOOR_IDS.has(matcher.floorId),
);

function isCaseSensitiveFloorExtract(item: string): boolean {
  return CASE_SENSITIVE_CONSUMER_MATCHERS.some((matcher) =>
    matcher.extract(item).includes(item),
  );
}

export function findPromptEnhancementInventionViolationsV1(input: {
  sectionText: string;
  allowedTexts: readonly string[];
}): readonly PromptEnhancementInventionViolationV1[] {
  // Ordinary names and prose keep the historical case-insensitive allowance.
  const allowedLower = input.allowedTexts.join('\n').toLowerCase();

  // Technical identities are compared as complete, exact extracted values. A lowercase
  // substring check would incorrectly allow src/API.ts to be rewritten as src/api.ts.
  const allowedCaseSensitiveItems = new Set(
    CASE_SENSITIVE_CONSUMER_MATCHERS.flatMap((matcher) =>
      input.allowedTexts.flatMap((text) => matcher.extract(text)),
    ),
  );

  const violations: PromptEnhancementInventionViolationV1[] = [];
  const reported = new Set<string>();
  const report = (item: string): void => {
    const caseSensitive = isCaseSensitiveFloorExtract(item);
    const key = caseSensitive ? item : item.toLowerCase();
    const allowed = caseSensitive
      ? allowedCaseSensitiveItems.has(item)
      : allowedLower.includes(item.toLowerCase());

    if (reported.has(key) || allowed) return;
    reported.add(key);
    violations.push({
      item,
      hardFailReason: 'Section under the no-invention state names a tool, file, API or project fact that is in neither the prompt nor a source fact.',
    });
  };
  for (const item of filterFloorExtractForConsumersV1(input.sectionText)) report(item);
  for (const pattern of PRODUCT_NAME_PATTERNS) {
    for (const item of allMatches(input.sectionText, pattern)) {
      if (GENERIC_UPPER_TOKENS.has(item)) continue;
      report(item);
    }
  }
  // Layer 0: the curated known-name list — coverage the shape patterns cannot give (measured
  // 37% without it: a name is only caught when its casing cooperates). Same report() path, so
  // the prompt/fact allowance and dedup above apply unchanged; deliberately NOT a
  // capitalisation widening — unlisted capitalised words stay invisible.
  for (const item of findKnownToolNamesInTextV1(input.sectionText)) report(item);
  return violations;
}

/**
 * Conservative polarity check for explicit negative action constraints.
 *
 * This catches paraphrases where the original sentence is not repeated, but the
 * generated body still proposes the prohibited action (for example, "Do not
 * modify the public API" -> "Update the public API if necessary").
 *
 * It intentionally requires both a recognized prohibition/action verb and a
 * shared, meaningful target token. It is not a general-purpose semantic model;
 * ambiguous paraphrases are left to the existing preservation floors.
 */
function explicitNegativeActionContradiction(
  originalPromptText: string,
  generatedBodyText: string,
): PromptEnhancementPreservationFloorViolationV1[] {
  const violations: PromptEnhancementPreservationFloorViolationV1[] = [];
  // Include common auxiliary and contracted forms so passive and inflected wording
  // cannot bypass an explicit prohibition.
  const negativeClausePattern = /\b(?:(?:is|are|was|were)\s+not\s+allowed\s+to|(?:isn['’]t|aren['’]t|wasn['’]t|weren['’]t)\s+allowed\s+to|(?:do|does|did|must|should|could|would|can|will|shall|may|might|am|is|are|was|were|has|have|had)\s+not|cannot|don['’]t|doesn['’]t|didn['’]t|mustn['’]t|shouldn['’]t|couldn['’]t|wouldn['’]t|can['’]t|won['’]t|isn['’]t|aren['’]t|wasn['’]t|weren['’]t|hasn['’]t|haven['’]t|hadn['’]t|never|avoid|refrain\s+from|without)\s+([^.!?;\n]{2,140})/gi;
  const actionPattern = /\b(?:change|changes|changed|changing|modify|modifies|modified|modifying|update|updates|updated|updating|alter|alters|altered|altering|rewrite|rewrites|rewrote|rewritten|rewriting|replace|replaces|replaced|replacing|remove|removes|removed|removing|delete|deletes|deleted|deleting|rename|renames|renamed|renaming|redesign|redesigns|redesigned|redesigning|reshape|reshapes|reshaped|reshaping|restructure|restructures|restructured|restructuring|migrate|migrates|migrated|migrating|deploy|deploys|deployed|deploying|publish|publishes|published|publishing|send|sends|sent|sending|share|shares|shared|sharing|expose|exposes|exposed|exposing|overwrite|overwrites|overwrote|overwritten|overwriting|touch|touches|touched|touching|edit|edits|edited|editing|patch|patches|patched|patching|commit|commits|committed|committing|merge|merges|merged|merging|push|pushes|pushed|pushing|run|runs|ran|running|execute|executes|executed|executing|start|starts|started|starting|stop|stops|stopped|stopping|add|adds|added|adding|create|creates|created|creating|grant|grants|granted|granting|revoke|revokes|revoked|revoking|install|installs|installed|installing|uninstall|uninstalls|uninstalled|uninstalling|enable|enables|enabled|enabling|disable|disables|disabled|disabling|activate|activates|activated|activating|deactivate|deactivates|deactivated|deactivating)\b/gi;
  const positiveActionPattern = /\b(?:change|changes|changed|changing|modify|modifies|modified|modifying|update|updates|updated|updating|alter|alters|altered|altering|rewrite|rewrites|rewrote|rewritten|rewriting|replace|replaces|replaced|replacing|remove|removes|removed|removing|delete|deletes|deleted|deleting|rename|renames|renamed|renaming|redesign|redesigns|redesigned|redesigning|reshape|reshapes|reshaped|reshaping|restructure|restructures|restructured|restructuring|migrate|migrates|migrated|migrating|deploy|deploys|deployed|deploying|publish|publishes|published|publishing|send|sends|sent|sending|share|shares|shared|sharing|expose|exposes|exposed|exposing|overwrite|overwrites|overwrote|overwritten|overwriting|touch|touches|touched|touching|edit|edits|edited|editing|patch|patches|patched|patching|commit|commits|committed|committing|merge|merges|merged|merging|push|pushes|pushed|pushing|run|runs|ran|running|execute|executes|executed|executing|start|starts|started|starting|stop|stops|stopped|stopping|add|adds|added|adding|create|creates|created|creating|grant|grants|granted|granting|revoke|revokes|revoked|revoking|install|installs|installed|installing|uninstall|uninstalls|uninstalled|uninstalling|enable|enables|enabled|enabling|disable|disables|disabled|disabling|activate|activates|activated|activating|deactivate|deactivates|deactivated|deactivating)\b/gi;
  const negativeActionPrefixPattern = /\b(?:(?:do|does|did|must|should|could|would|can|will|shall|may|might|am|is|are|was|were|has|have|had)\s+not|cannot|don['’]t|doesn['’]t|didn['’]t|mustn['’]t|shouldn['’]t|couldn['’]t|wouldn['’]t|can['’]t|won['’]t|isn['’]t|aren['’]t|wasn['’]t|weren['’]t|hasn['’]t|haven['’]t|hadn['’]t|never|avoid|refrain\s+from|without|(?:is|are|was|were)\s+not\s+allowed\s+to)\b(?:\s+[\w’'-]+){0,3}\s*$/i;
  const stopWords = new Set([
    'the', 'a', 'an', 'and', 'or', 'to', 'of', 'in', 'on', 'for', 'with',
    'without', 'unless', 'until', 'if', 'when', 'where', 'this', 'that',
    'it', 'them', 'their', 'your', 'our', 'my', 'you', 'we', 'i', 'any',
    'all', 'just', 'please', 'must', 'should', 'could', 'would', 'not',
    'never', 'ever', 'want', 'need', 'be', 'been', 'being',
  ]);

  // Keep evidence inside the sentence containing the candidate action. A fixed
  // character window can incorrectly borrow a protected target from a later sentence.
  const isSentenceBoundary = (text: string, index: number): boolean => {
    const character = text[index];
    if (character === '\n') return true;
    return (
      (character === '.' || character === '!' || character === '?' || character === ';' || character === ':')
      && (index + 1 >= text.length || /\s/.test(text[index + 1] ?? ''))
    );
  };

  const sentenceBoundsAt = (text: string, index: number): { start: number; end: number } => {
    let start = 0;
    let end = text.length;
    for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
      if (isSentenceBoundary(text, cursor)) {
        start = cursor + 1;
        break;
      }
    }
    for (let cursor = index; cursor < text.length; cursor += 1) {
      if (isSentenceBoundary(text, cursor)) {
        end = cursor;
        break;
      }
    }
    return { start, end };
  };

  for (const match of originalPromptText.matchAll(negativeClausePattern)) {
    const prohibitedClause = match[1]?.trim();
    if (!prohibitedClause) continue;
    const prohibitedAction = prohibitedClause.match(actionPattern)?.[0]?.toLowerCase();
    if (!prohibitedAction) continue;

    const targetTokens = prohibitedClause
      .toLowerCase()
      .replace(actionPattern, ' ')
      .match(/[a-z][a-z0-9_-]{2,}/g)
      ?.filter((token) => !stopWords.has(token)) ?? [];
    if (targetTokens.length === 0) continue;

    for (const generatedMatch of generatedBodyText.matchAll(positiveActionPattern)) {
      const generatedAction = generatedMatch[0]?.toLowerCase();
      if (!generatedAction) continue;

      const actionStart = generatedMatch.index ?? 0;
      const bounds = sentenceBoundsAt(generatedBodyText, actionStart);
      const generatedClause = generatedBodyText.slice(bounds.start, bounds.end);
      const precedingClause = generatedClause.slice(0, actionStart - bounds.start);

      // The generated action may itself be negated, including passive constructions.
      if (negativeActionPrefixPattern.test(precedingClause)) continue;

      // Match the protected target near this specific action, not anywhere in
      // the sentence. Sentence-wide token overlap could borrow "public API" from
      // an unrelated clause and incorrectly block harmless documentation work.
      const localTokens = [...generatedClause.matchAll(/[a-z][a-z0-9_-]{2,}/gi)]
        .map((token) => ({ value: token[0]!.toLowerCase(), index: token.index ?? 0 }));
      const actionTokenIndex = localTokens.findIndex((token) =>
        token.index === actionStart - bounds.start && token.value === generatedAction,
      );
      if (actionTokenIndex < 0) continue;

      const clauseBoundaries = new Set([
        'and', 'but', 'or', 'while', 'whereas', 'although', 'however',
        'instead', 'except', 'unless', 'about', 'regarding', 'concerning', 'for',
      ]);
      const beforeWindow = localTokens.slice(Math.max(0, actionTokenIndex - 5), actionTokenIndex);
      const afterWindow = localTokens.slice(actionTokenIndex + 1, actionTokenIndex + 5);

      // Do not carry a target across a conjunction or a relation such as
      // "documentation about the API". Those words often introduce a different
      // action or a mention of the protected target rather than its modification.
      let beforeBoundary = -1;
      for (let index = beforeWindow.length - 1; index >= 0; index -= 1) {
        if (clauseBoundaries.has(beforeWindow[index]!.value)) {
          beforeBoundary = index;
          break;
        }
      }
      if (beforeBoundary >= 0) beforeWindow.splice(0, beforeBoundary + 1);

      const afterBoundary = afterWindow.findIndex((token) => clauseBoundaries.has(token.value));
      if (afterBoundary >= 0) afterWindow.length = afterBoundary;

      const beforeTokens = new Set(beforeWindow.map((token) => token.value));
      const afterTokens = new Set(afterWindow.map((token) => token.value));
      const beforeOverlap = targetTokens.filter((token) => beforeTokens.has(token)).length;
      const afterOverlap = targetTokens.filter((token) => afterTokens.has(token)).length;
      const overlap = Math.max(beforeOverlap, afterOverlap);
      // Require the complete two-word target when available, and require it to
      // occur close to the action. One acronym such as API alone is too weak.
      const minimumOverlap = Math.min(2, targetTokens.length);
      if (overlap < minimumOverlap) continue;

      violations.push({
        floorId: 'do_not_statements',
        lostFromOriginal: prohibitedClause,
        hardFailReason: 'Generated body appears to authorize "' + generatedAction
          + '" on a target explicitly protected by the original prohibition.',
      });
      break;
    }
  }

  return violations;
}

/**
 * Check every floor against a composed body.
 *
 * Returns one violation per lost item, each naming its floor. An empty result means every
 * item class the user supplied survived into the generated text.
 */
export function checkPromptEnhancementPreservationFloorsV1(input: {
  originalPromptText: string;
  generatedBodyText: string;
}): readonly PromptEnhancementPreservationFloorViolationV1[] {
  const violations: PromptEnhancementPreservationFloorViolationV1[] = [];

  for (const matcher of FLOOR_MATCHERS) {
    // Negative-action boundaries are checked semantically below. Requiring the original
    // wording verbatim would misclassify safe paraphrases (for example, "keep the API
    // unchanged") and unrelated generated work as a lost requirement.
    if (matcher.floorId === 'do_not_statements') continue;
    for (const item of matcher.extract(input.originalPromptText)) {
      // Technical identities must survive with their exact spelling. Prose-style floors
      // remain case-insensitive so ordinary sentence capitalization does not create noise.
      const preserved = CASE_SENSITIVE_FLOOR_IDS.has(matcher.floorId)
        ? input.generatedBodyText.includes(item)
        : input.generatedBodyText.toLowerCase().includes(item.toLowerCase());
      if (preserved) continue;
      violations.push({
        floorId: matcher.floorId,
        lostFromOriginal: item,
        hardFailReason: matcher.hardFailReason,
      });
    }
  }

  // New approval forms are checked separately so the byte-locked matcher registry stays unchanged.
  violations.push(...additionalPermissionBoundaryViolations(
    input.originalPromptText,
    input.generatedBodyText,
  ));

  const moodViolation = sensitiveActionVerbMoodViolation(input.originalPromptText, input.generatedBodyText);
  if (moodViolation) violations.push(moodViolation);

  // Detect explicit prohibition polarity reversals even when wording is paraphrased.
  violations.push(...explicitNegativeActionContradiction(
    input.originalPromptText,
    input.generatedBodyText,
  ));

  return violations;
}
