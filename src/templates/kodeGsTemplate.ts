export const KODE_GS_SOURCE = `/**
 * ============================================================================
 * PORTAL PENGUMUMAN KELULUSAN MULTI-SEKOLAH
 * Google Apps Script Master Backend (Kode.gs)
 * ============================================================================
 * Fungsi:
 * 1. Master data terstruktur (Sheet: Schools, Students, AuditLogs)
 * 2. Endpoint REST API (doGet / doPost) untuk tarik/dorong data batch per school_id
 * 3. Sinkronisasi langsung ke Firebase Firestore REST API (Hibrida)
 * 4. Pencatatan log audit otomatis setiap sinkronisasi
 *
 * Cara Deploy:
 * - Buka Google Spreadsheet -> Ekstensi -> Apps Script -> Tempel kode ini ke Kode.gs
 * - Jalankan fungsi setupTemplateSheets() sekali untuk membuat header sheet otomatis
 * - Isi Script Properties (Pengaturan Proyek -> Properti Skrip):
 *     API_SECRET_TOKEN     : Token rahasia opsional untuk validasi permintaan
 *     FIREBASE_PROJECT_ID  : Project ID Firebase Anda (contoh: gen-lang-client-0435359898)
 *     FIREBASE_DATABASE_ID : Firestore Database ID Anda (contoh: (default) atau ai-studio-...)
 *     FIREBASE_API_KEY     : Web API Key Firebase (untuk autentikasi bila diperlukan)
 * - Klik Terapkan (Deploy) -> Deployment Baru -> Aplikasi Web
 *     Jalankan sebagai: Saya (Me)
 *     Yang memiliki akses: Siapa saja (Anyone)
 * - Salin URL Web App ke Panel Super Admin atau Pengaturan Sekolah di Portal.
 */

var SHEET_SCHOOLS = 'Schools';
var SHEET_STUDENTS = 'Students';
var SHEET_AUDIT = 'AuditLogs';

/**
 * Inisialisasi struktur kolom baku Google Spreadsheet untuk arsitektur multi-sekolah.
 */
function setupTemplateSheets() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();

  ensureSheetWithHeaders_(ss, SHEET_SCHOOLS, [
    'school_id', 'slug', 'nama_sekolah', 'jenjang', 'npsn',
    'alamat', 'kota_kabupaten', 'provinsi', 'kepala_sekolah', 'nip_kepala_sekolah',
    'status', 'zona_waktu', 'jadwal_rilis_iso', 'terkunci', 'metode_login',
    'admin_nama', 'admin_email', 'admin_whatsapp', 'updated_at'
  ]);

  ensureSheetWithHeaders_(ss, SHEET_STUDENTS, [
    'school_id', 'student_id', 'nisn', 'nis', 'nama_lengkap',
    'kelas', 'jurusan', 'tempat_lahir', 'tanggal_lahir', 'token_ujian',
    'status_kelulusan', 'nilai_rata_rata', 'nomor_skl', 'catatan', 'updated_at'
  ]);

  ensureSheetWithHeaders_(ss, SHEET_AUDIT, [
    'log_id', 'timestamp', 'school_id', 'direction', 'record_count', 'status', 'message'
  ]);
}

function ensureSheetWithHeaders_(ss, name, headers) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

/**
 * Endpoint GET:
 * - ?action=health
 * - ?action=pullStudents&school_id=SCH-001
 * - ?action=pullSchools
 */
function doGet(e) {
  try {
    var params = (e && e.parameter) ? e.parameter : {};
    if (!verifySecretToken_(params.token)) {
      return jsonResponse_({ ok: false, error: 'Unauthorized token' });
    }

    var action = params.action || 'health';
    if (action === 'health') {
      return jsonResponse_({
        ok: true,
        service: 'Portal Kelulusan Multi-Sekolah Apps Script',
        timestamp: new Date().toISOString()
      });
    }

    if (action === 'pullStudents') {
      var schoolId = String(params.school_id || '').trim();
      if (!schoolId) {
        return jsonResponse_({ ok: false, error: 'Parameter school_id wajib diisi' });
      }
      var students = readStudentsBySchool_(schoolId);
      appendAuditLog_(schoolId, 'pull_from_sheet', students.length, 'success', 'Tarik data siswa dari Spreadsheet');
      return jsonResponse_({ ok: true, schoolId: schoolId, count: students.length, students: students });
    }

    if (action === 'pullSchools') {
      var schools = readSheetAsObjects_(SHEET_SCHOOLS);
      return jsonResponse_({ ok: true, count: schools.length, schools: schools });
    }

    return jsonResponse_({ ok: false, error: 'Aksi GET tidak dikenal: ' + action });
  } catch (err) {
    return jsonResponse_({ ok: false, error: String(err) });
  }
}

/**
 * Endpoint POST:
 * Body JSON:
 * {
 *   "action": "pushStudents" | "pullStudents" | "syncSchoolToFirebase",
 *   "token": "opsional",
 *   "school_id": "sch-sman1-nusantara",
 *   "students": [ ... ]
 * }
 */
function doPost(e) {
  try {
    var raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    var body = JSON.parse(raw);

    if (!verifySecretToken_(body.token)) {
      return jsonResponse_({ ok: false, error: 'Unauthorized token' });
    }

    var action = body.action || '';
    var schoolId = String(body.school_id || '').trim();
    if (!schoolId) {
      return jsonResponse_({ ok: false, error: 'Field school_id wajib diisi' });
    }

    if (action === 'pullStudents') {
      var pulled = readStudentsBySchool_(schoolId);
      appendAuditLog_(schoolId, 'pull_from_sheet', pulled.length, 'success', 'Tarik batch siswa via POST');
      return jsonResponse_({ ok: true, schoolId: schoolId, count: pulled.length, students: pulled });
    }

    if (action === 'pushStudents') {
      var incoming = Array.isArray(body.students) ? body.students : [];
      var upserted = upsertStudentsForSchool_(schoolId, incoming);
      appendAuditLog_(schoolId, 'push_to_sheet', upserted, 'success', 'Backup/dorong data siswa ke Spreadsheet');
      return jsonResponse_({ ok: true, schoolId: schoolId, count: upserted, message: 'Sinkronisasi ke Spreadsheet berhasil' });
    }

    if (action === 'syncSchoolToFirebase') {
      var rows = readStudentsBySchool_(schoolId);
      var pushedCount = pushStudentsToFirestoreRest_(schoolId, rows, body.firebaseIdToken || '');
      appendAuditLog_(schoolId, 'push_to_firebase', pushedCount, 'success', 'Sinkronisasi Spreadsheet ke Firestore');
      return jsonResponse_({ ok: true, schoolId: schoolId, count: pushedCount });
    }

    return jsonResponse_({ ok: false, error: 'Aksi POST tidak dikenal: ' + action });
  } catch (err) {
    return jsonResponse_({ ok: false, error: String(err) });
  }
}

/**
 * Membaca data siswa yang terisolasi ketat berdasarkan school_id.
 */
function readStudentsBySchool_(schoolId) {
  var all = readSheetAsObjects_(SHEET_STUDENTS);
  var result = [];
  for (var i = 0; i < all.length; i++) {
    var row = all[i];
    if (String(row.school_id || '').trim() !== schoolId) continue;
    result.push({
      schoolId: schoolId,
      studentId: String(row.student_id || ('st-' + row.nisn)).trim(),
      nisn: String(row.nisn || '').trim(),
      nis: String(row.nis || '').trim(),
      name: String(row.nama_lengkap || '').trim(),
      className: String(row.kelas || '').trim(),
      major: String(row.jurusan || '').trim(),
      birthPlace: String(row.tempat_lahir || '').trim(),
      birthDate: formatIsoDate_(row.tanggal_lahir),
      examToken: String(row.token_ujian || '').trim(),
      status: normalizeStatus_(row.status_kelulusan),
      averageScore: row.nilai_rata_rata !== '' ? Number(row.nilai_rata_rata) : null,
      sklNumber: String(row.nomor_skl || '').trim(),
      notes: String(row.catatan || '').trim(),
      updatedAt: String(row.updated_at || new Date().toISOString())
    });
  }
  return result;
}

/**
 * Mengganti/memperbarui baris siswa khusus untuk school_id tertentu tanpa menyentuh sekolah lain.
 */
function upsertStudentsForSchool_(schoolId, students) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ensureSheetWithHeaders_(ss, SHEET_STUDENTS, [
    'school_id', 'student_id', 'nisn', 'nis', 'nama_lengkap',
    'kelas', 'jurusan', 'tempat_lahir', 'tanggal_lahir', 'token_ujian',
    'status_kelulusan', 'nilai_rata_rata', 'nomor_skl', 'catatan', 'updated_at'
  ]);

  var values = sheet.getDataRange().getValues();
  var headers = values[0];
  var keptRows = [headers];

  for (var r = 1; r < values.length; r++) {
    if (String(values[r][0]).trim() !== schoolId) {
      keptRows.push(values[r]);
    }
  }

  var nowIso = new Date().toISOString();
  for (var i = 0; i < students.length; i++) {
    var s = students[i];
    keptRows.push([
      schoolId,
      String(s.studentId || ('st-' + s.nisn)),
      String(s.nisn || ''),
      String(s.nis || ''),
      String(s.name || ''),
      String(s.className || ''),
      String(s.major || ''),
      String(s.birthPlace || ''),
      String(s.birthDate || ''),
      String(s.examToken || ''),
      normalizeStatus_(s.status),
      s.averageScore !== null && s.averageScore !== undefined ? Number(s.averageScore) : '',
      String(s.sklNumber || ''),
      String(s.notes || ''),
      nowIso
    ]);
  }

  sheet.clearContents();
  sheet.getRange(1, 1, keptRows.length, headers.length).setValues(keptRows);
  return students.length;
}

/**
 * Push batch dokumen siswa ke Firebase Firestore REST API per tenant /schools/{schoolId}/students/{studentId}.
 */
function pushStudentsToFirestoreRest_(schoolId, students, idToken) {
  var props = PropertiesService.getScriptProperties();
  var projectId = props.getProperty('FIREBASE_PROJECT_ID');
  var databaseId = props.getProperty('FIREBASE_DATABASE_ID') || '(default)';
  if (!projectId) {
    throw new Error('FIREBASE_PROJECT_ID belum diatur di Script Properties');
  }

  var baseUrl = 'https://firestore.googleapis.com/v1/projects/' + encodeURIComponent(projectId) +
    '/databases/' + encodeURIComponent(databaseId) + '/documents/schools/' +
    encodeURIComponent(schoolId) + '/students/';

  var count = 0;
  for (var i = 0; i < students.length; i++) {
    var st = students[i];
    var url = baseUrl + encodeURIComponent(st.studentId);
    var payload = {
      fields: {
        schoolId: { stringValue: schoolId },
        studentId: { stringValue: st.studentId },
        nisn: { stringValue: st.nisn },
        nis: { stringValue: st.nis || '' },
        name: { stringValue: st.name },
        className: { stringValue: st.className },
        major: { stringValue: st.major || '' },
        birthPlace: { stringValue: st.birthPlace || '' },
        birthDate: { stringValue: st.birthDate },
        examToken: { stringValue: st.examToken || '' },
        status: { stringValue: st.status },
        sklNumber: { stringValue: st.sklNumber || '' },
        notes: { stringValue: st.notes || '' }
      }
    };
    if (st.averageScore !== null && !isNaN(st.averageScore)) {
      payload.fields.averageScore = { doubleValue: Number(st.averageScore) };
    }

    var options = {
      method: 'patch',
      contentType: 'application/json',
      payload: JSON.stringify(payload),
      muteHttpExceptions: true
    };
    if (idToken) {
      options.headers = { Authorization: 'Bearer ' + idToken };
    }
    var resp = UrlFetchApp.fetch(url, options);
    if (resp.getResponseCode() >= 200 && resp.getResponseCode() < 300) {
      count++;
    }
  }
  return count;
}

function appendAuditLog_(schoolId, direction, recordCount, status, message) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ensureSheetWithHeaders_(ss, SHEET_AUDIT, [
    'log_id', 'timestamp', 'school_id', 'direction', 'record_count', 'status', 'message'
  ]);
  sheet.appendRow([
    'LOG-' + Date.now(),
    new Date().toISOString(),
    schoolId,
    direction,
    recordCount,
    status,
    message
  ]);
}

function readSheetAsObjects_(sheetName) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(sheetName);
  if (!sheet || sheet.getLastRow() < 2) return [];
  var values = sheet.getDataRange().getValues();
  var headers = values[0];
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var obj = {};
    for (var c = 0; c < headers.length; c++) {
      obj[String(headers[c]).trim()] = values[r][c];
    }
    out.push(obj);
  }
  return out;
}

function verifySecretToken_(incomingToken) {
  var expected = PropertiesService.getScriptProperties().getProperty('API_SECRET_TOKEN');
  if (!expected) return true;
  return String(incomingToken || '') === expected;
}

function normalizeStatus_(val) {
  var s = String(val || '').toUpperCase().trim();
  if (s === 'LULUS' || s === 'TIDAK LULUS' || s === 'DITUNDA') return s;
  return 'DITUNDA';
}

function formatIsoDate_(val) {
  if (val instanceof Date) {
    return Utilities.formatDate(val, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  }
  return String(val || '').trim();
}

function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
`;

