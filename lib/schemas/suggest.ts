import { z } from "zod";
import type { AdvisorState } from "../advisor/candidates";

// Only the state fields the advisor reads are checked (and kept); the rest of ManagerState is stripped.
const price = z.number().positive().max(30);

const playerSchema = z.object({
  id: z.number().int().positive(),
  name: z.string().max(100),
  club: z.string().max(10),
  teamId: z.number().int().nonnegative(),
  pos: z.enum(["GK", "DEF", "MID", "FWD"]),
  price,
  sell: price,
  purchase: price,
  slot: z.number().int().min(1).max(15),
  // Negative after a red card or own goal: FPL's ep_next follows form.
  epNext: z.number().min(-20).max(50),
  // null when unknown; a state posted before minutes existed has none.
  minutes: z.number().int().min(0).max(3420).nullable().default(null),
  chance: z.number().int().min(0).max(100).nullable(),
  status: z.enum(["fit", "75", "50", "out"]),
  statusLabel: z.string().max(100).optional(),
});

export const stateSchema = z.object({
  gw: z.number().int().min(1).max(38),
  // Can dip below 0 for moves stored without their prices (before 17 Oct 2026): those are priced at today's now_cost.
  bank: z.number().min(-100).max(100),
  freeTransfers: z.number().int().min(0).max(5),
  chipsLeft: z
    .array(z.enum(["wildcard", "freehit", "bboost", "3xc"]))
    .max(4)
    .refine((c) => new Set(c).size === c.length, "duplicate chip"),
  pendingChip: z.enum(["wildcard", "freehit", "bboost", "3xc"]).optional(),
  squad: z
    .array(playerSchema)
    .length(15)
    .refine((s) => new Set(s.map((p) => p.id)).size === 15, "duplicate player"),
}) satisfies z.ZodType<AdvisorState>;

/** Feedback entries per call; the dashboard sends the newest (lib/dashboard/suggestions feedbackToPost). */
export const MAX_FEEDBACK = 1000;

const feedbackSchema = z.object({
  suggestionId: z.string().max(100),
  candidateId: z.string().max(100),
  decision: z.enum(["accepted", "rejected"]).optional(),
  rating: z.number().int().min(1).max(5).optional(),
  at: z.string().max(40),
});

const id = z.number().int().positive();
const chip = z.enum(["wildcard", "freehit", "bboost", "3xc"]);
/** The past[] fields the memory reads (lib/advisor/profile PastIn). overallRank only gives the rank trend: never
 *  returned, logged or sent to an AI. */
const pastSchema = z.object({
  gw: z.number().int().min(1).max(38),
  points: z.number().int().min(-200).max(400),
  overallRank: z.number().int().positive().nullable(),
  bank: z.number().min(0).max(100),
  // Wildcard and Free Hit weeks have no limit and FPL logs every confirm: 200 is about 13 full rebuilds.
  transfers: z.array(z.object({ outId: id, inId: id })).max(200),
  hit: z.number().int().min(0).max(400),
  chip: chip.nullable(),
});

export const suggestRequestSchema = z.object({
  // A state without past[] (the replay's --no-cases-profile run, older clients) gets no memory.
  // A past[] outside these bounds costs the memory (cases and profile), never the cards.
  state: stateSchema.extend({ past: z.array(pastSchema).max(38).optional().catch(undefined) }),
  feedback: z.array(feedbackSchema).max(MAX_FEEDBACK),
  goal: z.enum(["rank", "rival"]).optional(),
  trigger: z.enum(["initial", "reconsideration", "pending"]),
});
