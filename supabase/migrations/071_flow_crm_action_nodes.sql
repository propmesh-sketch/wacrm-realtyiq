-- ============================================================
-- 071_flow_crm_action_nodes.sql
--
-- Adds three CRM action node types to conversational flows:
--   update_contact — write an answer to a contact field
--   create_deal    — open a deal in a pipeline stage
--   send_webhook   — POST the run's data to another app
--
-- Same drop-and-recreate pattern as 016. Config lives in JSONB and
-- is shape-checked by the validator + TS types, not the DB. Widening
-- the list only, so existing rows are unaffected.
--
-- Idempotent — safe to re-run.
-- ============================================================

ALTER TABLE flow_nodes
  DROP CONSTRAINT IF EXISTS flow_nodes_node_type_check;

ALTER TABLE flow_nodes
  ADD CONSTRAINT flow_nodes_node_type_check
  CHECK (node_type IN (
    'start',
    'send_buttons',
    'send_list',
    'send_message',
    'send_media',
    'collect_input',
    'condition',
    'set_tag',
    'update_contact',
    'create_deal',
    'send_webhook',
    'handoff',
    'http_fetch',
    'end'
  ));