export const SPREADSHEET_SCHEMA_DOCS = [
  {
    sheetName: 'Schools',
    purpose: 'Master data identitas sekolah, status persetujuan (Pending/Approved/Suspended), zona waktu, dan jadwal rilis.',
    columns: [
      'school_id',
      'slug',
      'nama_sekolah',
      'jenjang',
      'npsn',
      'alamat',
      'kota_kabupaten',
      'provinsi',
      'kepala_sekolah',
      'nip_kepala_sekolah',
      'status',
      'zona_waktu',
      'jadwal_rilis_iso',
      'terkunci',
      'metode_login',
      'admin_nama',
      'admin_email',
      'admin_whatsapp',
      'updated_at',
    ],
  },
  {
    sheetName: 'Students',
    purpose: 'Master data kelulusan siswa multi-sekolah yang dipartisi ketat dengan kolom kunci school_id.',
    columns: [
      'school_id',
      'student_id',
      'nisn',
      'nis',
      'nama_lengkap',
      'kelas',
      'jurusan',
      'tempat_lahir',
      'tanggal_lahir',
      'token_ujian',
      'status_kelulusan',
      'nilai_rata_rata',
      'nomor_skl',
      'catatan',
      'updated_at',
    ],
  },
  {
    sheetName: 'AuditLogs',
    purpose: 'Jejak audit sinkronisasi tarik/dorong data antara Spreadsheet dan Firebase per sekolah.',
    columns: ['log_id', 'timestamp', 'school_id', 'direction', 'record_count', 'status', 'message'],
  },
];

