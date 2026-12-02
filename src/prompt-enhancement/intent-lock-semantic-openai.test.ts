import { describe, expect, it, vi } from 'vitest';
import type { PromptEnhancementComposerClientV1 } from './llm-composer.js';
import { redactSecrets } from '../store/redact.js';
import { createOpenAIIntentRequirementSemanticEvaluatorV1, evaluateIntentRequirementsWithOpenAIV1 } from './intent-lock-semantic-openai.js';

describe('OpenAI-compatible IntentLock semantic evaluator', () => {
  it('uses strict JSON and converts a unique exact quote into character offsets', async () => {
    const generated = 'Provide a machine-readable JSON response.';
    const create = vi.fn(async (_body: unknown, _options?: unknown) => ({
      choices: [{ message: { content: JSON.stringify({ assessments: [{
        requirementId: 'req_0001', verdict: 'equivalent', confidence: 0.97, evidence: generated,
      }] }) } }],
    }));
    const client = { chat: { completions: { create } } } as unknown as PromptEnhancementComposerClientV1;
    const result = await createOpenAIIntentRequirementSemanticEvaluatorV1(client)({
      requirements: [{ id: 'req_0001', kind: 'output_format', text: 'Return the result as JSON.', start: 0, end: 28, confidence: 'high' }],
      generatedText: generated,
    });
    expect(create).toHaveBeenCalledOnce();
    expect(create.mock.calls[0]?.[0]).toMatchObject({ model: 'gpt-4o-mini', response_format: { type: 'json_object' } });
    expect(result).toEqual([{ requirementId: 'req_0001', verdict: 'equivalent', confidence: 0.97, evidenceStart: 0, evidenceEnd: generated.length }]);
  });

  it('redacts secrets before provider transmission while preserving evidence offsets', async () => {
    const secret = 'sk-' + 'a'.repeat(32);
    const generated = `Never print this key ${secret} in debug output.`;
    const safeGenerated = redactSecrets(generated);
    let sentPayload = '';
    const client = { chat: { completions: { create: async (body: { messages: readonly { role: string; content: string }[] }) => {
      sentPayload = body.messages.find((message) => message.role === 'user')?.content ?? '';
      return { choices: [{ message: { content: JSON.stringify({ assessments: [{
        requirementId: 'req_0001', verdict: 'equivalent', confidence: 0.95, evidence: safeGenerated,
      }] }) } }] };
    } } } } as unknown as PromptEnhancementComposerClientV1;
    const result = await createOpenAIIntentRequirementSemanticEvaluatorV1(client)({
      requirements: [{ id: 'req_0001', kind: 'must_not', text: `Never print ${secret}.`, start: 0, end: secret.length + 13, confidence: 'high' }],
      generatedText: generated,
    });
    expect(sentPayload).not.toContain(secret);
    expect(sentPayload).toContain('[REDACTED]');
    expect(result).toEqual([expect.objectContaining({ evidenceStart: 0, evidenceEnd: safeGenerated.length })]);
  });

  it('rejects ambiguous repeated evidence rather than guessing', async () => {
    const generated = 'Keep the API stable. Keep the API stable.';
    const client = { chat: { completions: { create: async () => ({ choices: [{ message: { content: JSON.stringify({ assessments: [{
      requirementId: 'req_0001', verdict: 'equivalent', confidence: 0.99, evidence: 'Keep the API stable.',
    }] }) } }] }) } } } as unknown as PromptEnhancementComposerClientV1;
    const result = await createOpenAIIntentRequirementSemanticEvaluatorV1(client)({
      requirements: [{ id: 'req_0001', kind: 'must', text: 'Keep the API stable.', start: 0, end: 20, confidence: 'medium' }],
      generatedText: generated,
    });
    expect(result).toEqual([expect.objectContaining({ evidenceStart: -1, evidenceEnd: -1 })]);
  });

  it('reports provider unavailability when there is no configured credential', async () => {
    const prior = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    try {
      const result = await evaluateIntentRequirementsWithOpenAIV1(
        'Return the result as JSON.', 'Provide a machine-readable JSON response.',
      );
      expect(result.status).toBe('unavailable');
      expect(result.counts.needsReview).toBe(1);
      expect(result.counts.evaluated).toBe(0);
    } finally {
      if (prior === undefined) delete process.env.OPENAI_API_KEY;
      else process.env.OPENAI_API_KEY = prior;
    }
  });
});
