import type { StudentRecord } from '../types/portal';
import { extractGoogleSpreadsheetId } from '../utils/portalLogic';

export interface WorkspaceSpreadsheetSummary {
  id: string;
  name: string;
  modifiedTime?: string;
}

export interface WorkspaceSpreadsheetMeta {
  spreadsheetId: string;
  title: string;
  sheets: { sheetId: number; title: string }[];
}

export interface WorkspaceDriveFileEntry {
  fileId: string;
  fileName: string;
  mimeType: string;
}

async function workspaceFetchJson<T>(url: string, accessToken: string, init: RequestInit = {}): Promise<T> {
  const resp = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...((init.headers as Record<string, string>) || {}),
    },
  });
  const data = (await resp.json().catch(() => ({}))) as T & {
    error?: { message?: string; status?: string; code?: number };
  };
  if (!resp.ok) {
    const apiMsg = data?.error?.message || `HTTP ${resp.status}`;
    if (resp.status === 401) {
      throw new Error('Sesi Google Workspace Anda telah berakhir. Silakan klik "Masuk dengan Google" kembali.');
    }
    if (resp.status === 403) {
      throw new Error(`Akses Google Workspace ditolak: ${apiMsg}`);
    }
    throw new Error(`Gagal mengakses Google Workspace: ${apiMsg}`);
  }
  return data;
}

/**
 * Daftar Google Spreadsheets milik pengguna dari Google Drive API v3.
 */
export async function listUserSpreadsheets(
  accessToken: string,
  pageSize = 30,
): Promise<WorkspaceSpreadsheetSummary[]> {
  const q = encodeURIComponent("mimeType='application/vnd.google-apps.spreadsheet' and trashed=false");
  const fields = encodeURIComponent('files(id,name,modifiedTime)');
  const url = `https://www.googleapis.com/drive/v3/files?q=${q}&fields=${fields}&orderBy=modifiedTime%20desc&pageSize=${pageSize}`;
  const data = await workspaceFetchJson<{ files?: WorkspaceSpreadsheetSummary[] }>(url, accessToken);
  return Array.isArray(data.files) ? data.files : [];
}

/**
 * Ambil metadata spreadsheet termasuk daftar nama tab sheet sebenarnya (tidak pernah hardcode "Sheet1").
 */
export async function getSpreadsheetMeta(
  accessToken: string,
  spreadsheetIdOrUrl: string,
): Promise<WorkspaceSpreadsheetMeta> {
  const spreadsheetId = extractGoogleSpreadsheetId(spreadsheetIdOrUrl);
  if (!spreadsheetId) {
    throw new Error('ID atau tautan Google Spreadsheet tidak valid.');
  }
  const fields = encodeURIComponent('spreadsheetId,properties.title,sheets.properties(sheetId,title)');
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=${fields}`;
  const data = await workspaceFetchJson<{
    spreadsheetId?: string;
    properties?: { title?: string };
    sheets?: { properties?: { sheetId?: number; title?: string } }[];
  }>(url, accessToken);

  const sheets = (data.sheets || [])
    .map((s) => ({
      sheetId: Number(s.properties?.sheetId ?? 0),
      title: String(s.properties?.title || '').trim(),
    }))
    .filter((s) => s.title.length > 0);

  if (sheets.length === 0) {
    throw new Error('Spreadsheet tidak memiliki lembar (sheet) yang dapat dibaca.');
  }

  return {
    spreadsheetId: data.spreadsheetId || spreadsheetId,
    title: data.properties?.title || 'Google Spreadsheet',
    sheets,
  };
}

function escapeSheetRangeName(sheetTitle: string): string {
  const safe = sheetTitle.replace(/'/g, "''");
  return `'${safe}'`;
}

/**
 * Baca data siswa dari tab Google Sheet tertentu dan konversi menjadi array objek berbasis header kolom.
 */
export async function readStudentsFromSheet(
  accessToken: string,
  spreadsheetIdOrUrl: string,
  sheetTitle: string,
): Promise<{ headers: string[]; rows: Record<string, unknown>[] }> {
  const spreadsheetId = extractGoogleSpreadsheetId(spreadsheetIdOrUrl);
  if (!spreadsheetId) {
    throw new Error('ID atau tautan Google Spreadsheet tidak valid.');
  }
  const range = encodeURIComponent(escapeSheetRangeName(sheetTitle));
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${range}`;
  const data = await workspaceFetchJson<{ values?: string[][] }>(url, accessToken);
  const values = Array.isArray(data.values) ? data.values : [];
  if (values.length < 2) {
    return { headers: values[0] || [], rows: [] };
  }

  const headers = values[0].map((h) => String(h || '').trim());
  const rows: Record<string, unknown>[] = [];
  for (let i = 1; i < values.length; i++) {
    const line = values[i] || [];
    const hasContent = line.some((cell) => String(cell || '').trim() !== '');
    if (!hasContent) continue;
    const obj: Record<string, unknown> = {};
    headers.forEach((header, idx) => {
      if (!header) return;
      obj[header] = line[idx] !== undefined ? line[idx] : '';
    });
    rows.push(obj);
  }
  return { headers, rows };
}

