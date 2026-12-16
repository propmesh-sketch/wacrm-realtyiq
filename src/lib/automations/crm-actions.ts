import type { SupabaseClient } from '@supabase/supabase-js'
import { isDeliverableUrl } from '@/lib/webhooks/ssrf'
import { isBlockedDestinationError, pinnedFetch } from '@/lib/webhooks/pinned-fetch'
import { getT } from '@/lib/i18n/translate'

// CRM side-effects shared by the automations engine and the flows
// engine, so both write contacts / deals / webhooks the same way.

const tErr = getT('LibErrors.engine')

/** Built-in contact columns an automation or flow may overwrite. */
export const WRITABLE_CONTACT_FIELDS = new Set(['name', 'email', 'company'])

/**
 * Write a contact field. `field` is a built-in column name or
 * `custom:<custom_field_id>`. Returns a short result string; refuses
 * (without throwing) fields that aren't writable or don't belong to
 * the account.
 */
export async function writeContactField(
  db: SupabaseClient,
  args: { accountId: string; contactId: string; field: string; value: string },
): Promise<string> {
  const { accountId, contactId, field, value } = args
  if (field.startsWith('custom:')) {
    const customFieldId = field.slice('custom:'.length)
    if (!customFieldId) return `field ${field} not writable from automations`
    // Defense in depth: the service-role client bypasses RLS, so confirm
    // the field definition belongs to this account before writing.
    const { data: def } = await db
      .from('custom_fields')
      .select('id')
      .eq('id', customFieldId)
      .eq('account_id', accountId)
      .maybeSingle()
    if (!def) return `field ${field} not writable from automations`
    // Upsert on UNIQUE(contact_id, custom_field_id) so repeated runs
    // overwrite rather than duplicate.
    await db
      .from('contact_custom_values')
      .upsert(
        { contact_id: contactId, custom_field_id: customFieldId, value },
        { onConflict: 'contact_id,custom_field_id' },
      )
    return 'custom field updated'
  }
  if (!WRITABLE_CONTACT_FIELDS.has(field)) return `field ${field} not writable from automations`
  // Scoped to the account so a caller that skips its ownership guard
  // still cannot write across tenants.
  await db
    .from('contacts')
    .update({ [field]: value, updated_at: new Date().toISOString() })
    .eq('id', contactId)
    .eq('account_id', accountId)
  return `${field} updated`
}

/**
 * Open a deal in the given pipeline stage, in the account's default
 * currency (one-currency-per-account rule, issue #218). The DB trigger
 * from migration 068 rejects a stage/pipeline from another account.
 */
export async function insertDeal(
  db: SupabaseClient,
  args: {
    accountId: string
    userId: string
    pipelineId: string
    stageId: string
    contactId: string | null
    title: string
    value?: number
  },
): Promise<void> {
  if (!args.pipelineId || !args.stageId) throw new Error(tErr('needsPipelineStage'))
  const { data: acct } = await db
    .from('accounts')
    .select('default_currency')
    .eq('id', args.accountId)
    .maybeSingle()
  const { error } = await db.from('deals').insert({
    account_id: args.accountId,
    user_id: args.userId,
    pipeline_id: args.pipelineId,
    stage_id: args.stageId,
    contact_id: args.contactId,
    title: args.title,
    value: args.value ?? 0,
    currency: acct?.default_currency ?? 'USD',
    status: 'open',
  })
  if (error) throw new Error(error.message)
}

/**
 * POST a JSON body to an account-configured URL. SSRF-guarded: refuses
 * private / loopback / reserved destinations, never follows redirects,
 * 10 s timeout. Returns the HTTP status; throws on non-2xx.
 */
export async function postWebhook(
  url: string,
  body: string,
  headers: Record<string, string> = {},
): Promise<number> {
  if (!url) throw new Error(tErr('needsUrl'))
  if (!(await isDeliverableUrl(url))) throw new Error(tErr('destinationNotAllowed'))
  const res = await pinnedFetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body,
    redirect: 'manual',
    signal: AbortSignal.timeout(10_000),
  }).catch((err: unknown) => {
    if (isBlockedDestinationError(err)) throw new Error(tErr('destinationNotAllowed'))
    throw err
  })
  if (!res.ok) throw new Error(tErr('webhookStatus', { status: String(res.status) }))
  return res.status
}
