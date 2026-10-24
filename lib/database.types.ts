// Hand-written to match fpl-advisor/supabase/migrations 0001–0007 (supabase-js shape).
// ponytail: hand-written, swap for `supabase gen types typescript` output once the CLI is linked.
// Rows must stay `type` aliases: supabase-js needs them to extend Record<string, unknown>.

type Table<Row, Relationships extends Relationship[] = []> = {
  Row: Row;
  Insert: Partial<Row>;
  Update: Partial<Row>;
  Relationships: Relationships;
};

type Relationship = {
  foreignKeyName: string;
  columns: string[];
  isOneToOne?: boolean;
  referencedRelation: string;
  referencedColumns: string[];
};

export type Database = {
  __InternalSupabase: { PostgrestVersion: "12" };
  public: {
    Tables: {
      teams: Table<{
        id: number;
        name: string | null;
        short_name: string | null;
        strength_attack_home: number | null;
        strength_attack_away: number | null;
        strength_defence_home: number | null;
        strength_defence_away: number | null;
      }>;
      players: Table<
        {
          id: number;
          web_name: string | null;
          team_id: number | null;
          /** 1 GK, 2 DEF, 3 MID, 4 FWD */
          position: number | null;
          first_name: string | null;
          second_name: string | null;
          /** tenths of £m */
          now_cost: number | null;
          /** a, d, i, s, u, n */
          status: string | null;
          news: string | null;
          news_added: string | null;
          chance_next: number | null;
          ep_next: number | null;
          selected_pct: number | null;
          transfers_in_event: number | null;
          transfers_out_event: number | null;
          cost_change_start: number | null;
          /** season minutes played */
          minutes: number | null;
          /** FPL form: average points per match over the last 30 days */
          form: number | null;
          /** season points */
          total_points: number | null;
          /** set-piece order, 1 = first choice, null = not on the list */
          penalties_order: number | null;
          corners_order: number | null;
          direct_freekicks_order: number | null;
        },
        [
          {
            foreignKeyName: "players_team_id_fkey";
            columns: ["team_id"];
            isOneToOne: false;
            referencedRelation: "teams";
            referencedColumns: ["id"];
          },
        ]
      >;
      gameweeks: Table<{
        id: number;
        deadline: string | null;
        is_current: boolean | null;
        is_next: boolean | null;
        finished: boolean | null;
        data_checked: boolean | null;
      }>;
      player_snapshots: Table<
        {
          player_id: number;
          /** UTC date, one per day */
          collected_on: string;
          price: number | null;
          status: string | null;
          news: string | null;
          chance_next: number | null;
          ep_next: number | null;
          selected_pct: number | null;
          transfers_in_event: number | null;
          transfers_out_event: number | null;
          cost_change_event: number | null;
        },
        [
          {
            foreignKeyName: "player_snapshots_player_id_fkey";
            columns: ["player_id"];
            isOneToOne: false;
            referencedRelation: "players";
            referencedColumns: ["id"];
          },
        ]
      >;
      fixtures: Table<{
        id: number;
        /** null = unscheduled */
        gw: number | null;
        home_id: number | null;
        away_id: number | null;
        home_difficulty: number | null;
        away_difficulty: number | null;
        kickoff: string | null;
        home_score: number | null;
        away_score: number | null;
        finished: boolean | null;
      }>;
      player_gw_stats: Table<{
        player_id: number;
        gw: number;
        minutes: number | null;
        points: number | null;
        goals: number | null;
        assists: number | null;
        clean_sheet: number | null;
        bonus: number | null;
        xg: number | null;
        xa: number | null;
        starts: number | null;
        defensive_contribution: number | null;
        /** expected goals conceded */
        xgc: number | null;
      }>;
      news_facts: Table<{
        id: number;
        player_id: number | null;
        collected_at: string | null;
        source_text: string | null;
        kind: string | null;
        /** date, YYYY-MM-DD */
        expected_return: string | null;
        /** "rule" | "unparsed" (plain text column) */
        method: string | null;
        confidence: number | null;
      }>;
      changes: Table<{
        id: number;
        player_id: number | null;
        collected_at: string | null;
        field: string | null;
        old_value: string | null;
        new_value: string | null;
      }>;
      collector_runs: Table<{
        ran_at: string;
        ok: boolean | null;
        note: string | null;
      }>;
    };
    Views: {
      /** Last 8 finished gameweeks per player (0004, 0007): apps = minutes > 0, full_apps = minutes ≥ 60; the rest are sums. */
      player_recent_apps: {
        Row: {
          player_id: number;
          n_gws: number;
          apps: number;
          full_apps: number;
          minutes: number;
          points: number;
          starts: number;
          def_contrib: number;
          xgc: number;
        };
        Relationships: [];
      };
    };
    Functions: { [_ in never]: never };
    Enums: { [_ in never]: never };
    CompositeTypes: { [_ in never]: never };
  };
};

export type Row<T extends keyof Database["public"]["Tables"]> = Database["public"]["Tables"][T]["Row"];
