import { expect, it } from "vitest";
import { cn } from "./utils";

it("merges our custom size and tracking tokens as sizes, not colours", () => {
  expect([cn("text-sm", "text-meta"), cn("text-meta", "text-muted-foreground"), cn("tracking-wide", "tracking-label")]).toEqual([
    "text-meta",
    "text-meta text-muted-foreground",
    "tracking-label",
  ]);
});
