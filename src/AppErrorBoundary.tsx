import { Component, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}
interface State {
  error: Error | null;
  /** Bumped by "Back to library" so the whole app mounts afresh (the Library, with nothing left over from the screen that failed). */
  attempt: number;
}

/**
 * Around the whole app. A render error in any screen used to unmount the React tree: a white screen, and the same on every launch while the cause
 * was stored. Now there is a plain sentence and a button that starts the app again from the Library. (ReaderErrorBoundary still isolates a failing
 * book so the Library stays up; this is for everything else.)
 */
export default class AppErrorBoundary extends Component<Props, State> {
  state: State = { error: null, attempt: 0 };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error('[AppErrorBoundary] caught render error', error);
  }

  private restart = () => this.setState((s) => ({ error: null, attempt: s.attempt + 1 }));

  render() {
    if (this.state.error) {
      return (
        <div className="reader-error-screen" role="alert">
          <p className="error">Something went wrong.</p>
          <button className="icon-button" onClick={this.restart}>
            Back to library
          </button>
        </div>
      );
    }
    return <div key={this.state.attempt} style={{ display: 'contents' }}>{this.props.children}</div>;
  }
}
