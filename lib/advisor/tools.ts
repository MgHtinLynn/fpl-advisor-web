// The chat's read-only tools (PLAN §6 /api/tools, ARCHITECTURE §3.6): one KG or advisor lookup per call, plain JSON
// whose facts carry ids the answer cites. Pure; app/api/tools/route.ts does the I/O.
import type { PlayerChoice } from "../contracts";
import { availability, defence, nextFixtures, setPieces, type Kg, type KgPlayer } from "../kg";
import type { ToolRequest } from "../schemas/tools";
import { chips, context, evaluateTransfer, POS } from "./candidates";
import { CHIP_NAMES } from "./chips";
import { adviceGw } from "./state";

export type ToolResult = { facts: { id: string; text: string }[]; choices?: PlayerChoice[]; [key: string]: unknown };

const STATUS: Record<string, string> = {
  a: "available",
  d: "doubtful",
  i: "injured",
  s: "suspended",
  u: "unavailable",
  n: "not in the squad",
};
const money = (tenths: number | null) => `£${((tenths ?? 0) / 10).toFixed(1)}m`;
const signed = (n: number) => `${n >= 0 ? "+" : ""}${n.toFixed(1)}`;

/** Lower case, accents off, and the letters NFD keeps whole (Ødegaard, Groß) spelled out. */
const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/ø/g, "o")
    .replace(/æ/g, "ae")
    .replace(/ß/g, "ss")
    .replace(/ł/g, "l")
    .replace(/đ/g, "d")
    .replace(/ı/g, "i");
const words = (s: string) => fold(s).split(/[^a-z0-9]+/).filter(Boolean);
const fullName = (p: KgPlayer) => (p.first_name && p.second_name ? `${p.first_name} ${p.second_name}` : p.web_name ?? `#${p.id}`);

/** Every query word must start a word of the player's names ("son" is not Johnson); an exact name wins outright.
 *  Several matches come back most-owned first. */
export function findPlayers(kg: Kg, query: string): KgPlayer[] {
  const q = words(query);
  if (!q.length) return [];
  const all = [...kg.players.values()];
  const exact = all.filter((p) => [p.web_name, fullName(p)].some((n) => n && words(n).join(" ") === q.join(" ")));
  if (exact.length === 1) return exact;
  return all
    .filter((p) => {
      // Each name's words, and each name run together ("oreilly" for O'Reilly, "macallister" for Mac Allister).
      const names = [p.web_name, p.first_name, p.second_name].filter((n): n is string => !!n);
      const own = [...words(names.join(" ")), ...names.map((n) => words(n).join(""))];
      return q.every((w) => own.some((o) => o.startsWith(w)));
    })
    .sort((a, b) => (b.selected_pct ?? 0) - (a.selected_pct ?? 0));
}

