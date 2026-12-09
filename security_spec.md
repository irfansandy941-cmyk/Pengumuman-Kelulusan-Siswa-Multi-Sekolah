# Security Specification — Portal Pengumuman Kelulusan Multi-Sekolah (Cloud Firestore + Multi-Tenant Sync)

## Architecture Overview
- **Hybrid Real-Time Sync**: Changes made on any device (Super Admin or School Admin) are persisted to the backend API and mirrored in real time to Firebase Firestore (`ai-studio-78f17c5c-60b7-4db0-8994-3ccc037b8462`) so every device displays the exact same Theme, Font, Background Animation, App Logo, School Settings, Release Status, and Graduation Records automatically.
- **Strict Tenant Isolation & Zero PII Leakage**:
  - Admin passwords, password hashes, and operator emails are NEVER stored in Firestore.
  - Student records under `/portal_schools/{schoolId}/students/{studentId}` are strictly restricted to the owning school admin (`ownerUid`) or Super Admin.
  - Public student verification uses `/portal_schools/{schoolId}/student_lookup/{lookupKey}` where `lookupKey` is a 64-char SHA-256 digest of `schoolId + identifier + (birthDate | examToken)`. Listing is permanently denied (`allow list: if false`), and `get` enforces parent school `status == 'Approved' && isReleaseLocked == false` via Master Gate `get()`.

## Threat Model & Rules Guarantees (Eight Pillars)
1. **Global Default-Deny (`/{document=**}`)**: Every unmapped path is permanently denied.
2. **RBAC & Verified-Email Enforcement**:
   - All write operations require `request.auth != null && request.auth.token.email_verified == true`.
   - `isAdmin()` verifies either `/admins/$(request.auth.uid)` or the bootstrapped Super Admin email (`tamtowiyahya65@gmail.com` with `email_verified == true`).
   - School subcollections enforce Master Gate ownership (`get(/databases/$(database)/documents/portal_schools/$(schoolId)).data.ownerUid == request.auth.uid || isAdmin()`).
3. **Zero-Enumeration Lookup & Bounded Queries**:
   - `/portal_public/{docId}`, `/sync_signals/{signalId}`, `/portal_schools/{schoolId}/skl_template/{docId}`, and `/portal_schools/{schoolId}/student_lookup/{lookupKey}` all set `allow list: if false`.
   - `/portal_schools` public `list` requires `request.query.limit <= 10` AND `resource.data.status == 'Approved'`.
4. **Schema, Immutability & Server-Time Validation**:
   - Every create and update enforces strict `hasAll` / `hasOnly` field sets, string length bounds, numeric ranges, enum memberships, `updatedAt == request.time`, and immutable `schoolId` / `ownerUid` / `studentId`.
   - `headerLines` is strictly bounded (`<= 6` items).
