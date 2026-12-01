# Helper & Ops screens

## Helper
1. **Verify** (B): regular flow is checklist Phone ✓ / ДАН / Selfie + ID (oval and card frames) / payout account (name must match ДАН). Pending screen "~24 h". Rejected → specific reason + retake. Private test mode replaces this with self-declared 18+, name and phone only; anyone with a verified Mongolian number can enable helper access. The app labels helpers without ID review and disables withdrawals.
2. **Ажил feed** (C): availability switch + duration chips (1 h / 2 h / today) + radius + min fee · filter chips (Ойр / Одоо / Цаг товлосон / Худалдан авалттай) · job card: icon, title, fee (big), "+ items up to X", **travel time**, photos, "🔒 Мөнгө төлөгдсөн", offers n/5 · empty → widen radius. No penalty for declining; new helpers get a small boost until 10 jobs.
3. **Job detail** (A): route helper → pickup → drop · photos · earnings breakdown (fee − 10% + items reimbursed) · requirement chips; a missing requirement disables the CTA with the reason · Instant "Хүлээж авах" / Custom "Үнийн санал өгөх" (price, arrival window, equipment, note).
4. **Active job** (A): while it is live it also leads Jobs as a big panel (map with the way there, arrive-by, open / chat / call), opening the app jumps to it once, and Earnings/Profile show a "back to your task" bar (2026-12-01) · per-category checklist; receipt photo auto-reads the total (user confirms); handover photo stamped with time + GPS; "Дуусгаад илгээх" disabled until proof exists; problem shortcuts.
5. **Орлого**: approved funds ready to request / payout requested (full ledger amounts), then
   recent unapproved job fees labelled active, under review, review overdue or disputed. Show
   the completion-review deadline; never infer approval from an elapsed timer. A request is
   queued for Ops, not already sent. History shows requested and recorded sent/failed dates;
   the automatic-request interval follows Ops settings. Payouts require a checked same-name
   account; the 15-minute operating target is not a guarantee of bank arrival. Job details
   explain completion review and separate payout before the helper applies.

## Ops (desktop web)
- **Disputes** (`/ops/disputes`, built 2026-11-27): oldest first (red > 24 h); each card = held amount, customer, helper, reason, the customer's note, the conversation (read-only, folded); title links to the task (timeline, proof). Decide **pay the helper** or **refund in full**, each with a required note (audited `dispute.resolved`); both sides get a push; a refund goes to wire at once. Ops gets a push when a dispute opens. Split (slider) is not built yet.
- **Helper approvals**: ID photo vs selfie vs ДАН name side by side; approve / reject with reason.
- **Ledger**: filter by deal/user/date; red banner if held total ≠ bank balance.
- Every Ops action is logged with operator + time and shown on the deal timeline.
- **Bank ownership and withdrawals:** identity approval alone does not verify an account.
  For the current manual process, Ops looks up the account at the bank, records its returned
  holder name and evidence reference, and approves only the reviewed account snapshot. A
  completed manual payout needs the bank transaction reference; the worker can see it in
  their payment history. Automatic bank transfers remain unconnected.
