/**
 * Fact check for AI auto-replies: every number the model writes (price,
 * RERA number, phone, size, date) must already appear in what it was
 * given — the business context, the retrieved knowledge, or the
 * conversation. A number found nowhere in those is a likely invention,
 * and on WhatsApp it would go straight to a buyer, so the caller hands
 * the thread to a human instead of sending.
 *
 * Digits separated by commas, spaces or hyphens are joined first, so
 * "1,25,00,000" matches "12500000" and "98300 12345" matches
 * "+919830012345". Single digits ("2 BHK", "1 agent") are ignored.
 *
 * shortcut: checks numbers only, not project or place names; add a
 * name check if the CRM gets the site's project list.
 */
function digitRuns(text: string): string[] {
  return text.replace(/(\d)[,\s-]+(?=\d)/g, '$1').match(/\d+/g) ?? []
}

/** Numbers (2+ digits) in `reply` that appear in none of `sources`. */
export function findUngroundedNumbers(reply: string, sources: string[]): string[] {
  const known = sources.flatMap(digitRuns)
  const flagged = digitRuns(reply).filter(
    (n) => n.length >= 2 && !known.some((k) => k.includes(n)),
  )
  return [...new Set(flagged)]
}
