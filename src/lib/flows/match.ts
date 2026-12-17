// Pure matchers shared by the flow engine (server) and the builder's
// test-chat simulator (browser), so neither drags the other's imports.

import { matchesWholeWord } from "@/lib/automations/keyword-match";
import type { ConditionNodeConfig, KeywordTriggerConfig } from "./types";

/**
 * Case-insensitive contains / whole-word / exact / starts-with match
 * against a list of keywords (message and keywords are trimmed).
 * Used by the trigger evaluator. Stable enough that the v3 builder
 * UI can preview matches by passing canned strings.
 */
export function matchesKeywordTrigger(
  text: string,
  cfg: KeywordTriggerConfig,
): boolean {
  if (!text || !cfg.keywords?.length) return false;
  const matchType = cfg.match_type ?? "contains";
  const trimmed = text.trim();
  const haystack = cfg.case_sensitive ? trimmed : trimmed.toLowerCase();
  for (const raw of cfg.keywords) {
    const kw = raw?.trim();
    if (!kw) continue;
    if (matchType === "word") {
      if (matchesWholeWord(trimmed, kw, cfg.case_sensitive)) return true;
      continue;
    }
    const needle = cfg.case_sensitive ? kw : kw.toLowerCase();
    const hit =
      matchType === "exact"
        ? haystack === needle
        : matchType === "starts_with"
          ? haystack.startsWith(needle)
          : haystack.includes(needle);
    if (hit) return true;
  }
  return false;
}

/**
 * Evaluate a `condition` node's predicate against the current run
 * state. Exported pure for unit testing — the engine wraps it with a
 * DB lookup for `tag` / `contact_field` subjects.
 */
export function evaluateConditionPredicate(args: {
  operator: ConditionNodeConfig["operator"];
  /**
   * Resolved value of the subject. `undefined` means the subject is
   * absent (no var with that key / no such tag / contact field is
   * null). Pure function: caller does the DB lookup.
   */
  subjectValue: string | undefined;
  /** The configured comparison value, when applicable. */
  configValue: string | undefined;
}): boolean {
  switch (args.operator) {
    case "present":
      return args.subjectValue !== undefined && args.subjectValue !== "";
    case "absent":
      return args.subjectValue === undefined || args.subjectValue === "";
    case "equals":
      if (args.subjectValue === undefined) return false;
      return args.subjectValue === (args.configValue ?? "");
    case "contains":
      if (args.subjectValue === undefined) return false;
      return args.subjectValue.includes(args.configValue ?? "");
  }
}
