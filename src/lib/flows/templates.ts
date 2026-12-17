/**
 * Starter flow templates.
 *
 * Three pre-canned flows users can clone with one click instead of
 * building from scratch. Each template is a plain JS object describing
 * the same shape `/api/flows` PUT accepts — name, trigger config,
 * entry_node_id, fallback_policy, nodes[] — keyed by a stable
 * `slug`.
 *
 * The clone path (`/api/flows` POST with `template_slug`) creates a
 * NEW flow_row + flow_nodes rows for the user. `node_key`s are kept
 * verbatim (they're stable strings, not UUIDs, so cloning never
 * needs to rewrite edge references).
 *
 * Choosing a single static module over a DB-backed gallery for v1
 * because: (a) the set is small and changes with code releases, not
 * data; (b) keeps templates portable across self-hosted instances
 * without migrations; (c) editing in source is the lowest-friction
 * way to add the next template.
 */

import type {
  CollectInputNodeConfig,
  ConditionNodeConfig,
  HandoffNodeConfig,
  KeywordTriggerConfig,
  SendButtonsNodeConfig,
  SendListNodeConfig,
  SendMessageNodeConfig,
  StartNodeConfig,
} from "./types";
import { getT } from "@/lib/i18n/translate";

export type FlowTemplateNodeType =
  | "start"
  | "send_message"
  | "send_buttons"
  | "send_list"
  | "collect_input"
  | "condition"
  | "set_tag"
  | "update_contact"
  | "handoff"
  | "end";

export interface FlowTemplateNode {
  node_key: string;
  node_type: FlowTemplateNodeType;
  config:
    | StartNodeConfig
    | SendMessageNodeConfig
    | SendButtonsNodeConfig
    | SendListNodeConfig
    | CollectInputNodeConfig
    | ConditionNodeConfig
    | HandoffNodeConfig
    | Record<string, unknown>;
}

export interface FlowTemplate {
  slug: string;
  name: string;
  description: string;
  /** Used by the gallery to surface a relevant icon. lucide-react name. */
  icon: "MessageSquare" | "HelpCircle" | "UserPlus" | "Building2";
  trigger_type: "keyword" | "first_inbound_message" | "manual";
  trigger_config: KeywordTriggerConfig | Record<string, unknown>;
  entry_node_id: string;
  nodes: FlowTemplateNode[];
}

const t = getT("StarterFlows");

/** Comma-separated keyword list from the catalogue → trimmed array. */
function keywords(key: string): string[] {
  return t(key)
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean);
}

// ============================================================
// 1. Welcome menu — the example from the owner's brief
// ============================================================
const WELCOME_MENU: FlowTemplate = {
  slug: "welcome_menu",
  name: t("welcome_menu.name"),
  description: t("welcome_menu.description"),
  icon: "MessageSquare",
  trigger_type: "keyword",
  trigger_config: { keywords: keywords("welcome_menu.keywords"), match_type: "contains" },
  entry_node_id: "start",
  nodes: [
    {
      node_key: "start",
      node_type: "start",
      config: { next_node_key: "welcome" },
    },
    {
      node_key: "welcome",
      node_type: "send_buttons",
      config: {
        text: t("welcome_menu.text"),
        footer_text: t("welcome_menu.footer"),
        buttons: [
          {
            reply_id: "existing",
            title: t("welcome_menu.existingButton"),
            next_node_key: "existing_handoff",
          },
          {
            reply_id: "new",
            title: t("welcome_menu.newButton"),
            next_node_key: "new_handoff",
          },
        ],
      } as SendButtonsNodeConfig,
    },
    {
      node_key: "existing_handoff",
      node_type: "handoff",
      config: {
        note: t("welcome_menu.existingNote"),
      } as HandoffNodeConfig,
    },
    {
      node_key: "new_handoff",
      node_type: "handoff",
      config: {
        note: t("welcome_menu.newNote"),
      } as HandoffNodeConfig,
    },
  ],
};

