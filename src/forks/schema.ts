import { z } from "zod";

export const ForkOptionSchema = z.object({
  label: z.string().trim().min(1).max(80),
  reason: z.string().trim().min(1).max(160).optional(),
});

export const ForkQuestionSchema = z
  .object({
    id: z
      .string()
      .trim()
      .min(1)
      .max(60)
      .regex(/^[a-z0-9_]+$/, "Fork id must be snake_case"),
    question: z
      .string()
      .trim()
      .min(5)
      .max(120)
      .refine((value) => value.endsWith("?"), {
        message: "Fork question must end with '?'",
      }),
    options: z.array(ForkOptionSchema).min(2).max(4),
    recommended: z.number().int().min(0),
  })
  .superRefine((fork, ctx) => {
    if (fork.recommended >= fork.options.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["recommended"],
        message: `recommended index ${fork.recommended} is out of bounds for ${fork.options.length} options`,
      });
    }
  });

export const ForkResultSchema = z.object({
  forks: z.array(ForkQuestionSchema).min(2).max(5),
  likelyFiles: z.array(z.string().trim().min(1).max(120)).max(8).optional(),
  nonGoals: z.array(z.string().trim().min(1).max(120)).min(1).max(3),
});

export type ValidatedForkResult = z.infer<typeof ForkResultSchema>;

export function validateForkResult(input: unknown): ValidatedForkResult {
  return ForkResultSchema.parse(input);
}
