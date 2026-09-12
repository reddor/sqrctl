import { Component, type ReactNode } from 'react';

// Catches render errors in the graph editor so a UI bug can never take down the
// connection (which lives in the store, independent of the React tree).
interface Props {
  children: ReactNode;
}
interface State {
  error: Error | null;
}
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error('Editor error boundary:', error);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="empty" style={{ padding: 24, color: 'var(--danger)' }}>
          The graph view hit an error: {this.state.error.message}
          <div style={{ marginTop: 8, color: 'var(--text-dim)' }}>
            The connection is unaffected. Reload to recover the view.
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
