/**
 * The interface the legacy LLMRing and Auditor classes take. The hand-wired
 * OpenAI, Anthropic and Google clients that implemented it (with retired model
 * IDs) were removed in PW-204: pipeline model calls go through `callModel`
 * (gateway.ts). LLMRing and Auditor are unused and are deleted in M4.
 */
export interface LLMProvider {
  name: string;
  generate(prompt: string, context?: unknown): Promise<string>;
}
