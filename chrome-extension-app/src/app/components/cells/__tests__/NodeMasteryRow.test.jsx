import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { NodeMasteryRow } from '../NodeMasteryRow.jsx';

jest.mock('../CellAttemptLog.jsx', () => ({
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

describe('NodeMasteryRow', () => {
  it('renders the formatted node name and its bottleneck badge', () => {
    render(
      <TestWrapper>
        <NodeMasteryRow nodeId="two pointers" nodeType="technique" nodeGate={mastered} isExpanded={false} onToggle={() => {}} />
      </TestWrapper>
    );

    expect(screen.getByText('Two Pointers')).toBeInTheDocument();
    expect(screen.getByText('Mastered')).toBeInTheDocument();
  });

  it('calls onToggle when the row is clicked', () => {
    const onToggle = jest.fn();
    render(
      <TestWrapper>
        <NodeMasteryRow nodeId="array" nodeType="ds" nodeGate={mastered} isExpanded={false} onToggle={onToggle} />
      </TestWrapper>
    );

    fireEvent.click(screen.getByText('Array'));
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('shows the 4-gate breakdown only when expanded', () => {
    const { rerender } = render(
      <TestWrapper>
        <NodeMasteryRow nodeId="array" nodeType="ds" nodeGate={mastered} isExpanded={false} onToggle={() => {}} />
      </TestWrapper>
    );
    expect(screen.queryByText('4-gate breakdown')).not.toBeInTheDocument();

    rerender(
      <TestWrapper>
        <NodeMasteryRow nodeId="array" nodeType="ds" nodeGate={mastered} isExpanded onToggle={() => {}} />
      </TestWrapper>
    );
    expect(screen.getByText('4-gate breakdown')).toBeInTheDocument();
  });

  it('keeps the collapsed header sparse -- this page is a long scannable list, not a 1-2 row summary card', () => {
    render(
      <TestWrapper>
        <NodeMasteryRow nodeId="array" nodeType="ds" nodeGate={mastered} isExpanded={false} onToggle={() => {}} />
      </TestWrapper>
    );

    // The Overview card's denser blocker-first header (FocusNodeRow) must not leak back here.
    expect(screen.queryByText('Volume')).not.toBeInTheDocument();
    expect(screen.queryByText(/of 4 gates/)).not.toBeInTheDocument();
    // Nor its axis marker -- this page's tabs already separate DS from technique.
    expect(screen.queryByText('Data Structure')).not.toBeInTheDocument();
  });
});
