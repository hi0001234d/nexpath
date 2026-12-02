# IntentLock semantic validation

The deterministic preservation checks remain the only send/block authority. The optional semantic evaluator compares unresolved requirement candidates using Nexpath's existing OpenAI-compatible credential and `gpt-4o-mini`; its result is diagnostic only.

Enable it by setting `NEXPATH_INTENT_LOCK_SEMANTIC_EVAL=1`. It runs only on an initial, shown, safe LLM-worded body. It makes at most one additional request with a 12-second timeout and 1,000 output-token cap. Inputs are bounded to 24 requirements and 30,000 generated-text characters. Existing secret patterns are redacted before transmission using length-preserving redaction. The result stores counts and status only, not prompt text, evidence quotes, or credentials.

Run the live gold-set benchmark with `npm run pe:intent-lock-semantic-benchmark`. It reports accuracy, false-preserved and false-rejected counts across paraphrase, permission/negation reversal, scope expansion, missing verification, secret handling, ambiguity, and output-format cases. It exits non-zero for any false-preserved result or accuracy below 75%.

CI remains credential-free and deterministic; it tests the adapter with injected provider responses. Only the live command measures the actual selected model/provider. Its finite score is a measurement, not proof of universal semantic accuracy.
