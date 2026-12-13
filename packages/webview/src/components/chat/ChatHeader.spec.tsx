import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ChatHeader } from '@pi-code/webview/components/chat/ChatHeader';

import type { ActiveTaskState } from '@pi-code/shared/core/types';

function makeTask(contextTokens: number | null): ActiveTaskState {
  return {
    id: 'task-1',
    title: 'Task',
    messages: [],
    tokensIn: 100,
    tokensOut: 50,
    totalCost: 0.1,
    contextTokens,
    contextLimit: 1_000_000,
  };
}

function renderHeader(contextTokens: number | null): void {
  render(
    <ChatHeader
      task={makeTask(contextTokens)}
      contextLimit={1_000_000}
      isRunning={false}
      isSubagentView={false}
      onClose={vi.fn()}
      onSearchOpen={vi.fn()}
      onRequestDelete={vi.fn()}
    />,
  );
}

describe('ChatHeader context gauge', () => {
  it('shows the measured share of the context window', () => {
    renderHeader(650_000);

    expect(screen.getByText('Context: 65%')).toBeTruthy();
  });

  it('reads as unknown while the context has no measured size', () => {
    // A compacted context has no size until the next request measures it, so
    // the gauge must not claim the context is empty.
    renderHeader(null);

    expect(screen.getByText('Context: ?')).toBeTruthy();
    expect(screen.queryByText('Context: 0%')).toBeNull();
  });
});
