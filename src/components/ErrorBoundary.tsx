import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Ocorreu um erro inesperado no aplicativo.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('META ErrorBoundary:', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          className="min-h-dvh flex items-center justify-center p-6"
          style={{ backgroundColor: 'var(--bg-app)', color: 'var(--text-primary)' }}
        >
          <div
            className="w-full max-w-[380px] rounded-[24px] p-6 border space-y-4 text-center"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <h1 className="font-serif-editorial text-[22px] font-semibold">
              Algo oscilou no META
            </h1>
            <p className="text-[13.5px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              Seus dados continuam salvos. Toque abaixo para recarregar o aplicativo com segurança.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full min-h-[46px] rounded-full text-[14px] font-semibold"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              Recarregar aplicativo
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
