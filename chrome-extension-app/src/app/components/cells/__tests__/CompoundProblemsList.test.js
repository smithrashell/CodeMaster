import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { CompoundProblemsList } from '../CompoundProblemsList.jsx';
import { getCompoundProblems } from '../../../../shared/constants/masteryNodes.js';
import { ChromeAPIErrorHandler } from '../../../../shared/services/chrome/chromeAPIErrorHandler.js';

jest.mock('../../../../shared/services/chrome/chromeAPIErrorHandler.js', () => ({
  ChromeAPIErrorHandler: { sendMessageWithRetry: jest.fn() },
}));

function renderWithProvider(ui) {
  return render(<MantineProvider>{ui}</MantineProvider>);
}

describe('CompoundProblemsList', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    ChromeAPIErrorHandler.sendMessageWithRetry.mockResolvedValue({ result: {} });
  });

  it('renders against real bundled data with a non-zero count', async () => {
    renderWithProvider(<CompoundProblemsList />);
    // Real compound problem, present regardless of search/filter state.
    expect(screen.getByText('Add Two Numbers')).toBeInTheDocument();
    await waitFor(() => expect(ChromeAPIErrorHandler.sendMessageWithRetry).toHaveBeenCalled());
  });

  it('typing in search narrows results to a single matching problem', async () => {
    renderWithProvider(<CompoundProblemsList />);

    fireEvent.change(screen.getByPlaceholderText('Search problems...'), { target: { value: 'Add Two Numbers' } });

    expect(screen.getByText('Add Two Numbers')).toBeInTheDocument();
    expect(screen.queryByText('Two Sum')).not.toBeInTheDocument();
    await waitFor(() => expect(ChromeAPIErrorHandler.sendMessageWithRetry).toHaveBeenCalled());
  });

  it('the "DS chain" chip filters out technique-only chain problems', async () => {
    renderWithProvider(<CompoundProblemsList />);

    // Narrow via search first so we're asserting against a small, known set.
    fireEvent.change(screen.getByPlaceholderText('Search problems...'), { target: { value: 'Add Two Numbers' } });
    expect(screen.getByText('Add Two Numbers')).toBeInTheDocument();

    // Add Two Numbers is a technique-only chain (ds: ['linked list']), so the DS-chain filter should exclude it.
    fireEvent.click(screen.getByText('DS chain'));
    expect(screen.queryByText('Add Two Numbers')).not.toBeInTheDocument();
    await waitFor(() => expect(ChromeAPIErrorHandler.sendMessageWithRetry).toHaveBeenCalled());
  });

  it('shows the "Showing X of Y" hint once results exceed the row cap', async () => {
    const total = getCompoundProblems().length;
    renderWithProvider(<CompoundProblemsList />);

    if (total > 100) {
      expect(screen.getByText(new RegExp(`Showing 100 of ${total}`))).toBeInTheDocument();
    } else {
      expect(screen.queryByText(/Showing \d+ of \d+/)).not.toBeInTheDocument();
    }
    await waitFor(() => expect(ChromeAPIErrorHandler.sendMessageWithRetry).toHaveBeenCalled());
  });

  it('shows a Solved badge for a problem solved at least once', async () => {
    const compound = getCompoundProblems();
    const addTwoNumbers = compound.find((p) => p.title === 'Add Two Numbers');
    ChromeAPIErrorHandler.sendMessageWithRetry.mockResolvedValue({
      result: { [String(addTwoNumbers.id)]: true },
    });

    renderWithProvider(<CompoundProblemsList />);
    fireEvent.change(screen.getByPlaceholderText('Search problems...'), { target: { value: 'Add Two Numbers' } });

    await waitFor(() => expect(screen.getByText('Solved')).toBeInTheDocument());
  });

  it('shows an Attempted (not Solved) badge for a problem attempted but never solved', async () => {
    const compound = getCompoundProblems();
    const addTwoNumbers = compound.find((p) => p.title === 'Add Two Numbers');
    ChromeAPIErrorHandler.sendMessageWithRetry.mockResolvedValue({
      result: { [String(addTwoNumbers.id)]: false },
    });

    renderWithProvider(<CompoundProblemsList />);
    fireEvent.change(screen.getByPlaceholderText('Search problems...'), { target: { value: 'Add Two Numbers' } });

    await waitFor(() => expect(screen.getByText('Attempted')).toBeInTheDocument());
    expect(screen.queryByText('Solved')).not.toBeInTheDocument();
  });

  it('never shows an attempted badge for a problem with no attempt history', async () => {
    ChromeAPIErrorHandler.sendMessageWithRetry.mockResolvedValue({ result: {} });

    renderWithProvider(<CompoundProblemsList />);
    fireEvent.change(screen.getByPlaceholderText('Search problems...'), { target: { value: 'Add Two Numbers' } });

    await waitFor(() => expect(screen.getByText('Add Two Numbers')).toBeInTheDocument());
    expect(screen.queryByText('Solved')).not.toBeInTheDocument();
    expect(screen.queryByText('Attempted')).not.toBeInTheDocument();
  });

  it('"Show only attempted problems" checkbox appears once status loads and narrows the list to attempted problems only', async () => {
    const compound = getCompoundProblems();
    const addTwoNumbers = compound.find((p) => p.title === 'Add Two Numbers');
    const other = compound.find((p) => p.id !== addTwoNumbers.id);
    ChromeAPIErrorHandler.sendMessageWithRetry.mockResolvedValue({
      result: { [String(addTwoNumbers.id)]: false },
    });

    renderWithProvider(<CompoundProblemsList />);

    const checkbox = await screen.findByLabelText('Show only attempted problems (1)');
    expect(screen.getByText(other.title)).toBeInTheDocument();

    fireEvent.click(checkbox);

    expect(screen.getByText('Add Two Numbers')).toBeInTheDocument();
    expect(screen.queryByText(other.title)).not.toBeInTheDocument();
  });

  it('never shows the "Show only attempted problems" checkbox when nothing has been attempted', async () => {
    ChromeAPIErrorHandler.sendMessageWithRetry.mockResolvedValue({ result: {} });

    renderWithProvider(<CompoundProblemsList />);

    await waitFor(() => expect(screen.getByText('Add Two Numbers')).toBeInTheDocument());
    expect(screen.queryByText(/Show only attempted problems/)).not.toBeInTheDocument();
  });
});
