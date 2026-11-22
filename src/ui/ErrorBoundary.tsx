// ErrorBoundary.tsx: catches render errors in child views and shows a plain message instead of a blank page.
import { Component, type ComponentChildren } from 'preact';

interface Props {
  readonly message: string;
  readonly children?: ComponentChildren;
}

export class ErrorBoundary extends Component<Props, { failed: boolean }> {
  override state = { failed: false };

  override componentDidCatch(): void {
    this.setState({ failed: true });
  }

  override render() {
    if (this.state.failed) {
      return (
        <p class="status error" role="alert" data-testid="render-error">
          {this.props.message}
        </p>
      );
    }
    return this.props.children;
  }
}