/**
 * Tulis/sinkronkan daftar siswa ke tab Google Sheet tertentu.
 * PENTING: Pemanggil WAJIB menampilkan dialog konfirmasi kepada pengguna sebelum memanggil fungsi ini.
 */
export async function writeStudentsToSheet(
  accessToken: string,
  spreadsheetIdOrUrl: string,
  sheetTitle: string,
  students: StudentRecord[],
): Promise<{ updatedRows: number; updatedRange: string }> {
  const spreadsheetId = extractGoogleSpreadsheetId(spreadsheetIdOrUrl);
  if (!spreadsheetId) {
    throw new Error('ID atau tautan Google Spreadsheet tidak valid.');
  }

  const headerRow = [
    'nisn',
    'nis',
    'nama',
    'kelas',
    'jurusan',
    'tempat_lahir',
    'tanggal_lahir',
    'token_ujian',
    'status',
    'nilai_rata_rata',
    'nomor_skl',
    'catatan',
    'foto_url',
    'skl_drive_url',
  ];

  const dataRows = students.map((s) => [
    s.nisn,
    s.nis || '',
    s.name,
    s.className,
    s.major || '',
    s.birthPlace || '',
    s.birthDate,
    s.examToken || '',
    s.status,
    s.averageScore !== null ? String(s.averageScore) : '',
    s.sklNumber || '',
    s.notes || '',
    s.photoUrl && !s.photoUrl.startsWith('data:') ? s.photoUrl : '',
    s.sklDriveUrl || '',
  ]);

  const allValues = [headerRow, ...dataRows];
  const range = encodeURIComponent(`${escapeSheetRangeName(sheetTitle)}!A1`);
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${range}?valueInputOption=USER_ENTERED`;

  const result = await workspaceFetchJson<{ updatedRows?: number; updatedRange?: string }>(url, accessToken, {
    method: 'PUT',
    body: JSON.stringify({
      range: `${escapeSheetRangeName(sheetTitle)}!A1`,
      majorDimension: 'ROWS',
      values: allValues,
    }),
  });

  return {
    updatedRows: Number(result.updatedRows || allValues.length),
    updatedRange: String(result.updatedRange || `${sheetTitle}!A1`),
  };
}

/**
 * Ambil daftar file foto atau PDF SKL langsung dari folder Google Drive (mendukung folder privat maupun publik).
 */
export async function listDriveFilesInFolder(
  accessToken: string,
  folderId: string,
  kind: 'image' | 'pdf',
): Promise<WorkspaceDriveFileEntry[]> {
  if (!/^[a-zA-Z0-9_-]{10,120}$/.test(folderId)) {
    throw new Error('ID folder Google Drive tidak valid.');
  }

  const mimeFilter =
    kind === 'pdf'
      ? "mimeType='application/pdf'"
      : "(mimeType contains 'image/' or name contains '.jpg' or name contains '.jpeg' or name contains '.png' or name contains '.webp')";
  const q = encodeURIComponent(`'${folderId}' in parents and trashed=false and ${mimeFilter}`);
  const fields = encodeURIComponent('nextPageToken,files(id,name,mimeType)');

  const collected: WorkspaceDriveFileEntry[] = [];
  let pageToken = '';
  let safetyCounter = 0;

  while (safetyCounter < 5) {
    safetyCounter++;
    const pageParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
    const url = `https://www.googleapis.com/drive/v3/files?q=${q}&fields=${fields}&pageSize=200${pageParam}`;
    const data = await workspaceFetchJson<{
      nextPageToken?: string;
      files?: { id?: string; name?: string; mimeType?: string }[];
    }>(url, accessToken);

    for (const file of data.files || []) {
      if (file.id && file.name) {
        collected.push({
          fileId: file.id,
          fileName: file.name,
          mimeType: file.mimeType || '',
        });
      }
    }

    if (!data.nextPageToken || collected.length >= 1000) break;
    pageToken = data.nextPageToken;
  }

  return collected;
}
