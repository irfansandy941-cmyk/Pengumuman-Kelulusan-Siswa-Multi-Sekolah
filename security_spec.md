# Security Specification — Portal Pengumuman Kelulusan Multi-Sekolah (Signal-Only Firestore)

## Architecture Overview
- **Authoritative Data Store**: Backend API (`/api/*` via Express or Netlify Functions backed by Cloud SQL PostgreSQL / durable atomic store) with strict tenant isolation (`schoolId`), parameterized SQL queries, and server-side credential verification.
- **Real-Time Sync Plane (Firestore)**: Strictly stores **only** the single lightweight invalidation document `/sync_signals/global` containing `{ last_updated: timestamp, updated_by: string }`. Zero PII, zero student records, zero school credentials, and zero Base64 assets are written to Firestore.

## Threat Model & Rules Guarantees
1. **Global Default-Deny (`/{document=**}`)**: Every path outside `/sync_signals/global` is denied for all reads and writes.
2. **Scoped Public Listener (`get` only on `global`)**: Public student portals and admin dashboards may subscribe to `/sync_signals/global` via `onSnapshot` (`allow get: if signalId == 'global'`). Collection enumeration (`list`) is explicitly denied (`allow list: if false`).
3. **Verified-User Signal Writes**: Only authenticated users with verified emails (`request.auth != null && request.auth.token.email_verified == true`) may create or update `/sync_signals/global`.
4. **Strict Payload & Timestamp Integrity**:
   - Allowed keys strictly restricted to `['last_updated', 'updated_by']` (both required).
   - `last_updated` MUST equal `request.time` (server timestamp enforced).
   - `updated_by` MUST be a bounded safe identifier (`string`, 3–128 chars, `^[a-zA-Z0-9_\-]+$`).
   - `delete` is permanently denied (`allow delete: if false`).
