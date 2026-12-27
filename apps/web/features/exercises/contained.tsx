import { Component, type ReactNode } from 'react';

/** README §9: a render failure in an optional part (the exercises, the island) collapses to `fallback`, never to the page's error. */
export class Contained extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
