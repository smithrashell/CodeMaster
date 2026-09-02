import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { ActiveCellsOverviewCard } from '../ActiveCellsOverviewCard.jsx';
import { useCellTraversalState, useCellTraversalLifecycle } from '../../cells/cellTraversalHelpers.js';

jest.mock('../../cells/cellTraversalHelpers.js', () => ({
  ...jest.requireActual('../../cells/cellTraversalHelpers.js'),
  useCellTraversalState: jest.fn(),
  useCellTraversalLifecycle: jest.fn(),
}));

jest.mock('../../cells/CellAttemptLog.jsx', () => ({
  CellAttemptLog: () => <div data-testid="attempt-log" />,
}));

const TestWrapper = ({ children }) => <MantineProvider>{children}</MantineProvider>;

function gate(ok, value, required, applicable = true) {
  return { ok, value, required, applicable };
}

const nodeGates = {
  array: { mastered: false, nodeType: 'ds', gates: { volume: gate(false, 12, 42), unique: gate(false, 8, 30), accuracy: gate(false, 0.55, 0.7), breadth: gate(false, 2, 5) } },
  'two pointers': { mastered: true, nodeType: 'technique', gates: { volume: gate(true, 15, 15), unique: gate(true, 15, 15), accuracy: gate(true, 0.9, 0.7), breadth: gate(true, 2, 2) } },
};

function mockState({ activeCells, loading = false, error = null } = {}) {
  useCellTraversalState.mockReturnValue({
    traversalState: activeCells ? { activeCells, nodeGates } : null,
    loading,
    error,
  });
  useCellTraversalLifecycle.mockReturnValue(undefined);
}

describe('ActiveCellsOverviewCard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('shows a loader while loading', () => {
    mockState({ loading: true });
    const { container } = render(<TestWrapper><ActiveCellsOverviewCard /></TestWrapper>);
    expect(container.querySelector('.mantine-Loader-root')).toBeInTheDocument();
  });

  it('shows the error message on failure', () => {
    mockState({ error: 'boom' });
    render(<TestWrapper><ActiveCellsOverviewCard /></TestWrapper>);
    expect(screen.getByText('boom')).toBeInTheDocument();
  });

  it('shows the empty state when there is no active session focus', () => {
    mockState({ activeCells: [] });
    render(<TestWrapper><ActiveCellsOverviewCard /></TestWrapper>);
    expect(screen.getByText('No active session focus')).toBeInTheDocument();
  });

  it('renders one individual card per DS/technique node, each with its type marker', () => {
    mockState({
      activeCells: [{ cellStats: { primary_ds: 'array', primary_technique: 'two pointers' } }],
    });
    render(<TestWrapper><ActiveCellsOverviewCard /></TestWrapper>);

    expect(screen.getByText('Array')).toBeInTheDocument();
    expect(screen.getByText('Data Structure')).toBeInTheDocument();
    expect(screen.getByText('Two Pointers')).toBeInTheDocument();
    expect(screen.getByText('Technique')).toBeInTheDocument();
  });

  it('renders a single card for a direct-use cell, with no phantom "none" card', () => {
    mockState({
      activeCells: [{ cellStats: { primary_ds: 'array', primary_technique: 'none' } }],
    });
    render(<TestWrapper><ActiveCellsOverviewCard /></TestWrapper>);

    expect(screen.getByText('Array')).toBeInTheDocument();
    expect(screen.queryByText('Direct')).not.toBeInTheDocument();
    expect(screen.queryByText('Technique')).not.toBeInTheDocument();
  });

  it('shows how far along each node is, and what is blocking it, without a click', () => {
    mockState({
      activeCells: [{ cellStats: { primary_ds: 'array', primary_technique: 'none' } }],
    });
    render(<TestWrapper><ActiveCellsOverviewCard /></TestWrapper>);

    expect(screen.getByText('0 of 4 gates')).toBeInTheDocument();
    // Volume is the widest gap of the four, so it is the gate worth metering.
    expect(screen.getByText('Volume')).toBeInTheDocument();
    expect(screen.getByText('12 / 42')).toBeInTheDocument();
    expect(screen.getByText('30 attempts to go')).toBeInTheDocument();
  });

  it('expands a card to show its attempt log on click', () => {
    mockState({
      activeCells: [{ cellStats: { primary_ds: 'array', primary_technique: 'two pointers' } }],
    });
    render(<TestWrapper><ActiveCellsOverviewCard /></TestWrapper>);

    expect(screen.queryByTestId('attempt-log')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Array'));
    expect(screen.getByTestId('attempt-log')).toBeInTheDocument();
  });
});
