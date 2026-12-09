import React from 'react';
import HintRung from './HintRung.jsx';

const LockedRung = ({ rung, totalRungs, themeColors }) => (
  <div
    style={{
      display: 'flex',
      alignItems: 'center',
      gap: '8px',
      padding: '6px 12px',
      fontSize: '11px',
      color: themeColors.text,
      opacity: 0.4
    }}
  >
    <span style={{ fontWeight: '600', letterSpacing: '0.5px', textTransform: 'uppercase' }}>
      {rung.level} of {totalRungs} · {rung.label}
    </span>
  </div>
);

const RevealButton = ({ nextRung, totalRungs, themeColors, onReveal, disabled }) => (
  <button
    type="button"
    onClick={onReveal}
    disabled={disabled}
    style={{
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: '8px',
      width: '100%',
      padding: '10px 12px',
      borderRadius: '8px',
      border: `1px dashed ${themeColors.containerBorder}`,
      background: 'transparent',
      color: themeColors.text,
      cursor: disabled ? 'not-allowed' : 'pointer',
      opacity: disabled ? 0.5 : 1,
      fontSize: '13px',
      fontWeight: '500',
      textAlign: 'left'
    }}
  >
    <span>
      Reveal hint {nextRung.level} of {totalRungs}
      <span style={{ opacity: 0.65 }}> · {nextRung.label}</span>
    </span>
    <span aria-hidden="true">→</span>
  </button>
);

/**
 * HintLadder — the escalating rungs for one problem.
 *
 * Rungs unlock in order, so the panel only ever offers the next one; the rest
 * stay listed but locked, which shows how much is left without spending it.
 */
export const HintLadder = ({
  revealedRungs,
  nextRung,
  rungs,
  totalRungs,
  themeColors,
  canReveal,
  onReveal,
  source
}) => {
  const lockedRungs = nextRung ? rungs.slice(nextRung.level) : [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      {source === 'primer' && (
        <div
          style={{
            fontSize: '11px',
            color: themeColors.text,
            opacity: 0.6,
            lineHeight: 1.4
          }}
        >
          This problem isn&apos;t in the classified set, so these are the general
          cues for its topics rather than its actual solution.
        </div>
      )}

      {revealedRungs.map((rung) => (
        <HintRung
          key={`${rung.kind}-${rung.level}`}
          rung={rung}
          totalRungs={totalRungs}
          themeColors={themeColors}
        />
      ))}

      {nextRung && (
        <RevealButton
          nextRung={nextRung}
          totalRungs={totalRungs}
          themeColors={themeColors}
          onReveal={onReveal}
          disabled={!canReveal}
        />
      )}

      {lockedRungs.map((rung) => (
        <LockedRung
          key={`locked-${rung.kind}-${rung.level}`}
          rung={rung}
          totalRungs={totalRungs}
          themeColors={themeColors}
        />
      ))}

      {!nextRung && revealedRungs.length > 0 && (
        <div
          style={{
            fontSize: '11px',
            color: themeColors.text,
            opacity: 0.5,
            textAlign: 'center',
            padding: '4px'
          }}
        >
          All {totalRungs} hints revealed.
        </div>
      )}
    </div>
  );
};

export default HintLadder;
