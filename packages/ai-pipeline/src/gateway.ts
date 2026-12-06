/**
 * PW-204: the one way the pipeline calls a model.
 *
 * - The model comes from SystemConfig `ai.models` (models.ts) and is called
 *   through AI Gateway with a plain `provider/model` string; the gateway
 *   handles provider failover and the configured fallback models.
 * - The prompt is built from trusted task text plus quoted data blocks
 *   (untrusted.ts): there is no raw prompt parameter.
 * - Every call writes exactly one LLMLog row, success or failure, with the
 *   stage, org, tokens, cost and latency, and adds its cost to the stage's
 *   BuildJob.costUsd (which admission's monthly budget reads, PW-203).
 *   The SDK's own retries are off: a retry is a new call (the workflow step
 *   retries), so it gets its own row.
 * - If the log row cannot be written the call fails: spend that is not
 *   recorded would slip past the budget.
 */
import { generateText, Output, type LanguageModel } from 'ai';
import type { z } from 'zod';
import { Prisma, prisma } from '@campaignsites/database';
import { getTaskModel, type ModelTask, type TaskModel } from './models';
import { buildPrompt, withDataRules } from './untrusted';

export interface CallContext {
  /** The run's stage row this call belongs to. */
  buildJobId: string;
  organizationId: string;
  task: ModelTask;
}

export interface CallRequest<T> {
  /** Trusted: what the model is and must do. DATA_RULES are appended. */
  instructions: string;
  /** Trusted: the request itself. */
  task: string;
  /** Untrusted text by label (brief, intake answers, current copy...). Quoted, never inlined. */
  data?: Record<string, string>;
  /** When given, the answer is structured output validated by this schema. */
  schema?: z.ZodType<T>;
}

export interface CallResult<T> {
  text: string;
  output: T | undefined;
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
  costUsd: number | null;
  latencyMs: number;
  logId: string;
}

export interface CallOptions {
  /** Tests only: a model instance instead of the configured gateway model. */
  model?: LanguageModel;
  now?: () => number;
}

type ModelStub = (task: ModelTask) => LanguageModel | null | undefined;
let modelStub: ModelStub | null = null;

/**
 * PW-213, tests only: answer calls with a scripted model per task instead of the gateway,
 * for code that reaches callModel without a way to pass `opts.model` (the workflow tests).
 * Everything else (the log row, the cost, the prompt) is unchanged. Pass null to remove it.
 * Refused in production.
 */
export function stubGatewayModels(stub: ModelStub | null): void {
  if (stub && process.env.NODE_ENV === 'production') throw new Error('stubGatewayModels is for tests only');
  modelStub = stub;
}

function numeric(v: unknown): number | null {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null;
}

/** The gateway's own cost figure when it sends one, else an estimate from the configured price. */
export function callCost(
  gatewayMeta: Record<string, unknown> | undefined,
  usage: { inputTokens: number | null; outputTokens: number | null },
  config: TaskModel,
): number | null {
  const reported = numeric(gatewayMeta?.cost) ?? numeric(gatewayMeta?.marketCost);
  if (reported !== null) return reported;
  if (!config.price || usage.inputTokens === null || usage.outputTokens === null) return null;
  return (usage.inputTokens * config.price.inputPerMTok + usage.outputTokens * config.price.outputPerMTok) / 1_000_000;
}

function providerOf(model: string): string {
  return model.includes('/') ? model.split('/')[0] : 'unknown';
}

