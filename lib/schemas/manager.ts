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
  inCost: z.number().int().min(0).max(300).optional(),
  outSell: z.number().int().min(0).max(300).optional(),
}) satisfies z.ZodType<PendingMove>;

/** Transfer and chip moves per request; the dashboard refuses to add more (captain moves are never sent). */
export const MAX_PENDING = 40;

export const managerStateRequestSchema = z.object({
  teamId: z.string().regex(/^\d{1,10}$/),
  pending: z.array(pendingMoveSchema).max(MAX_PENDING),
}) satisfies z.ZodType<ManagerStateRequest>;