function playerFacts(kg: Kg, p: KgPlayer, gw: number): ToolResult {
  const name = p.web_name ?? `#${p.id}`;
  const club = kg.teams.get(p.team_id ?? 0)?.short_name ?? "?";
  const pos = POS[p.position ?? 0] ?? "?";
  const facts: ToolResult["facts"] = [];
  const fact = (id: string, text: string) => facts.push({ id, text });
  const chance = p.chance_next == null ? "" : `, ${p.chance_next}% chance of playing next round`;
  const season = p.total_points == null ? "" : `; ${p.total_points} points this season`;
  const form = p.form == null ? "" : `, form ${p.form.toFixed(1)}`;
  fact(
    `pl:${p.id}`,
    `${name} (${fullName(p)}, ${club}, ${pos}): ${STATUS[p.status ?? ""] ?? "status unknown"}${chance}${season}${form}; FPL expects ${(p.ep_next ?? 0).toFixed(1)} points next gameweek; price ${money(p.now_cost)}.`,
  );
  const nf = availability(kg, p.id)?.newsFact;
  if (nf) fact(nf.fact, `News: “${nf.source_text}”${nf.expected_return ? `, expected back ${nf.expected_return}` : ""}.`);
  const r = kg.recent.get(p.id);
  const d = defence(kg, p.id);
  if (r) {
    fact(
      r.fact,
      `Played ${r.apps} of the last ${r.n_gws} gameweeks (${r.starts} starts), ${r.points} points${d.length ? `; ${d.join(", ")}` : ""}.`,
    );
  }
  if (p.selected_pct != null) fact(`ow:${p.id}`, `Owned by ${p.selected_pct}% of FPL managers.`);
  const sp = setPieces(kg, p.id);
  if (sp.length) fact(`sp:${p.id}`, `First choice for ${sp.join(" and ")}.`);
  for (const s of nextFixtures(kg, p.team_id ?? 0, gw, 5)) {
    if (s.blank) fact(s.fact, `GW${s.gw}: no match.`);
    for (const f of s.fixtures) {
      fact(f.fact, `GW${s.gw}: ${f.home ? "home to" : "away at"} ${f.opponentShort}, difficulty ${f.difficulty ?? "?"}.`);
    }
  }
  return { player: { id: p.id, name, club, pos }, facts };
}

export function runTool(kg: Kg, req: ToolRequest): ToolResult {
  if (req.name === "get_player") {
    const found = findPlayers(kg, req.args.name);
    if (!found.length) return { found: 0, note: `No FPL player matches "${req.args.name}".`, facts: [] };
    if (found.length > 1) {
      return {
        found: found.length,
        choices: found.slice(0, 6).map((p) => ({
          id: p.id,
          name: fullName(p),
          club: kg.teams.get(p.team_id ?? 0)?.short_name ?? "?",
          pos: POS[p.position ?? 0] ?? "?",
        })),
        facts: [],
      };
    }
    return playerFacts(kg, found[0], req.state?.gw ?? adviceGw(kg));
  }

  const ctx = context(kg, req.state);
  if (req.name === "evaluate_transfer") {
    const { outId, inId } = req.args;
    const id = `tr:${outId}>${inId}`;
    const r = evaluateTransfer(ctx, outId, inId);
    if ("reason" in r) return { allowed: false, reason: r.reason, facts: [{ id, text: r.reason }] };
    const name = r.buy.web_name ?? `#${r.buy.id}`;
    const bench = r.replaces
      ? `; ${r.out.name} is on the bench, so ${name} would start instead of ${r.replaces.name} (${r.replaces.est.toFixed(1)})`
      : "";
    const text = `${r.out.name} → ${name}: ${name} ${r.estIn.toFixed(1)} vs ${r.out.name} ${r.estOut.toFixed(1)} estimated points over the next 3 gameweeks${bench}${r.hit ? ", minus a 4-point hit" : ""}, so ${signed(r.gain)}; £${r.bankAfter.toFixed(1)}m left in the bank.`;
    return { allowed: true, gain: Number(r.gain.toFixed(1)), hit: r.hit, bankAfter: r.bankAfter, facts: [{ id, text }] };
  }

  const { chip } = req.args;
  const id = `ch:${chip}`;
  const c = chips(ctx).candidates.find((x) => x.chip === chip);
  if (!c) {
    const text = `${CHIP_NAMES[chip]} can't be played now: it is used for this half of the season, or another chip is pending.`;
    return { available: false, facts: [{ id, text }] };
  }
  const unit = chip === "bboost" || chip === "3xc" ? "estimated points" : "players helped";
  const later = c.later ? `${c.later.value.toFixed(1)} ${unit} in GW${c.later.gw}` : "no later gameweek left in this half";
  const text = `${CHIP_NAMES[chip]} now: ${c.now.value.toFixed(1)} ${unit}; best later: ${later}. The advisor would ${c.play ? "play it now" : "hold it"}${c.lastChance ? " (last chance this half)" : ""}.`;
  return { available: true, play: c.play, facts: [{ id, text }] };
}
