/**
 * PW-204: which model each pipeline task uses. The choice lives in
 * SystemConfig (key `ai.models`), so changing a model is a config change, not
 * a deploy. Entries there override the defaults below task by task; an entry
 * that does not validate is ignored (with a warning) and the default is used.
 *
 *   { "generate": { "model": "openai/gpt-6.2-astra", "fallbacks": ["anthropic/claude-opus-5.5"] } }
 *
 * Model IDs are AI Gateway `provider/model` strings (GET https://ai-gateway.vercel.sh/v1/models).
 *
 * Floor (decided 2026-12-05): nothing below Claude Sonnet class, at any
 * provider and in any fallback. Building the site (art direction and copy)
 * and auditing it run on frontier models. A config entry that names a model
 * below the floor is refused like any invalid entry, so the default is used.
 */
import { z } from 'zod';
import { prisma } from '@campaignsites/database';

/** `edit`: the editor's per-section AI actions (PW-215). */
/** `design_critic`: reviews the art director's plan (PW-236), on another model family. */
export const MODEL_TASKS = ['ingest', 'art_direction', 'design_critic', 'generate', 'audit', 'verify', 'edit'] as const;
export type ModelTask = (typeof MODEL_TASKS)[number];

export const MODELS_CONFIG_KEY = 'ai.models';

/**
 * Small, fast tiers below the floor, by provider family as named in the
 * gateway's list: Claude Haiku; OpenAI mini, nano, Luna, Terra, open-weight
 * and GPT-4-era models; Gemini Flash, Flash-Lite, Hydrogen, Nano and Gemma.
 */
export const BELOW_FLOOR: readonly RegExp[] = [
  /^anthropic\/claude-haiku/,
  /^openai\/.*-(mini|nano)(-|$)/,
  /^openai\/.*-(luna|terra)(-|$)/,
  /^openai\/(gpt-oss|gpt-4)/,
  /^google\/.*(flash|hydrogen|nano)/,
  /^google\/gemma/,
];

export function isBelowFloor(id: string): boolean {
  return BELOW_FLOOR.some((re) => re.test(id));
}

const modelId = z
  .string()
  .regex(/^[a-z0-9-]+\/[A-Za-z0-9._:-]+$/, 'a provider/model id')
  .refine((id) => !isBelowFloor(id), 'below the Sonnet-class floor');

export const taskModelSchema = z.object({
  model: modelId,
  /** Tried in order by the gateway when the primary model fails. */
  fallbacks: z.array(modelId).max(4).default([]),
  maxOutputTokens: z.number().int().positive().max(64_000).optional(),
  temperature: z.number().min(0).max(2).optional(),
  /**
   * USD per million tokens, used only when the gateway reports no cost for a
   * call. The gateway's own figure is preferred.
   */
  price: z.object({ inputPerMTok: z.number().nonnegative(), outputPerMTok: z.number().nonnegative() }).optional(),
});
export type TaskModel = z.infer<typeof taskModelSchema>;

/**
 * Defaults (checked against the live model list on 2026-12-05).
 *   frontier: Claude Opus 5.5, GPT-6.2 Astra, Gemini 4 Carbon
 *   floor:    Claude Sonnet 5.5, GPT-6.2 Sol, Gemini 4 Neon
 * Building the site and auditing it use frontier models; reading the brief
 * and checking the preview use the floor. The audit runs on a different
 * model family from the one that wrote the copy it audits.
 */
export const DEFAULT_MODELS: Record<ModelTask, TaskModel> = {
  ingest: { model: 'anthropic/claude-sonnet-5.5', fallbacks: ['openai/gpt-6.2-sol', 'google/gemini-4-neon'], maxOutputTokens: 4000 },
  art_direction: { model: 'anthropic/claude-opus-5.5', fallbacks: ['openai/gpt-6.2-astra', 'google/gemini-4-carbon'], maxOutputTokens: 4000 },
  design_critic: { model: 'openai/gpt-6.2-astra', fallbacks: ['google/gemini-4-carbon', 'anthropic/claude-opus-5.5'], maxOutputTokens: 3000 },
  generate: { model: 'anthropic/claude-opus-5.5', fallbacks: ['openai/gpt-6.2-astra', 'google/gemini-4-carbon'], maxOutputTokens: 16000 },
  audit: { model: 'openai/gpt-6.2-astra', fallbacks: ['google/gemini-4-carbon'], maxOutputTokens: 8000 },
  verify: { model: 'anthropic/claude-sonnet-5.5', fallbacks: ['openai/gpt-6.2-sol', 'google/gemini-4-neon'], maxOutputTokens: 4000 },
  edit: { model: 'anthropic/claude-opus-5.5', fallbacks: ['openai/gpt-6.2-astra', 'google/gemini-4-carbon'], maxOutputTokens: 4000 },
};

const CACHE_MS = 30_000;
let cache: { at: number; value: Record<ModelTask, TaskModel> } | null = null;

/** Drops the cached config; the next call reads SystemConfig again. */
export function clearModelConfigCache(): void {
  cache = null;
}

export function resolveModelConfig(stored: unknown): {
  models: Record<ModelTask, TaskModel>;
  ignored: string[];
} {
  const models = { ...DEFAULT_MODELS };
  const ignored: string[] = [];
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
    for (const [task, entry] of Object.entries(stored as Record<string, unknown>)) {
      if (!(MODEL_TASKS as readonly string[]).includes(task)) {
        ignored.push(task);
        continue;
      }
      const parsed = taskModelSchema.safeParse(entry);
      if (parsed.success) models[task as ModelTask] = parsed.data;
      else ignored.push(task);
    }
  }
  return { models, ignored };
}

/** Reads `ai.models` at most every 30 seconds per process. */
export async function getTaskModel(task: ModelTask, now = Date.now()): Promise<TaskModel> {
  if (!cache || now - cache.at > CACHE_MS) {
    const row = await prisma.systemConfig.findUnique({ where: { key: MODELS_CONFIG_KEY } });
    const { models, ignored } = resolveModelConfig(row?.value);
    if (ignored.length) {
      console.warn('[ai-pipeline] Ignored invalid ai.models entries; using defaults for them', { ignored });
    }
    cache = { at: now, value: models };
  }
  return cache.value[task];
}
