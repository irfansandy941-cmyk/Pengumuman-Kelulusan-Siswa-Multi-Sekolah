import { useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ImagePlus,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { portalApi } from '../lib/api';
import type { Jenjang, SchoolPublic } from '../types/portal';
import { processDeviceImageFile } from '../utils/imageUpload';
import { PasswordInput } from './PasswordInput';

interface SchoolRegistrationPageProps {
  onNavigate: (path: string) => void;
}

export function SchoolRegistrationPage({ onNavigate }: SchoolRegistrationPageProps) {
  const [name, setName] = useState('');
  const [jenjang, setJenjang] = useState<Jenjang>('SMA/MA');
  const [npsn, setNpsn] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [province, setProvince] = useState('');
  const [principalName, setPrincipalName] = useState('');
  const [principalNip, setPrincipalNip] = useState('');
  const [adminName, setAdminName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminWhatsapp, setAdminWhatsapp] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [uploadingLogo, setUploadingLogo] = useState(false);

  const logoInputRef = useRef<HTMLInputElement | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [registeredSchool, setRegisteredSchool] = useState<SchoolPublic | null>(null);
  const [successMsg, setSuccessMsg] = useState('');

  const handleLogoDeviceUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setUploadingLogo(true);
    try {
      const dataUrl = await processDeviceImageFile(file, {
        maxWidth: 420,
        maxHeight: 420,
        preserveTransparency: true,
        maxDataUrlLength: 220_000,
      });
      setLogoUrl(dataUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memproses gambar logo sekolah.');
    } finally {
      setUploadingLogo(false);
      if (logoInputRef.current) logoInputRef.current.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!name.trim() || !npsn.trim() || !city.trim() || !province.trim()) {
      setError('Mohon lengkapi Nama Resmi Sekolah, NPSN, Kabupaten/Kota, dan Provinsi.');
      return;
    }
    if (!/^[0-9]{8,12}$/.test(npsn.trim())) {
      setError('NPSN harus terdiri dari 8 hingga 12 digit angka.');
      return;
    }
    if (!adminName.trim() || !adminEmail.trim()) {
      setError('Nama dan Email Resmi Admin Sekolah wajib diisi.');
      return;
    }
    if (adminPassword.length < 8) {
      setError('Kata sandi Admin Sekolah minimal 8 karakter.');
      return;
    }
    if (adminPassword !== confirmPassword) {
      setError('Konfirmasi kata sandi tidak cocok.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await portalApi.registerSchool({
        name: name.trim(),
        jenjang,
        npsn: npsn.trim(),
        address: address.trim(),
        city: city.trim(),
        province: province.trim(),
        principalName: principalName.trim(),
        principalNip: principalNip.trim(),
        adminName: adminName.trim(),
        adminEmail: adminEmail.trim(),
        adminWhatsapp: adminWhatsapp.trim(),
        adminPassword,
        logoUrl: logoUrl.trim(),
      });
      setRegisteredSchool(res.school);
      setSuccessMsg(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengirim pendaftaran sekolah.');
    } finally {
      setSubmitting(false);
    }
  };

  if (registeredSchool) {
    return (
      <main className="max-w-3xl mx-auto px-4 sm:px-6 py-12">
        <div
          data-testid="registration-success"
          className="theme-surface border theme-border rounded-2xl p-8 sm:p-10 shadow-sm"
        >
          <div className="flex items-center gap-3 text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 className="w-7 h-7 shrink-0" aria-hidden="true" />
            <h1 className="font-editorial text-2xl sm:text-3xl font-semibold theme-text">
              Pendaftaran Sekolah Diterima
            </h1>
          </div>

          <p className="mt-4 text-sm sm:text-base theme-text-secondary leading-relaxed">
            {successMsg}
          </p>

          <dl className="mt-6 border-t border-b theme-border divide-y divide-[var(--border-subtle)] text-sm">
            <div className="py-3 grid grid-cols-1 sm:grid-cols-3 gap-1">
              <dt className="theme-muted">Status Verifikasi</dt>
              <dd className="sm:col-span-2 font-semibold text-amber-600 dark:text-amber-400">
                Menunggu Verifikasi (Pending)
              </dd>
            </div>
            <div className="py-3 grid grid-cols-1 sm:grid-cols-3 gap-1">
              <dt className="theme-muted">Nama Satuan Pendidikan</dt>
              <dd className="sm:col-span-2 font-semibold theme-text">
                {registeredSchool.name} ({registeredSchool.jenjang})
              </dd>
            </div>
            <div className="py-3 grid grid-cols-1 sm:grid-cols-3 gap-1">
              <dt className="theme-muted">NPSN / ID Tenant</dt>
              <dd className="sm:col-span-2 font-mono tabular-nums theme-text-secondary">
                {registeredSchool.npsn} · {registeredSchool.schoolId}
              </dd>
            </div>
            <div className="py-3 grid grid-cols-1 sm:grid-cols-3 gap-1">
              <dt className="theme-muted">Tautan Khusus Portal Siswa</dt>
              <dd className="sm:col-span-2 font-mono theme-accent-text">
                /sekolah/{registeredSchool.slug}
              </dd>
            </div>
          </dl>

          <p className="mt-5 text-xs theme-muted leading-relaxed">
            Setelah disetujui Super Admin, Anda dapat mengatur jadwal rilis pengumuman, kop surat,
            tanda tangan kepala sekolah, dan cap sekolah melalui menu Pengaturan pada Panel Admin
            Sekolah.
          </p>

          <div className="mt-7 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="px-4 py-2.5 text-sm font-semibold rounded-xl theme-accent-btn transition-colors"
            >
              Ke Login Admin Sekolah
            </button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8 lg:py-12">
      <button
        type="button"
        onClick={() => onNavigate('/')}
        className="inline-flex items-center gap-2 text-xs font-medium theme-text-secondary hover:theme-text mb-5 transition-colors"
      >
        <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
        Kembali ke Login Admin Sekolah
      </button>

      <div className="mb-8">
        <p className="text-xs font-medium theme-muted">
          Pendaftaran Mandiri Satuan Pendidikan · Multi-Tenant Terisolasi
        </p>
        <h1 className="font-editorial text-3xl sm:text-4xl font-semibold theme-text mt-2 [text-wrap:balance]">
          Daftarkan Sekolah Anda
        </h1>
        <p className="mt-3 text-sm sm:text-base theme-text-secondary max-w-2xl leading-relaxed">
          Lengkapi profil resmi satuan pendidikan dan kredensial Admin Sekolah. Pengaturan jadwal
          rilis pengumuman kelulusan dapat dilakukan di menu Pengaturan pada Panel Admin Sekolah
          setelah akun disetujui Super Admin.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6" noValidate>
        {/* Section 1: School Identity */}
        <section className="theme-surface border theme-border rounded-2xl p-6 sm:p-7">
          <h2 className="font-editorial text-lg font-semibold theme-text pb-3.5 border-b theme-border">
            Identitas Satuan Pendidikan
          </h2>
          <div className="mt-5 grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="md:col-span-2">
              <label
                htmlFor="reg-name"
                className="block text-xs font-medium theme-text-secondary mb-1.5"
              >
                Nama Resmi Sekolah *
              </label>
              <input
                id="reg-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Contoh: SMA Negeri 3 Surabaya"
                className="w-full px-3.5 py-2.5 text-sm rounded-xl theme-input"
                required
              />
            </div>

            <div>
              <label
                htmlFor="reg-jenjang"
                className="block text-xs font-medium theme-text-secondary mb-1.5"
              >
                Jenjang Pendidikan *
              </label>
              <select
                id="reg-jenjang"
                value={jenjang}
                onChange={(e) => setJenjang(e.target.value as Jenjang)}
                className="w-full px-3.5 py-2.5 text-sm rounded-xl theme-input"
              >
                <option value="SD/MI">SD / MI</option>
                <option value="SMP/MTs">SMP / MTs</option>
                <option value="SMA/MA">SMA / MA</option>
                <option value="SMK/MAK">SMK / MAK</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="reg-npsn"
                className="block text-xs font-medium theme-text-secondary mb-1.5"
              >
                NPSN (8–12 digit) *
              </label>
              <input
                id="reg-npsn"
                type="text"
                inputMode="numeric"
                value={npsn}
                onChange={(e) => setNpsn(e.target.value.replace(/[^0-9]/g, ''))}
                placeholder="Contoh: 20532245"
                className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums rounded-xl theme-input"
                required
              />
            </div>

            <div className="md:col-span-2">
              <label
                htmlFor="reg-address"
                className="block text-xs font-medium theme-text-secondary mb-1.5"
              >
                Alamat Lengkap Sekolah
              </label>
              <input
                id="reg-address"
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Jl. Nama Jalan No. XX, Kecamatan"
                className="w-full px-3.5 py-2.5 text-sm rounded-xl theme-input"
              />
            </div>

            <div>
              <label
                htmlFor="reg-city"
                className="block text-xs font-medium theme-text-secondary mb-1.5"
              >
                Kabupaten / Kota *
              </label>
              <input
                id="reg-city"
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="Contoh: Kota Surabaya"
                className="w-full px-3.5 py-2.5 text-sm rounded-xl theme-input"
                required
              />
            </div>

            <div>
              <label
                htmlFor="reg-province"
                className="block text-xs font-medium theme-text-secondary mb-1.5"
              >
                Provinsi *
              </label>
              <input
                id="reg-province"
                type="text"
                value={province}
                onChange={(e) => setProvince(e.target.value)}
                placeholder="Contoh: Jawa Timur"
                className="w-full px-3.5 py-2.5 text-sm rounded-xl theme-input"
                required
              />
            </div>

            <div>
              <label
                htmlFor="reg-principal"
                className="block text-xs font-medium theme-text-secondary mb-1.5"
              >
                Nama Kepala Sekolah
              </label>
              <input
                id="reg-principal"
                type="text"
                value={principalName}
                onChange={(e) => setPrincipalName(e.target.value)}
                placeholder="Contoh: Dra. Sri Wahyuni, M.Pd."
                className="w-full px-3.5 py-2.5 text-sm rounded-xl theme-input"
              />
            </div>

            <div>
              <label
                htmlFor="reg-nip"
                className="block text-xs font-medium theme-text-secondary mb-1.5"
              >
                NIP Kepala Sekolah (Opsional)
              </label>
              <input
                id="reg-nip"
                type="text"
                value={principalNip}
                onChange={(e) => setPrincipalNip(e.target.value)}
                placeholder="197001011998022001"
                className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums rounded-xl theme-input"
              />
            </div>

            {/* Upload Logo Sekolah dari Perangkat */}
            <div className="md:col-span-2 pt-2">
              <label className="block text-xs font-medium theme-text-secondary mb-2">
                Logo Resmi Sekolah (Unggah dari Perangkat · Opsional)
              </label>
              <div className="p-4 rounded-xl theme-surface-muted border border-dashed theme-border-strong flex flex-col sm:flex-row items-center gap-4">
                <div className="w-16 h-16 rounded-xl bg-white border border-slate-200 flex items-center justify-center overflow-hidden shrink-0">
                  {logoUrl ? (
                    <img
                      src={logoUrl}
                      alt="Pratinjau logo sekolah"
                      className="w-full h-full object-contain p-1"
                    />
                  ) : (
                    <ImagePlus className="w-6 h-6 text-slate-400" aria-hidden="true" />
                  )}
                </div>
                <div className="flex-1 text-center sm:text-left">
                  <p className="text-xs font-medium theme-text">
                    {logoUrl
                      ? 'Logo sekolah siap digunakan pada portal & Kop Surat SKL'
                      : 'Pilih file logo dari penyimpanan perangkat Anda'}
                  </p>
                  <p className="text-[11px] theme-muted mt-0.5">
                    Format PNG (disarankan transparan), JPG, atau WebP. Otomatis dioptimalkan.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <input
                    ref={logoInputRef}
                    id="reg-logo-file"
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleLogoDeviceUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={uploadingLogo}
                    onClick={() => logoInputRef.current?.click()}
                    data-testid="reg-upload-logo-btn"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl theme-surface border theme-border theme-text hover:opacity-90"
                  >
                    <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />
                    {uploadingLogo
                      ? 'Memproses...'
                      : logoUrl
                        ? 'Ganti Logo'
                        : 'Pilih dari Perangkat'}
                  </button>
                  {logoUrl && (
                    <button
                      type="button"
                      onClick={() => setLogoUrl('')}
                      aria-label="Hapus logo sekolah"
                      className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-red-500/10 border border-red-500/25 text-red-600 dark:text-red-400 hover:bg-red-500/15"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Section 2: School Admin Credentials */}
        <section className="theme-surface border theme-border rounded-2xl p-6 sm:p-7">
          <div className="flex items-center gap-2.5 pb-3.5 border-b theme-border">
            <ShieldCheck className="w-5 h-5 theme-accent-text" aria-hidden="true" />
            <h2 className="font-editorial text-lg font-semibold theme-text">
              Akun Operator / Admin Sekolah
            </h2>
          </div>

          <div className="mt-5 grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="reg-admin-name"
                className="block text-xs font-medium theme-text-secondary mb-1.5"
              >
                Nama Lengkap Admin Sekolah *
              </label>
              <input
                id="reg-admin-name"
                type="text"
                value={adminName}
                onChange={(e) => setAdminName(e.target.value)}
                placeholder="Nama operator / wakasek kurikulum"
                className="w-full px-3.5 py-2.5 text-sm rounded-xl theme-input"
                required
              />
            </div>

            <div>
              <label
                htmlFor="reg-admin-email"
                className="block text-xs font-medium theme-text-secondary mb-1.5"
              >
                Email Resmi Admin Sekolah *
              </label>
              <input
                id="reg-admin-email"
                type="email"
                value={adminEmail}
                onChange={(e) => setAdminEmail(e.target.value)}
                placeholder="operator@sekolah.sch.id"
                className="w-full px-3.5 py-2.5 text-sm rounded-xl theme-input"
                required
              />
            </div>

            <div className="md:col-span-2">
              <label
                htmlFor="reg-admin-wa"
                className="block text-xs font-medium theme-text-secondary mb-1.5"
              >
                No. WhatsApp Aktif
              </label>
              <input
                id="reg-admin-wa"
                type="tel"
                value={adminWhatsapp}
                onChange={(e) => setAdminWhatsapp(e.target.value)}
                placeholder="0812-xxxx-xxxx"
                className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums rounded-xl theme-input"
              />
            </div>

            <div>
              <label
                htmlFor="reg-password"
                className="block text-xs font-medium theme-text-secondary mb-1.5"
              >
                Kata Sandi Admin Sekolah (min. 8 karakter) *
              </label>
              <PasswordInput
                id="reg-password"
                value={adminPassword}
                onChange={(e) => setAdminPassword(e.target.value)}
                placeholder="Buat kata sandi yang kuat"
                required
              />
            </div>

            <div>
              <label
                htmlFor="reg-password-confirm"
                className="block text-xs font-medium theme-text-secondary mb-1.5"
              >
                Konfirmasi Kata Sandi *
              </label>
              <PasswordInput
                id="reg-password-confirm"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Ulangi kata sandi"
                required
              />
            </div>
          </div>
        </section>

        {error && (
          <div
            role="alert"
            className="p-4 rounded-xl bg-red-500/10 border border-red-500/30 text-sm text-red-700 dark:text-red-300 flex items-start gap-2.5"
          >
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
          <p className="text-xs theme-muted">
            Jadwal rilis pengumuman diatur pada menu Pengaturan di Panel Admin Sekolah setelah akun
            disetujui Super Admin.
          </p>
          <button
            type="submit"
            disabled={submitting}
            data-testid="reg-submit-btn"
            className="px-6 py-3 text-sm font-semibold rounded-xl theme-accent-btn disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
          >
            {submitting ? 'Mengirim Pendaftaran...' : 'Kirim Pendaftaran Sekolah'}
          </button>
        </div>
      </form>
    </main>
  );
}
