import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw, X } from 'lucide-react';

interface WindowErrorBoundaryProps {
  windowTitle: string;
  onClose: () => void;
  children: ReactNode;
}

interface WindowErrorBoundaryState {
  hasError: boolean;
  message: string;
  reloadKey: number;
}

export class WindowErrorBoundary extends Component<
  WindowErrorBoundaryProps,
  WindowErrorBoundaryState
> {
  state: WindowErrorBoundaryState = {
    hasError: false,
    message: '',
    reloadKey: 0,
  };

  static getDerivedStateFromError(error: Error): Partial<WindowErrorBoundaryState> {
    return {
      hasError: true,
      message: error?.message || 'Unexpected rendering error.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[AKOS Window Crash] ${this.props.windowTitle}:`, error, info);
  }

  private handleReload = (): void => {
    this.setState((prev) => ({
      hasError: false,
      message: '',
      reloadKey: prev.reloadKey + 1,
    }));
  };

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="win-crash" role="alert">
          <div className="win-crash__card">
            <AlertTriangle size={28} className="win-crash__icon" />
            <h3>This app encountered an error</h3>
            <p className="win-crash__title">{this.props.windowTitle}</p>
            <pre className="win-crash__msg">{this.state.message}</pre>
            <div className="win-crash__actions">
              <button type="button" className="btn btn--primary" onClick={this.handleReload}>
                <RotateCcw size={14} />
                <span>Reload App</span>
              </button>
              <button type="button" className="btn btn--ghost" onClick={this.props.onClose}>
                <X size={14} />
                <span>Close Window</span>
              </button>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div key={this.state.reloadKey} className="win-boundary-inner">
        {this.props.children}
      </div>
    );
  }
}
