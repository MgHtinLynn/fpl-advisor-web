import { z } from "zod";
import type { ManagerStateRequest, PendingMove } from "../contracts";

const id = z.number().int().positive();

export const pendingMoveSchema = z.object({
  label: z.string().max(200),
  out: z.string().max(100).optional(),
  in: z.string().max(100).optional(),
  outId: id.optional(),
  inId: id.optional(),
  gw: z.number().int().min(1).max(38).optional(),
  chip: z.enum(["wildcard", "freehit", "bboost", "3xc"]).optional(),
}) satisfies z.ZodType<PendingMove>;

export const managerStateRequestSchema = z.object({
  teamId: z.string().regex(/^\d{1,10}$/),
  pending: z.array(pendingMoveSchema).max(20),
}) satisfies z.ZodType<ManagerStateRequest>;
