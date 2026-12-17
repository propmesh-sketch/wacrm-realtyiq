import { describe, expect, it } from "vitest";
import { simReply, simStart, type SimNode } from "./simulate";

const nodes: SimNode[] = [
  { node_key: "start", node_type: "start", config: { next_node_key: "menu" } },
  {
    node_key: "menu",
    node_type: "send_buttons",
    config: {
      text: "Hi! What would you like?",
      buttons: [
        { title: "Price list", next_node_key: "ask" },
        { title: "Site visit", next_node_key: "" },
      ],
    },
  },
  { node_key: "ask", node_type: "collect_input", config: { prompt_text: "Your budget?", var_key: "budget", next_node_key: "check" } },
  {
    node_key: "check",
    node_type: "condition",
    config: { subject: "var", subject_key: "budget", operator: "contains", value: "cr", true_next: "deal", false_next: "bye" },
  },
  { node_key: "deal", node_type: "create_deal", config: { title: "Budget {{vars.budget}}", next_node_key: "bye" } },
  { node_key: "bye", node_type: "send_message", config: { text: "Thanks, budget {{vars.budget}} noted", next_node_key: "end" } },
  { node_key: "end", node_type: "end", config: {} },
];

describe("flow simulator", () => {
  it("walks taps, captured answers, conditions and actions", () => {
    const a = simStart(nodes, null);
    expect(a.events).toEqual([{ who: "bot", kind: "buttons", text: "Hi! What would you like?", options: ["Price list", "Site visit"] }]);
    expect(a.state.waitingKey).toBe("menu");

    const typed = simReply(nodes, a.state, { text: "price" });
    expect(typed.events.at(-1)).toEqual({ who: "note", note: "tap_option" });
    expect(typed.state.waitingKey).toBe("menu");

    const b = simReply(nodes, a.state, { optionIndex: 0 });
    expect(b.events.map((e) => ("text" in e ? e.text : e.who))).toEqual(["Price list", "Your budget?"]);

    const c = simReply(nodes, b.state, { text: " 1.2 cr " });
    expect(c.events).toEqual([
      { who: "user", text: "1.2 cr" },
      { who: "note", note: "condition", detail: "yes" },
      { who: "note", note: "create_deal", detail: "Budget 1.2 cr" },
      { who: "bot", kind: "text", text: "Thanks, budget 1.2 cr noted" },
      { who: "note", note: "end" },
    ]);
    expect(c.state.done).toBe(true);
  });

  it("stops with a note when an option leads nowhere", () => {
    const a = simStart(nodes, null);
    const b = simReply(nodes, a.state, { optionIndex: 1 });
    expect(b.events.at(-1)).toEqual({ who: "note", note: "no_next" });
    expect(b.state.done).toBe(true);
  });

  it("stops a loop instead of hanging", () => {
    const loop: SimNode[] = [
      { node_key: "a", node_type: "send_message", config: { text: "x", next_node_key: "b" } },
      { node_key: "b", node_type: "send_message", config: { text: "y", next_node_key: "a" } },
    ];
    const r = simStart(loop, "a");
    expect(r.events.at(-1)).toEqual({ who: "note", note: "loop" });
  });
});
