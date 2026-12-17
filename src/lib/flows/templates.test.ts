import { describe, expect, it } from "vitest";
import { listFlowTemplates } from "./templates";
import { validateFlowForActivation } from "./validate";
import { simReply, simStart } from "./simulate";

describe("starter flow templates", () => {
  it.each(listFlowTemplates().map((tpl) => [tpl.slug, tpl] as const))(
    "%s activates without errors",
    (_slug, tpl) => {
      const nodes = tpl.nodes.map((n) => ({ ...n, config: n.config as Record<string, unknown> }));
      const errors = validateFlowForActivation(
        { name: tpl.name, trigger_type: tpl.trigger_type, trigger_config: tpl.trigger_config as Record<string, unknown>, entry_node_id: tpl.entry_node_id },
        nodes,
      ).filter((i) => i.severity === "error");
      expect(errors).toEqual([]);
    },
  );

  it("property enquiry fills the price-list answer with the chosen flat size", () => {
    const tpl = listFlowTemplates().find((x) => x.slug === "re_enquiry")!;
    const nodes = tpl.nodes.map((n) => ({ ...n, config: n.config as Record<string, unknown> }));
    let r = simStart(nodes, tpl.entry_node_id);
    r = simReply(nodes, r.state, { optionIndex: 0 });
    r = simReply(nodes, r.state, { text: "3 BHK" });
    r = simReply(nodes, r.state, { text: "1.2 crore" });
    expect(r.events.some((e) => "text" in e && e.who === "bot" && e.text.includes("3 BHK"))).toBe(true);
    expect(r.events.at(-1)).toEqual({ who: "note", note: "handoff" });
  });
});
