import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { CellAttemptLog } from '../CellAttemptLog.jsx';
import { ChromeAPIErrorHandler } from '../../../../shared/services/chrome/chromeAPIErrorHandler.js';

jest.mock('../../../../shared/services/chrome/chromeAPIErrorHandler.js', () => ({
  ChromeAPIErrorHandler: { sendMessageWithRetry: jest.fn() },
}));

function renderWithProvider(ui) {
  return render(<MantineProvider>{ui}</MantineProvider>);
}

const NODE_ATTEMPTS = [
  { id: 1, title: 'Two Sum', difficulty: 'Easy', success: true, attemptDate: '2026-01-01T00:00:00.000Z', pairedWith: 'none' },
  { id: 11, title: 'Container With Most Water', difficulty: 'Medium', success: true, attemptDate: '2026-01-02T00:00:00.000Z', pairedWith: 'two pointers' },
];

describe('CellAttemptLog', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('node mode: renders both direct and paired entries with the correct badge each, plus the direct-only checkbox', async () => {
    ChromeAPIErrorHandler.sendMessageWithRetry.mockResolvedValue({ result: NODE_ATTEMPTS });

    renderWithProvider(
      <CellAttemptLog node={{ id: 'array', nodeType: 'ds' }} nodeLabel="Array" />
    );

    await waitFor(() => expect(screen.getByText('Two Sum')).toBeInTheDocument());
    expect(screen.getByText('Container With Most Water')).toBeInTheDocument();
    expect(screen.getByText('Direct')).toBeInTheDocument();
    expect(screen.getByText('Two Pointers')).toBeInTheDocument();
    expect(screen.getByLabelText('Show only direct-use problems (1)')).toBeInTheDocument();
  });

  it('node mode: checking the direct-only box narrows the list to just the direct-use problem', async () => {
    ChromeAPIErrorHandler.sendMessageWithRetry.mockResolvedValue({ result: NODE_ATTEMPTS });

    renderWithProvider(
      <CellAttemptLog node={{ id: 'array', nodeType: 'ds' }} nodeLabel="Array" />
    );

    await waitFor(() => expect(screen.getByText('Two Sum')).toBeInTheDocument());
    fireEvent.click(screen.getByLabelText('Show only direct-use problems (1)'));

    expect(screen.getByText('Two Sum')).toBeInTheDocument();
    expect(screen.queryByText('Container With Most Water')).not.toBeInTheDocument();
  });

  it('node mode: never shows the checkbox when the axis has no direct-use problems', async () => {
    ChromeAPIErrorHandler.sendMessageWithRetry.mockResolvedValue({
      result: [{ id: 11, title: 'Container With Most Water', difficulty: 'Medium', success: true, attemptDate: '2026-01-02T00:00:00.000Z', pairedWith: 'two pointers' }],
    });

    renderWithProvider(
      <CellAttemptLog node={{ id: 'array', nodeType: 'ds' }} nodeLabel="Array" />
    );

    await waitFor(() => expect(screen.getByText('Container With Most Water')).toBeInTheDocument());
    expect(screen.queryByText(/Show only direct-use problems/)).not.toBeInTheDocument();
  });

  it('cell mode: never renders the checkbox or a paired badge, regardless of data', async () => {
    ChromeAPIErrorHandler.sendMessageWithRetry.mockResolvedValue({
      result: [{ id: 242, title: 'Valid Anagram', difficulty: 'Easy', success: true, attemptDate: '2026-01-01T00:00:00.000Z' }],
    });

    renderWithProvider(
      <CellAttemptLog cell="array::counting" cellLabel="Array x Counting" />
    );

    await waitFor(() => expect(screen.getByText('Valid Anagram')).toBeInTheDocument());
    expect(screen.queryByText(/Show only direct-use problems/)).not.toBeInTheDocument();
    expect(screen.queryByText('Direct')).not.toBeInTheDocument();
  });
});
