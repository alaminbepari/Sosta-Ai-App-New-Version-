# SostaAI Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **PII Isolation**: `/users/{userId}` documents contain user email and profile data and are strictly readable only by the authenticated owner (`request.auth.uid == userId`) or a verified administrator. No blanket `isSignedIn()` reads or client-delegated listings are permitted.
2. **Zero Self-Assigned Privileges**: User profiles never store RBAC roles. Admin authorization is derived exclusively from `/admins/{uid}` or the verified bootstrapped admin email (`shuvoniloy7@gmail.com` with `request.auth.token.email_verified == true`).
3. **Master Gate Ownership**: Every document in `projects`, `conversations`, `imageHistory`, `videoHistory`, `usageLogs`, and `skills` is scoped under `/users/{userId}` owned by `request.auth.uid`. Every document in `messages` is scoped under `/users/{userId}/conversations/{conversationId}` owned by `request.auth.uid`.
4. **Public-Safe Platform Config vs Admin-Only Vault**:
   - `/appConfig/{docId}` (`settings`, `catalog`, `payments`) stores ONLY non-secret platform configuration, model/provider/plan metadata (no API key secrets, no `adminPortalPath`, no user PII/passwords) so the server can hydrate public platform state on cold starts while writes remain strictly restricted to `isAdmin()`.
   - `/adminVault/{docId}` (`security`, `mcpServers`, `accounts`) stores sensitive admin-only recovery backups (`adminPortalPath`, `adminGoogleOnly`, global MCP endpoint metadata without auth secrets, and non-password user/subscription/payment snapshots). Both reads (`get`) and writes (`create`, `update`) are strictly restricted to `isAdmin()`. `allow list` and `allow delete` are forbidden.
5. **Strict Schema & Size Enforcement**: Every collection uses a standalone `isValid[Entity](...)` helper enforced on both `create` and `update`, with strict `hasOnly` key allowlists, explicit `.size()` bounds on every string and array, ID regex guards (`^[a-zA-Z0-9_\-]+$`), and server-enforced timestamps (`request.time`).
6. **Immutable Audit & History Fields**: `createdAt`, `id`, `uid`/`userId`, and `conversationId` are immutable after creation; chat `messages`, `imageHistory`, `videoHistory`, and `usageLogs` records are append-only (`allow update: if false`).

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Shadow Field Injection on User Profile Create**: `{ uid, email, displayName, defaultModelId, theme, createdAt, updatedAt, isAdmin: true, role: "admin" }` -> Rejected by `hasOnly(...)`.
2. **Email Spoofing Admin Escalation**: Auth token with `email: "shuvoniloy7@gmail.com"` and `email_verified: false` attempting to read `/adminVault/security` or `/users/userA` -> Rejected by `request.auth.token.email_verified == true`.
3. **Cross-Tenant PII Read**: Authenticated user B (`uid: "userB"`) calling `get(/users/userA)` -> Rejected by `isVerifiedOwner(userId) || isAdmin()`.
4. **Blanket User or Vault Listing**: Non-admin user calling `list(/users)` or `list(/adminVault)` or `get(/adminVault/accounts)` -> Rejected by `allow list: if isAdmin()` / `allow get: if ... && isAdmin()`.
5. **Identity Spoofing on Project Create**: User A creating `/users/userA/projects/proj1` with `userId: "userB"` -> Rejected by `data.userId == userId` and `isVerifiedOwner(userId)`.
6. **ID Poisoning Attack**: Creating `/users/userA/projects/<1500-char-invalid-id!@#>` or `/adminVault/bad!id` -> Rejected by `isValidId(...)`.
7. **Non-Admin AppConfig Tampering**: Verified non-admin user trying to `setDoc(/appConfig/catalog, ...)` or `updateDoc(/appConfig/settings, { maintenanceMode: true })` -> Rejected by `isAdmin()`.
8. **Forged Client Timestamp**: Creating or updating `/appConfig/settings` or `/adminVault/security` with a client-supplied `updatedAt` instead of `request.time` -> Rejected by `incoming().updatedAt == request.time`.
9. **Immutable Field Tampering**: Updating a conversation to alter `createdAt` or `userId` -> Rejected by `affectedKeys().hasOnly(...)` and immutability guards.
10. **Value Poisoning on Whitelisted Update Field**: Updating `models` in `/appConfig/catalog` with a string instead of a list, or injecting >250 models, or sending an invalid type in `/appConfig/settings` -> Rejected because `isValidAppConfigDoc(...)` wraps the update block.
11. **Shadow DocType / Ghost Field in Admin Vault**: Writing `{ docType: "accounts", adminSecret: "leak", ... }` to `/adminVault/accounts` -> Rejected by `hasOnly(...)` inside `isValidAdminVaultDoc(...)`.
12. **Unfiltered / Cross-User List Query**: User A attempting to list `/users/userB/conversations` -> Rejected by `isVerifiedOwner(userId) && resource.data.userId == request.auth.uid`.
