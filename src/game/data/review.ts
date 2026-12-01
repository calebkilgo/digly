// Proposed answer-list changes from the audit, reviewed in the admin Review tab.
// The sets come from data/review/*.json (scripts/build_review.py). Server only:
// they name answers.
import { REVIEW_SETS } from "./review.generated";

export type ReviewKind = "add" | "remove" | "rename" | "merge" | "alias" | "tier" | "deep" | "rule";

// One step, in the shape the admin Answers editor takes.
export interface ReviewEdit {
  action: "add" | "remove";
  name: string;
  aliases?: string[];
  rating?: number;
  replaces?: string; // answer key of the line this one replaces (a rename)
  deep?: boolean;
}

export interface ReviewChange {
  id: string;
  kind: ReviewKind;
  title: string;
  why: string;
  check: string; // which audit check found it
  sources: { label: string; url: string }[];
  safe?: boolean; // mechanical: a typo, a duplicate, a formatting fix
  edits: ReviewEdit[];
  rule?: { before: string[]; after: string[] }; // rule changes ship with the next update
  reject?: string[]; // close misses that will never count (ship with the rule change)
  // a whole new core: these answers, easiest first, set the tiers; the rest
  // become the deep tail. Ships with the next update (too big for live edits).
  retier?: { core: string[]; platinum: string };
}

export interface ReviewSet {
  slug: string;
  title: string;
  audited: string; // date of the audit
  summary: string;
  findings: { check: string; result: "pass" | "fixed" | "flag"; note: string }[];
  tests: { accept: string[]; reject: string[] }; // the 20-player answers and the near misses
  changes: ReviewChange[];
}

export const REVIEW: Record<string, ReviewSet> = REVIEW_SETS;
