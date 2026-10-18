// The chat's tools (PLAN §6 /api/tools): their arguments, the OpenAI-format specs sent to the user's Gemini key, and
// the route's request body. Exactly one tool per call.
import { z } from "zod";
import { stateSchema } from "./suggest";

const id = z.number().int().positive();

export const toolArgs = {
  get_player: z.object({
    name: z.string().trim().min(2).max(60).describe('The player\'s name as the manager wrote it, e.g. "Bruno" or "Haaland".'),
  }),
  evaluate_transfer: z.object({
    outId: id.describe("FPL id of the squad player to sell."),
    inId: id.describe("FPL id of the player to buy (from get_player)."),
  }),
  evaluate_chip: z.object({ chip: z.enum(["wildcard", "freehit", "bboost", "3xc"]) }),
};
export type ToolName = keyof typeof toolArgs;

const DESCRIPTIONS: Record<ToolName, string> = {
  get_player:
    "Look up one FPL player by name: id, club, position, status, chance of playing, news and return date, expected points, ownership, recent games and the next 5 fixtures. Several matches return choices for the manager to pick from.",
  evaluate_transfer:
    "Score one transfer (sell a squad player, buy another of the same position) the way the advisor does: expected points over the next 3 gameweeks, the hit, the bank after; or why it is not allowed.",
  evaluate_chip: "The advisor's view of playing one chip now versus later in this half of the season.",
};

/** The tools in OpenAI format, as Gemini's compatible endpoint takes them. */
export const toolSpecs = () =>
  (Object.keys(toolArgs) as ToolName[]).map((name) => {
    const parameters = z.toJSONSchema(toolArgs[name]) as Record<string, unknown>;
    delete parameters.$schema;
    return { type: "function" as const, function: { name, description: DESCRIPTIONS[name], parameters } };
  });

/** get_player needs no squad; the evaluations do. The browser sends the state without past[]. */
export const toolRequestSchema = z.discriminatedUnion("name", [
  z.object({ name: z.literal("get_player"), args: toolArgs.get_player, state: stateSchema.optional() }),
  z.object({ name: z.literal("evaluate_transfer"), args: toolArgs.evaluate_transfer, state: stateSchema }),
  z.object({ name: z.literal("evaluate_chip"), args: toolArgs.evaluate_chip, state: stateSchema }),
]);
export type ToolRequest = z.infer<typeof toolRequestSchema>;
