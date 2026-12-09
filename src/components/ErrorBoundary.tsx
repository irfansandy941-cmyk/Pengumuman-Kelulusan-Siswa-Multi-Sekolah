import React from 'react';

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorMessage: error.message || 'Terjadi kendala saat memuat tampilan.',
    };
  }

  componentDidCatch(error: Error) {
    console.error('Portal ErrorBoundary:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen theme-canvas flex items-center justify-center p-6">
          <div className="max-w-lg w-full theme-surface border theme-border rounded-2xl p-8">
            <h1 className="font-editorial text-2xl font-semibold theme-text">
              Terjadi Gangguan Aplikasi
            </h1>
            <p className="mt-3 text-sm theme-text-secondary leading-relaxed">
              Sistem menangkap kesalahan tak terduga saat memproses data. Silakan muat ulang halaman atau kembali ke beranda.
            </p>
            <div className="mt-4 p-3 theme-surface-muted border theme-border rounded-xl font-mono text-xs theme-text-secondary break-words">
              {this.state.errorMessage}
            </div>
            <div className="mt-6 flex items-center gap-3">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2 text-sm font-semibold rounded-xl theme-accent-btn transition-colors whitespace-nowrap shrink-0"
              >
                Muat Ulang Halaman
              </button>
              <button
                type="button"
                onClick={() => {
                  window.history.pushState({}, '', '/');
                  window.location.reload();
                }}
                className="px-4 py-2 text-sm font-medium theme-text theme-surface border theme-border rounded-xl hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
              >
                Ke Beranda
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
