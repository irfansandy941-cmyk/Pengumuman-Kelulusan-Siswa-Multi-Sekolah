# Dokumentasi Teknis Keamanan Multi-Tenant & Middleware Akses Role

Dokumen ini menjelaskan implementasi isolasi data multi-sekolah menggunakan **Firebase Security Rules berbasis Custom JWT Claim (`school_id`)**, serta **Middleware Validasi Role di Sisi Client** (Super Admin, Admin Sekolah, Siswa).

---

## 1. Firebase Security Rules — Isolasi `school_id` via Custom JWT Claims

### A. Prinsip Kerja Custom JWT Claims
Ketika seorang Admin Sekolah disetujui oleh Super Admin, backend (Firebase Admin SDK / Cloud Functions) menyematkan klaim kustom ke dalam JWT ID Token pengguna:

```ts
// Contoh penetapan Custom JWT Claim di sisi server (Cloud Functions / Admin SDK)
await admin.auth().setCustomUserClaims(uid, {
  role: 'school_admin',
  school_id: 'sch-sman1-nusantara',
});
```

Klaim tersebut tersedia secara aman dan tidak dapat dimodifikasi oleh client di dalam Firestore Security Rules melalui `request.auth.token.role` dan `request.auth.token.school_id`.

### B. Implementasi Rules Multi-Tenant (`firestore.rules`)

```javascript
rules_version = '2';

service cloud.firestore {
  match /databases/{database}/documents {
    // 1. Default-deny: tolak semua akses yang tidak didefinisikan eksplisit
    match /{document=**} {
      allow read, write: if false;
    }

    function isVerifiedUser() {
      return request.auth != null && request.auth.token.email_verified == true;
    }

    function isSuperAdmin() {
      return isVerifiedUser() && (
        request.auth.token.role == 'super_admin' ||
        exists(/databases/$(database)/documents/admins/$(request.auth.uid))
      );
    }

    // 2. Verifikasi klaim custom JWT school_id untuk Admin Sekolah
    function hasSchoolAdminJwtClaim(schoolId) {
      return isVerifiedUser() &&
        request.auth.token.role == 'school_admin' &&
        request.auth.token.school_id == schoolId;
    }

    // 3. Master Gate: pastikan sekolah berstatus Approved & klaim JWT cocok
    function isApprovedSchoolTenant(schoolId) {
      return exists(/databases/$(database)/documents/schools/$(schoolId)) &&
        get(/databases/$(database)/documents/schools/$(schoolId)).data.status == 'Approved' &&
        hasSchoolAdminJwtClaim(schoolId);
    }

    // Koleksi siswa terisolasi per schoolId
    match /schools/{schoolId}/students/{studentId} {
      allow get: if isApprovedSchoolTenant(schoolId) || isSuperAdmin();
      allow list: if resource.data.schoolId == schoolId && (isApprovedSchoolTenant(schoolId) || isSuperAdmin());
      allow create: if request.resource.data.schoolId == schoolId && (isApprovedSchoolTenant(schoolId) || isSuperAdmin());
      allow update: if request.resource.data.schoolId == schoolId &&
        resource.data.schoolId == schoolId &&
        (isApprovedSchoolTenant(schoolId) || isSuperAdmin());
      allow delete: if isApprovedSchoolTenant(schoolId) || isSuperAdmin();
    }
  }
}
```

### C. Pengamanan Tambahan
- **Immutable `schoolId`**: Saat `update`, wajib memastikan `request.resource.data.schoolId == resource.data.schoolId` agar dokumen siswa tidak dapat dipindahkan antar sekolah.
- **PII Split Collection**: Data sensitif (email/WhatsApp admin & tautan Spreadsheet) dipisahkan di `/schools/{schoolId}/private/admin` dan hanya boleh diakses oleh `hasSchoolAdminJwtClaim(schoolId)` atau `isSuperAdmin()`.
- **Database Fallback**: Pada `firestore.rules` aplikasi ini, pengecekan `hasSchoolAdminJwtClaim(schoolId)` dipadukan dengan fallback `ownerUid == request.auth.uid` agar tetap berfungsi langsung tanpa memerlukan server IAM tambahan.

---

## 2. Middleware Validasi Role di Sisi Client (`src/utils/roleMiddleware.ts` & `src/middleware/roleGuard.tsx`)

Middleware di sisi client bertugas **mencegah rendering antarmuka yang tidak sah**, menjaga isolasi rute berdasarkan peran (`super_admin`, `school_admin`, `student`), dan memverifikasi kecocokan `school_id` sesi sebelum halaman dimuat. *(Catatan: Validasi keamanan otoritatif tetap dijalankan di sisi server API & Firestore Security Rules.)*

### A. Evaluator Murni (`evaluateRouteAccess`)
- Menerima `session: RoleSession` (`role`, `token`, `schoolId`) dan `policy: RoutePolicy` (`allowedRoles`, `requireTenantMatch`, `targetSchoolId`).
- Mengembalikan keputusan terstruktur (`allowed`, `reason`: `'ok' | 'unauthenticated' | 'forbidden_role' | 'tenant_mismatch'`, `redirectTo`, `message`).

### B. Komponen Middleware `<RoleGuard>`
```tsx
<RoleGuard
  session={activeSession}
  allowedRoles={['school_admin']}
  requireTenantMatch
  targetSchoolId={currentSchoolId}
  fallback={<SchoolAdminLoginView />}
>
  <SchoolAdminWorkspace />
</RoleGuard>
```

---

## 3. Konversi Kartu Kelulusan (SKL) ke PDF A4 Portrait via `html2canvas` + `jsPDF`

Implementasi di `src/utils/pdfExport.ts` (`exportSklElementToA4Pdf`):
1. Merender template DOM kartu kelulusan resmi yang sudah terisi data dinamis (Nama Siswa, NISN/NIS, TTL, Kelas/Jurusan, Nilai Rata-Rata, Status Kelulusan, Nomor SKL, Logo Sekolah, dan **Tanda Tangan Digital Kepala Sekolah**).
2. Memanggil `html2canvas(element, { scale: 2, useCORS: true, backgroundColor: '#ffffff' })` pada kontainer A4 dengan warna RGB/Hex eksplisit agar tajam (retina DPI) dan bebas konflik CSS modern.
3. Menghitung rasio proporsional halaman **A4 Portrait (`210mm x 297mm`)** di `jsPDF` dan menempatkan hasil kanvas secara presisi, disertai fallback generator vektor `jsPDF` apabila browser membatasi canvas.