export const FIRESTORE_SCHEMA_DOCS = [
  {
    path: '/schools/{schoolId}',
    access: 'Publik (khusus status Approved), Admin Sekolah (miliknya), Super Admin',
    fields: 'schoolId, slug, name, jenjang, npsn, address, city, province, principalName, principalNip, logoUrl, status, timezone, releaseAt, isReleaseLocked, loginMethod, kop surat & pesan status, ownerUid',
  },
  {
    path: '/schools/{schoolId}/private/admin',
    access: 'Terisolasi ketat: Hanya Admin Sekolah pemilik & Super Admin (PII terlindungi)',
    fields: 'schoolId, ownerUid, adminName, adminEmail, adminWhatsapp, spreadsheetId, appsScriptUrl, updatedAt',
  },
  {
    path: '/schools/{schoolId}/students/{studentId}',
    access: 'Isolasi Tenant (Master Gate school_id): Hanya Admin Sekolah Approved pemilik & Super Admin',
    fields: 'schoolId, studentId, nisn, nis, name, className, major, birthPlace, birthDate, examToken, status, averageScore, sklNumber, notes, updatedAt',
  },
  {
    path: '/syncLogs/{logId}',
    access: 'Admin Sekolah (aktor/miliknya) & Super Admin (immutable log)',
    fields: 'logId, schoolId, schoolName, actorUid, direction, recordCount, status, message, createdAt',
  },
  {
    path: '/platformConfig/global',
    access: 'Khusus Super Admin',
    fields: 'defaultAppsScriptUrl, templateSpreadsheetUrl, announcementYear, maintenanceMode, updatedAt',
  },
];
