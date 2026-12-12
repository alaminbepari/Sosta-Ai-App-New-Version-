import { Component, type ErrorInfo, type ReactNode } from 'react';
import { isStaleModuleError, reloadOnceForStaleModule } from '../lib/lazyWithRetry';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  isStaleModule: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
    isStaleModule: false,
  };

  public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    const message = error.message || 'An unexpected error occurred.';
    return {
      hasError: true,
      errorMessage: message,
      isStaleModule: isStaleModuleError(error),
    };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Application ErrorBoundary caught:', error, errorInfo);
    if (isStaleModuleError(error)) {
      reloadOnceForStaleModule();
    }
  }

  public render() {
    if (this.state.hasError) {
      const staleModule = this.state.isStaleModule || isStaleModuleError(this.state.errorMessage);
      let friendlyDetail = staleModule
        ? 'The workspace was updated in the background. Click Try Again or Reload Workspace to sync with the latest version.'
        : this.state.errorMessage;
      if (!staleModule) {
        try {
          const parsed = JSON.parse(this.state.errorMessage) as { error?: string; path?: string };
          if (parsed.error) {
            friendlyDetail = parsed.path ? `${parsed.error} (${parsed.path})` : parsed.error;
          }
        } catch {
          // plain string message
        }
      }

      return (
        <div className="min-h-screen flex items-center justify-center bg-[#F9F9F9] dark:bg-[#171717] text-[#0D0D0D] dark:text-white p-6">
          <div className="w-full max-w-md rounded-2xl border border-[#E5E5E5] dark:border-[#303030] bg-white dark:bg-[#212121] p-6 text-center shadow-lg">
            <h1 className="font-display text-xl font-semibold">
              {staleModule ? 'Workspace update detected' : 'Something went wrong'}
            </h1>
            <p className="mt-2 text-sm text-[#5C5C5C] dark:text-[#A1A1AA] break-words">
              {friendlyDetail}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              {staleModule && (
                <button
                  type="button"
                  onClick={() =>
                    this.setState({ hasError: false, errorMessage: '', isStaleModule: false })
                  }
                  className="px-5 py-2.5 rounded-full text-sm font-medium border border-[#D4D4D4] dark:border-[#3E3E46] text-[#0D0D0D] dark:text-white hover:bg-[#F3F3F3] dark:hover:bg-[#2A2A2E] transition-colors cursor-pointer"
                >
                  Try Again
                </button>
              )}
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-5 py-2.5 rounded-full text-sm font-medium bg-[#0D0D0D] text-white dark:bg-white dark:text-[#0D0D0D] hover:opacity-90 transition-opacity cursor-pointer"
              >
                Reload Workspace
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
