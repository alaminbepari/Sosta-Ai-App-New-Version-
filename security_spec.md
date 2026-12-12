# Zelora AI Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **PII Isolation**: `/users/{userId}` documents contain user email and profile data and are strictly readable only by the authenticated owner (`request.auth.uid == userId`) or a verified administrator. No blanket `isSignedIn()` reads or client-delegated listings are permitted.
2. **Zero Self-Assigned Privileges**: User profiles never store RBAC roles. Admin authorization is derived exclusively from `/admins/{uid}` or the verified bootstrapped admin email (`request.auth.token.email_verified == true`).
3. **Master Gate Ownership**: Every document in `projects`, `conversations`, and `imageHistory` requires an existing parent `/users/{userId}` document owned by `request.auth.uid`. Every document in `messages` requires an existing parent `/users/{userId}/conversations/{conversationId}` owned by `request.auth.uid`.
4. **Strict Schema & Size Enforcement**: Every collection uses a standalone `isValid[Entity](data)` helper enforced on both `create` and `update`, with strict `hasAll` + `hasOnly` key allowlists, explicit `.size()` bounds on every string, ID regex guards (`^[a-zA-Z0-9_\-]+$`), and server-enforced timestamps (`request.time`).
5. **Immutable Audit & History Fields**: `createdAt`, `id`, `uid`/`userId`, and `conversationId` are immutable after creation; chat `messages` and `imageHistory` records are append-only (`allow update: if false`).

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Shadow Field Injection on User Profile Create**: `{ uid, email, displayName, defaultModelId, theme, createdAt, updatedAt, isAdmin: true, role: "admin" }` -> Rejected by `hasOnly(...)`.
2. **Email Spoofing Admin Escalation**: Auth token with `email: "shuvoniloy7@gmail.com"` and `email_verified: false` attempting to read another user's profile -> Rejected by `request.auth.token.email_verified == true`.
3. **Cross-Tenant PII Read**: Authenticated user B (`uid: "userB"`) calling `get(/users/userA)` -> Rejected by `isOwner(userId) || isAdmin()`.
4. **Blanket User Listing**: Non-admin user calling `list(/users)` -> Rejected by `allow list: if isAdmin()`.
5. **Identity Spoofing on Project Create**: User A creating `/users/userA/projects/proj1` with `userId: "userB"` -> Rejected by `data.userId == request.auth.uid`.
6. **ID Poisoning Attack**: Creating `/users/userA/projects/<1500-char-invalid-id!@#>` -> Rejected by `isValidId(projectId)`.
7. **Orphaned Subcollection Write**: Creating `/users/userA/conversations/conv1` when parent `/users/userA` does not exist -> Rejected by Master Gate `exists(...)`.
8. **Forged Client Timestamp**: Creating a project with client-supplied `createdAt: Timestamp(2020-01-01)` instead of `request.time` -> Rejected by `incoming().createdAt == request.time`.
9. **Immutable Field Tampering**: Updating a conversation to alter `createdAt` or `userId` -> Rejected by `affectedKeys().hasOnly(...)` and immutability guards.
10. **Value Poisoning on Whitelisted Update Field**: Updating `title` on a conversation with a `boolean` (`true`) or a 5,000-char string -> Rejected because `isValidConversation(incoming())` wraps the update block.
11. **Message Tampering**: Attempting to `update` an existing message under `/users/userA/conversations/conv1/messages/msg1` -> Rejected by `allow update: if false`.
12. **Unfiltered / Cross-User List Query**: User A attempting to list `/users/userB/conversations` -> Rejected by `isVerifiedOwner(userId) && resource.data.userId == request.auth.uid`.
