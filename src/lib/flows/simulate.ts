// Browser-side dry run of a flow for the builder's "Test" phone. Walks the
// same node graph the engine does, but sends nothing and writes nothing:
// CRM actions (tag, contact, deal, webhook, HTTP) only show a note.

import { evaluateConditionPredicate } from "./match";
import type { ConditionNodeConfig } from "./types";

export interface SimNode {
  node_key: string;
  node_type: string;
  config: Record<string, unknown>;
}

export type SimEvent =
  | { who: "bot"; kind: "text"; text: string }
  | { who: "bot"; kind: "buttons"; text: string; options: string[] }
  | { who: "bot"; kind: "list"; text: string; button_label: string; options: string[] }
  | { who: "bot"; kind: "media"; media_type: string; caption: string; filename: string }
  | { who: "user"; text: string }
  | {
      who: "note";
      note:
        | "tag"
        | "update_contact"
        | "create_deal"
        | "send_webhook"
        | "http_fetch"
        | "handoff"
        | "end"
        | "no_next"
        | "missing_step"
        | "tap_option"
        | "loop"
        | "condition";
      detail?: string;
    };

export interface SimState {
  /** Step waiting for the customer's reply (buttons, list or collect_input). */
  waitingKey: string | null;
  vars: Record<string, string>;
  done: boolean;
}

const MAX_STEPS = 50;

const str = (v: unknown) => (typeof v === "string" ? v : "");

function interpolate(text: string, vars: Record<string, string>): string {
  return text.replace(/\{\{vars\.([a-zA-Z0-9_]+)\}\}/g, (_, k) => vars[k] ?? "");
}

function buttonTargets(node: SimNode): { title: string; next: string }[] {
  if (node.node_type === "send_buttons") {
    const buttons = (node.config.buttons as { title?: string; next_node_key?: string }[]) ?? [];
    return buttons.map((b) => ({ title: str(b.title), next: str(b.next_node_key) }));
  }
  const sections =
    (node.config.sections as { rows?: { title?: string; next_node_key?: string }[] }[]) ?? [];
  return sections.flatMap((s) => (s.rows ?? []).map((r) => ({ title: str(r.title), next: str(r.next_node_key) })));
}

/** Run from `key` until the flow waits for a reply or stops. */
function runFrom(
  nodes: SimNode[],
  key: string,
  vars: Record<string, string>,
  events: SimEvent[],
): SimState {
  const byKey = new Map(nodes.map((n) => [n.node_key, n]));
  let current = key;
  for (let step = 0; step < MAX_STEPS; step++) {
    if (!current) {
      events.push({ who: "note", note: "no_next" });
      return { waitingKey: null, vars, done: true };
    }
    const node = byKey.get(current);
    if (!node) {
      events.push({ who: "note", note: "missing_step" });
      return { waitingKey: null, vars, done: true };
    }
    const c = node.config;
    const next = str(c.next_node_key);
    switch (node.node_type) {
      case "start":
        current = next;
        continue;
      case "send_message":
        events.push({ who: "bot", kind: "text", text: interpolate(str(c.text), vars) });
        current = next;
        continue;
      case "send_media":
        events.push({
          who: "bot",
          kind: "media",
          media_type: str(c.media_type),
          caption: interpolate(str(c.caption), vars),
          filename: str(c.filename),
        });
        current = next;
        continue;
      case "send_buttons":
      case "send_list": {
        const options = buttonTargets(node).map((o) => o.title);
        const text = interpolate(str(c.text), vars);
        events.push(
          node.node_type === "send_buttons"
            ? { who: "bot", kind: "buttons", text, options }
            : { who: "bot", kind: "list", text, button_label: str(c.button_label), options },
        );
        return { waitingKey: node.node_key, vars, done: false };
      }
      case "collect_input":
        events.push({ who: "bot", kind: "text", text: interpolate(str(c.prompt_text), vars) });
        return { waitingKey: node.node_key, vars, done: false };
      case "condition": {
        const cfg = c as unknown as ConditionNodeConfig;
        // Tags and contact fields aren't known in a dry run: treat them as empty.
        const subjectValue = cfg.subject === "var" ? vars[cfg.subject_key] : undefined;
        const yes = evaluateConditionPredicate({
          operator: cfg.operator,
          subjectValue,
          configValue: cfg.value,
        });
        events.push({ who: "note", note: "condition", detail: yes ? "yes" : "no" });
        current = yes ? str(cfg.true_next) : str(cfg.false_next);
        continue;
      }
      case "set_tag":
        events.push({ who: "note", note: "tag", detail: str(c.mode) });
        current = next;
        continue;
      case "update_contact":
        events.push({ who: "note", note: "update_contact", detail: interpolate(str(c.value), vars) });
        current = next;
        continue;
      case "create_deal":
        events.push({ who: "note", note: "create_deal", detail: interpolate(str(c.title), vars) });
        current = next;
        continue;
      case "send_webhook":
      case "http_fetch":
        events.push({ who: "note", note: node.node_type, detail: str(c.url) });
        current = next;
        continue;
      case "handoff":
        events.push({ who: "note", note: "handoff" });
        return { waitingKey: null, vars, done: true };
      default:
        events.push({ who: "note", note: "end" });
        return { waitingKey: null, vars, done: true };
    }
  }
  events.push({ who: "note", note: "loop" });
  return { waitingKey: null, vars, done: true };
}

export function simStart(nodes: SimNode[], entryKey: string | null): { state: SimState; events: SimEvent[] } {
  const events: SimEvent[] = [];
  const start = entryKey ?? nodes.find((n) => n.node_type === "start")?.node_key ?? "";
  return { state: runFrom(nodes, start, {}, events), events };
}

/** The customer types `text` or taps option `optionIndex` of the waiting step. */
export function simReply(
  nodes: SimNode[],
  state: SimState,
  reply: { text: string } | { optionIndex: number },
): { state: SimState; events: SimEvent[] } {
  const node = nodes.find((n) => n.node_key === state.waitingKey);
  if (!node || state.done) return { state, events: [] };
  const events: SimEvent[] = [];

  if (node.node_type === "collect_input") {
    const text = "text" in reply ? reply.text.trim() : "";
    if (!text) return { state, events };
    events.push({ who: "user", text });
    const varKey = str(node.config.var_key);
    const vars = varKey ? { ...state.vars, [varKey]: text } : state.vars;
    return { state: runFrom(nodes, str(node.config.next_node_key), vars, events), events };
  }

  const options = buttonTargets(node);
  if (!("optionIndex" in reply)) {
    // Mirrors the engine: typed text on a buttons/list step isn't a tap.
    events.push({ who: "user", text: reply.text });
    events.push({ who: "note", note: "tap_option" });
    return { state, events };
  }
  const picked = options[reply.optionIndex];
  if (!picked) return { state, events };
  events.push({ who: "user", text: picked.title });
  return { state: runFrom(nodes, picked.next, state.vars, events), events };
}