// ============================================================
// 2. FAQ bot — list-message answers, fully automated
// ============================================================
const FAQ_BOT: FlowTemplate = {
  slug: "faq_bot",
  name: t("faq_bot.name"),
  description: t("faq_bot.description"),
  icon: "HelpCircle",
  trigger_type: "keyword",
  trigger_config: {
    keywords: keywords("faq_bot.keywords"),
    match_type: "contains",
  },
  entry_node_id: "start",
  nodes: [
    {
      node_key: "start",
      node_type: "start",
      config: { next_node_key: "topics" },
    },
    {
      node_key: "topics",
      node_type: "send_list",
      config: {
        text: t("faq_bot.text"),
        button_label: t("faq_bot.buttonLabel"),
        sections: [
          {
            title: t("faq_bot.commonSection"),
            rows: [
              {
                reply_id: "hours",
                title: t("faq_bot.hoursRow"),
                next_node_key: "answer_hours",
              },
              {
                reply_id: "pricing",
                title: t("faq_bot.pricingRow"),
                next_node_key: "answer_pricing",
              },
              {
                reply_id: "refunds",
                title: t("faq_bot.refundsRow"),
                next_node_key: "answer_refunds",
              },
            ],
          },
          {
            title: t("faq_bot.otherSection"),
            rows: [
              {
                reply_id: "human",
                title: t("faq_bot.humanRow"),
                next_node_key: "human_handoff",
              },
            ],
          },
        ],
      } as SendListNodeConfig,
    },
    {
      node_key: "answer_hours",
      node_type: "send_message",
      config: {
        text: t("faq_bot.hoursAnswer"),
        next_node_key: "end",
      } as SendMessageNodeConfig,
    },
    {
      node_key: "answer_pricing",
      node_type: "send_message",
      config: {
        text: t("faq_bot.pricingAnswer"),
        next_node_key: "end",
      } as SendMessageNodeConfig,
    },
    {
      node_key: "answer_refunds",
      node_type: "send_message",
      config: {
        text: t("faq_bot.refundsAnswer"),
        next_node_key: "end",
      } as SendMessageNodeConfig,
    },
    {
      node_key: "human_handoff",
      node_type: "handoff",
      config: {
        note: t("faq_bot.humanNote"),
      } as HandoffNodeConfig,
    },
    {
      node_key: "end",
      node_type: "end",
      config: {},
    },
  ],
};

// ============================================================
// 3. Lead capture — collect_input chain, ends in a handoff
// ============================================================
const LEAD_CAPTURE: FlowTemplate = {
  slug: "lead_capture",
  name: t("lead_capture.name"),
  description: t("lead_capture.description"),
  icon: "UserPlus",
  trigger_type: "first_inbound_message",
  trigger_config: {},
  entry_node_id: "start",
  nodes: [
    {
      node_key: "start",
      node_type: "start",
      config: { next_node_key: "intro" },
    },
    {
      node_key: "intro",
      node_type: "send_message",
      config: {
        text: t("lead_capture.intro"),
        next_node_key: "ask_name",
      } as SendMessageNodeConfig,
    },
    {
      node_key: "ask_name",
      node_type: "collect_input",
      config: {
        prompt_text: t("lead_capture.askName"),
        var_key: "name",
        next_node_key: "ask_email",
      } as CollectInputNodeConfig,
    },
    {
      node_key: "ask_email",
      node_type: "collect_input",
      config: {
        prompt_text: t("lead_capture.askEmail", { name: "{{vars.name}}" }),
        var_key: "email",
        next_node_key: "ask_company",
      } as CollectInputNodeConfig,
    },
    {
      node_key: "ask_company",
      node_type: "collect_input",
      config: {
        prompt_text: t("lead_capture.askCompany"),
        var_key: "company",
        next_node_key: "handoff",
      } as CollectInputNodeConfig,
    },
    {
      node_key: "handoff",
      node_type: "handoff",
      config: {
        note: t("lead_capture.handoffNote", {
          name: "{{vars.name}}",
          email: "{{vars.email}}",
          company: "{{vars.company}}",
        }),
      } as HandoffNodeConfig,
    },
  ],
};