async function writeLog(entry: {
  ctx: CallContext;
  model: string;
  prompt: string;
  response: string;
  inputTokens: number | null;
  outputTokens: number | null;
  costUsd: number | null;
  latencyMs: number;
  generationId: string | null;
  error: string | null;
}): Promise<string> {
  const { ctx } = entry;
  const tokens = entry.inputTokens !== null && entry.outputTokens !== null ? entry.inputTokens + entry.outputTokens : null;
  const create = prisma.lLMLog.create({
    data: {
      buildJobId: ctx.buildJobId,
      organizationId: ctx.organizationId,
      stage: ctx.task,
      provider: providerOf(entry.model),
      model: entry.model,
      prompt: entry.prompt,
      response: entry.response,
      inputTokens: entry.inputTokens,
      outputTokens: entry.outputTokens,
      tokenCount: tokens,
      costUsd: entry.costUsd === null ? null : new Prisma.Decimal(entry.costUsd.toFixed(6)),
      latency: entry.latencyMs,
      generationId: entry.generationId,
      error: entry.error,
    },
    select: { id: true },
  });
  if (!entry.costUsd) return (await create).id;
  const [row] = await prisma.$transaction([
    create,
    // `costUsd + x` is NULL while costUsd is NULL, hence COALESCE (Prisma's increment would not do it).
    prisma.$executeRaw`UPDATE build_jobs SET "costUsd" = COALESCE("costUsd", 0) + ${new Prisma.Decimal(entry.costUsd.toFixed(4))} WHERE id = ${ctx.buildJobId}`,
  ]);
  return row.id;
}

export async function callModel<T = never>(
  ctx: CallContext,
  req: CallRequest<T>,
  opts: CallOptions = {},
): Promise<CallResult<T>> {
  const now = opts.now ?? Date.now;
  const config = await getTaskModel(ctx.task);
  const model = opts.model ?? modelStub?.(ctx.task) ?? config.model;
  const modelId = typeof model === 'string' ? model : model.modelId;
  const instructions = withDataRules(req.instructions);
  const prompt = buildPrompt(req.task, req.data);
  const started = now();

  let result: Awaited<ReturnType<typeof generateText>>;
  try {
    result = await generateText({
      model,
      instructions,
      prompt,
      maxRetries: 0,
      ...(config.maxOutputTokens ? { maxOutputTokens: config.maxOutputTokens } : {}),
      ...(config.temperature !== undefined ? { temperature: config.temperature } : {}),
      ...(req.schema ? { output: Output.object({ schema: req.schema }) } : {}),
      providerOptions: {
        gateway: {
          ...(config.fallbacks.length ? { models: config.fallbacks } : {}),
          tags: [`task:${ctx.task}`],
          user: ctx.organizationId,
        },
      },
    } as Parameters<typeof generateText>[0]);
  } catch (error) {
    // An answer that failed its schema (NoObjectGeneratedError) was still generated and paid for:
    // keep its usage and text when the error carries them.
    const failed = (error ?? {}) as { message?: unknown; usage?: { inputTokens?: unknown; outputTokens?: unknown }; text?: unknown };
    const usage = { inputTokens: numeric(failed.usage?.inputTokens), outputTokens: numeric(failed.usage?.outputTokens) };
    await writeLog({
      ctx,
      model: modelId,
      prompt,
      response: typeof failed.text === 'string' ? failed.text : '',
      ...usage,
      costUsd: callCost(undefined, usage, config),
      latencyMs: now() - started,
      generationId: null,
      error: String(error instanceof Error ? error.message : error).slice(0, 2000),
    });
    throw error;
  }

  const latencyMs = now() - started;
  const usage = {
    inputTokens: numeric(result.totalUsage?.inputTokens),
    outputTokens: numeric(result.totalUsage?.outputTokens),
  };
  const gatewayMeta = result.providerMetadata?.gateway as Record<string, unknown> | undefined;
  const costUsd = callCost(gatewayMeta, usage, config);
  const generationId = typeof gatewayMeta?.generationId === 'string' ? gatewayMeta.generationId : null;
  const answeredBy = typeof result.response?.modelId === 'string' && result.response.modelId ? result.response.modelId : modelId;

  const logId = await writeLog({
    ctx,
    model: answeredBy,
    prompt,
    response: result.text,
    ...usage,
    costUsd,
    latencyMs,
    generationId,
    error: null,
  });

  return {
    text: result.text,
    output: req.schema ? (result.output as T) : undefined,
    model: answeredBy,
    ...usage,
    costUsd,
    latencyMs,
    logId,
  };
}
