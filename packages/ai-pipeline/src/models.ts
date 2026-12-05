/**
 * PW-204: which model each pipeline task uses. The choice lives in
 * SystemConfig (key `ai.models`), so changing a model is a config change, not
 * a deploy. Entries there override the defaults below task by task; an entry
 * that does not validate is ignored (with a warning) and the default is used.
 *
 *   { "generate": { "model": "openai/gpt-5.6-terra", "fallbacks": ["anthropic/claude-sonnet-5.5"] } }
 *
 * Model IDs are AI Gateway `provider/model` strings (GET https://ai-gateway.vercel.sh/v1/models).
 */
import { z } from 'zod';
import { prisma } from '@campaignsites/database';

export const MODEL_TASKS = ['ingest', 'art_direction', 'generate', 'audit', 'verify'] as const;
export type ModelTask = (typeof MODEL_TASKS)[number];

export const MODELS_CONFIG_KEY = 'ai.models';

const modelId = z.string().regex(/^[a-z0-9-]+\/[A-Za-z0-9._:-]+$/, 'a provider/model id');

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
 * Defaults (checked against the live model list on 2026-12-05). The audit runs on a
 * different model family from the one that wrote the copy it audits.
 */
export const DEFAULT_MODELS: Record<ModelTask, TaskModel> = {
  ingest: { model: 'anthropic/claude-haiku-5.5', fallbacks: ['google/gemini-3.5-flash-lite'], maxOutputTokens: 4000 },
  art_direction: { model: 'anthropic/claude-sonnet-5.5', fallbacks: ['openai/gpt-5.6-terra'], maxOutputTokens: 4000 },
  generate: { model: 'anthropic/claude-sonnet-5.5', fallbacks: ['openai/gpt-5.6-terra'], maxOutputTokens: 16000 },
  audit: { model: 'openai/gpt-5.6-terra', fallbacks: ['google/gemini-3.5-flash'], maxOutputTokens: 8000 },
  verify: { model: 'anthropic/claude-haiku-5.5', fallbacks: ['openai/gpt-5.4-mini'], maxOutputTokens: 4000 },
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