// ============================================================
// 4. Property enquiry — real-estate price / brochure / site visit
// ============================================================
const RE_ENQUIRY: FlowTemplate = {
  slug: "re_enquiry",
  name: t("re_enquiry.name"),
  description: t("re_enquiry.description"),
  icon: "Building2",
  trigger_type: "keyword",
  trigger_config: { keywords: keywords("re_enquiry.keywords"), match_type: "contains" },
  entry_node_id: "start",
  nodes: [
    { node_key: "start", node_type: "start", config: { next_node_key: "menu" } },
    {
      node_key: "menu",
      node_type: "send_buttons",
      config: {
        text: t("re_enquiry.text"),
        footer_text: t("re_enquiry.footer"),
        buttons: [
          { reply_id: "price", title: t("re_enquiry.priceButton"), next_node_key: "ask_bhk" },
          { reply_id: "brochure", title: t("re_enquiry.brochureButton"), next_node_key: "ask_project" },
          { reply_id: "visit", title: t("re_enquiry.visitButton"), next_node_key: "ask_visit_time" },
        ],
      } as SendButtonsNodeConfig,
    },
    { node_key: "ask_bhk", node_type: "collect_input", config: { prompt_text: t("re_enquiry.askBhk"), var_key: "bhk", next_node_key: "ask_budget" } },
    { node_key: "ask_budget", node_type: "collect_input", config: { prompt_text: t("re_enquiry.askBudget"), var_key: "budget", next_node_key: "price_thanks" } },
    {
      node_key: "price_thanks",
      node_type: "send_message",
      config: { text: t("re_enquiry.priceThanks", { bhk: "{{vars.bhk}}" }), next_node_key: "price_handoff" },
    },
    { node_key: "price_handoff", node_type: "handoff", config: { note: t("re_enquiry.priceNote") } },
    { node_key: "ask_project", node_type: "collect_input", config: { prompt_text: t("re_enquiry.askProject"), var_key: "project", next_node_key: "brochure_thanks" } },
    { node_key: "brochure_thanks", node_type: "send_message", config: { text: t("re_enquiry.brochureThanks"), next_node_key: "brochure_handoff" } },
    { node_key: "brochure_handoff", node_type: "handoff", config: { note: t("re_enquiry.brochureNote") } },
    { node_key: "ask_visit_time", node_type: "collect_input", config: { prompt_text: t("re_enquiry.askVisitTime"), var_key: "visit_time", next_node_key: "visit_thanks" } },
    { node_key: "visit_thanks", node_type: "send_message", config: { text: t("re_enquiry.visitThanks"), next_node_key: "visit_handoff" } },
    { node_key: "visit_handoff", node_type: "handoff", config: { note: t("re_enquiry.visitNote") } },
  ],
};

// ============================================================
// 5. New buyer qualifier — first message from a new contact
// ============================================================
const RE_QUALIFIER: FlowTemplate = {
  slug: "re_qualifier",
  name: t("re_qualifier.name"),
  description: t("re_qualifier.description"),
  icon: "UserPlus",
  trigger_type: "first_inbound_message",
  trigger_config: {},
  entry_node_id: "start",
  nodes: [
    { node_key: "start", node_type: "start", config: { next_node_key: "intro" } },
    { node_key: "intro", node_type: "send_message", config: { text: t("re_qualifier.intro"), next_node_key: "ask_name" } },
    { node_key: "ask_name", node_type: "collect_input", config: { prompt_text: t("re_qualifier.askName"), var_key: "name", next_node_key: "save_name" } },
    { node_key: "save_name", node_type: "update_contact", config: { field: "name", value: "{{vars.name}}", next_node_key: "ask_area" } },
    { node_key: "ask_area", node_type: "collect_input", config: { prompt_text: t("re_qualifier.askArea"), var_key: "area", next_node_key: "ask_budget" } },
    { node_key: "ask_budget", node_type: "collect_input", config: { prompt_text: t("re_qualifier.askBudget"), var_key: "budget", next_node_key: "ask_timeline" } },
    {
      node_key: "ask_timeline",
      node_type: "send_buttons",
      config: {
        text: t("re_qualifier.askTimeline"),
        buttons: [
          { reply_id: "now", title: t("re_qualifier.nowButton"), next_node_key: "thanks" },
          { reply_id: "six_months", title: t("re_qualifier.soonButton"), next_node_key: "thanks" },
          { reply_id: "exploring", title: t("re_qualifier.exploringButton"), next_node_key: "thanks" },
        ],
      } as SendButtonsNodeConfig,
    },
    { node_key: "thanks", node_type: "send_message", config: { text: t("re_qualifier.thanks"), next_node_key: "handoff" } },
    { node_key: "handoff", node_type: "handoff", config: { note: t("re_qualifier.handoffNote") } },
  ],
};

// ============================================================
// Registry
// ============================================================

const TEMPLATES: Record<string, FlowTemplate> = {
  welcome_menu: WELCOME_MENU,
  faq_bot: FAQ_BOT,
  lead_capture: LEAD_CAPTURE,
  re_enquiry: RE_ENQUIRY,
  re_qualifier: RE_QUALIFIER,
};

export function getFlowTemplate(slug: string): FlowTemplate | null {
  return TEMPLATES[slug] ?? null;
}

export function listFlowTemplates(): FlowTemplate[] {
  return Object.values(TEMPLATES);
}
