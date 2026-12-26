# AuraGrid Firestore Security Specification (Phase 0)

## Data Invariants
1. **Default Deny**: Any unmatched path is denied read and write.
2. **Identity & Role Integrity**: Users can only create `/users/{uid}` where `uid == request.auth.uid`, `id == request.auth.uid`, and `role == 'user'` (never `'admin'`). Only verified runtime admin (`dasnoyon2857@gmail.com` with `email_verified == true`) or entries in `/admins/{uid}` satisfy `isAdmin()`.
3. **PII Isolation**: `/users/{uid}` can only be read by `isOwner(uid)` or `isAdmin()`. No blanket `list` on `/users`, `/orders`, `/activationKeys`, `/referrals`, `/proxies`, `/userAgents`, or `/auditLogs`.
4. **Atomic Key Redemption**: A non-admin can only redeem an existing `'unused'` `/activationKeys/{keyCode}` document, setting `status: 'redeemed'` and `redeemedByUserId: request.auth.uid` with `redeemedAt == request.time`. A non-admin can update `licenseExpiresAt` on `/users/{uid}` only via the `isAdmin()` override OR when atomically redeeming a key in the same batch (verified via `getAfter()` on `/activationKeys/{keyCode}` or claiming their own earned `referralBonusAvailable` decrementing it by 1).
5. **Terminal State Lock on Orders**: Once `/orders/{orderId}` reaches `'approved'` or `'rejected'`, non-admins cannot alter status or payment fields. Users may only create `'pending'` orders for themselves and mark `keyPopupSeen: true` on their own approved order.
6. **Temporal Integrity**: All `createdAt`, `lastSeenAt`, `redeemedAt`, `reviewedAt`, and `updatedAt` fields written by clients MUST equal `request.time`.
7. **Strict Keys & Size Bounds**: Every `create` validates required and allowed keys (`hasAll` + `hasOnly`), every `update` uses `affectedKeys().hasOnly(...)` inside named action branches wrapped by `isValid[Entity](incoming())`, and every string has explicit `.size()` bounds.

## The "Dirty Dozen" Attack Payloads (All Must Return PERMISSION_DENIED)
1. **Self-Admin Escalation on Create**: `{ id: "u1", email: "a@b.com", name: "Hacker", role: "admin", status: "active", ... }` on `/users/u1`
2. **Self-Admin Escalation on Update**: `{ role: "admin" }` update on `/users/u1`
3. **Arbitrary License Extension**: `{ licenseExpiresAt: 9999999999999 }` update on `/users/u1` without burning an unused key or earned bonus
4. **Shadow Field Injection**: `{ id: "o1", userId: "u1", ..., isVerified: true }` on `/orders/o1`
5. **Email Spoofing**: Token `{ email: "dasnoyon2857@gmail.com", email_verified: false }` trying to list `/users`
6. **PII Cross-User Read**: User `u2` calling `get` on `/users/u1`
7. **Scraping Orders**: User `u1` calling unfiltered `list` on `/orders` without `where('userId', '==', 'u1')`
8. **Auto-Approving Own Order**: User `u1` creating `/orders/o1` with `status: "approved"`
9. **Re-Opening Terminal Order**: User `u1` updating `/orders/o1` from `"approved"` back to `"pending"`
10. **Forging Timestamp**: Creating `/orders/o1` with client-supplied `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time`
11. **ID Poisoning**: Creating `/orders/` with a 500-char ID or invalid characters (`../bad$id`)
12. **Double-Redeeming Key**: Redeeming `/activationKeys/AG-TEST-1111` when `status` is already `"redeemed"` or `"revoked"`
