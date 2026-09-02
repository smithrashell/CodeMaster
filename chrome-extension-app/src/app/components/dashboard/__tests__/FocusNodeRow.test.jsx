import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { FocusNodeRow } from '../FocusNodeRow.jsx';

jest.mock('../../cells/CellAttemptLog.jsx', () => ({
  CellAttemptLog: () => <div data-testid="attempt-log" />,
}));

const TestWrapper = ({ children }) => <MantineProvider>{children}</MantineProvider>;

function gate(ok, value, required, applicable = true) {
  return { ok, value, required, applicable };
}

const mastered = {
  mastered: true,
  gates: {
    volume: gate(true, 25, 25),
    unique: gate(true, 15, 15),
    accuracy: gate(true, 0.9, 0.7),
    breadth: gate(true, 6, 6),
  },
};

const accuracyBlocked = {
  mastered: false,
  gates: {
    volume: gate(true, 44, 21),
    unique: gate(true, 15, 15),
    accuracy: gate(false, 0.65, 0.75),
    breadth: gate(true, 2, 2),
  },
};

describe('FocusNodeRow', () => {
  it('summarises a collapsed row as a gate tally plus the one blocking gate', () => {
    render(
      <TestWrapper>
        <FocusNodeRow nodeId="array" nodeType="ds" nodeGate={accuracyBlocked} isExpanded={false} onToggle={() => {}} />
      </TestWrapper>
    );

    expect(screen.getByText('3 of 4 gates')).toBeInTheDocument();
    // The blocker is named once and shown against its requirement, never as a bare percent.
    expect(screen.getByText('Accuracy')).toBeInTheDocument();
    expect(screen.getByText('65 / 75%')).toBeInTheDocument();
    expect(screen.getByText('10 pts to go')).toBeInTheDocument();
  });

  it('leaves the already-cleared gates out of the collapsed header', () => {
    render(
      <TestWrapper>
        <FocusNodeRow nodeId="array" nodeType="ds" nodeGate={accuracyBlocked} isExpanded={false} onToggle={() => {}} />
      </TestWrapper>
    );

    expect(screen.queryByText('Volume')).not.toBeInTheDocument();
    expect(screen.queryByText('44 / 21')).not.toBeInTheDocument();
    expect(screen.queryByText('Breadth')).not.toBeInTheDocument();
    expect(screen.queryByText('2 / 2')).not.toBeInTheDocument();
  });

  it('shows a mastered node as a full tally with no gate to close', () => {
    render(
      <TestWrapper>
        <FocusNodeRow nodeId="array" nodeType="ds" nodeGate={mastered} isExpanded={false} onToggle={() => {}} />
      </TestWrapper>
    );

    expect(screen.getByText('4 of 4 gates')).toBeInTheDocument();
    expect(screen.getByText('Mastered')).toBeInTheDocument();
    expect(screen.queryByText(/to go/)).not.toBeInTheDocument();
  });

  it('counts only the gates that apply to this node', () => {
    const noBreadth = {
      mastered: false,
      gates: {
        ...accuracyBlocked.gates,
        breadth: { ok: false, value: 0, required: 0, applicable: false },
      },
    };
    render(
      <TestWrapper>
        <FocusNodeRow nodeId="array" nodeType="ds" nodeGate={noBreadth} isExpanded={false} onToggle={() => {}} />
      </TestWrapper>
    );

    expect(screen.getByText('2 of 3 gates')).toBeInTheDocument();
  });

  it('always marks the axis, since DS and technique nodes are mixed in this list', () => {
    const { rerender } = render(
      <TestWrapper>
        <FocusNodeRow nodeId="array" nodeType="ds" nodeGate={mastered} isExpanded={false} onToggle={() => {}} />
      </TestWrapper>
    );
    expect(screen.getByText('Data Structure')).toBeInTheDocument();

    rerender(
      <TestWrapper>
        <FocusNodeRow nodeId="two pointers" nodeType="technique" nodeGate={mastered} isExpanded={false} onToggle={() => {}} />
      </TestWrapper>
    );
    expect(screen.getByText('Technique')).toBeInTheDocument();
  });

  it('calls onToggle when the row is clicked', () => {
    const onToggle = jest.fn();
    render(
      <TestWrapper>
        <FocusNodeRow nodeId="array" nodeType="ds" nodeGate={mastered} isExpanded={false} onToggle={onToggle} />
      </TestWrapper>
    );

    fireEvent.click(screen.getByText('Array'));
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('adds the breakdown and attempt log on expand without disturbing the header', () => {
    const { rerender } = render(
      <TestWrapper>
        <FocusNodeRow nodeId="array" nodeType="ds" nodeGate={accuracyBlocked} isExpanded={false} onToggle={() => {}} />
      </TestWrapper>
    );
    expect(screen.queryByTestId('attempt-log')).not.toBeInTheDocument();
    expect(screen.queryByText('4-gate breakdown')).not.toBeInTheDocument();

    rerender(
      <TestWrapper>
        <FocusNodeRow nodeId="array" nodeType="ds" nodeGate={accuracyBlocked} isExpanded onToggle={() => {}} />
      </TestWrapper>
    );
    expect(screen.getByTestId('attempt-log')).toBeInTheDocument();
    expect(screen.getByText('4-gate breakdown')).toBeInTheDocument();
    // The header is unchanged by expanding -- its summary is still exactly where it was.
    expect(screen.getByText('3 of 4 gates')).toBeInTheDocument();
    expect(screen.getByText('10 pts to go')).toBeInTheDocument();
  });
});
