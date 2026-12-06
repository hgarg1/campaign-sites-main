import { z } from 'zod';
import { sectionStyle } from './common';

/**
 * Every section is { type, variant, style?, content }. Variants are layouts
 * our designers drew; content is what the AI or staff fill in. Variant-specific
 * length limits and media requirements live in `limits.ts`.
 */
export function section<T extends string, V extends readonly [string, ...string[]], C extends z.ZodTypeAny>(type: T, variants: V, content: C) {
  return z
    .object({
      id: z.string().max(40).optional(),
      type: z.literal(type),
      variant: z.enum(variants),
      style: sectionStyle.optional(),
      content,
    })
    .strict();
}
