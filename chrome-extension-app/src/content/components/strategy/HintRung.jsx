import React from 'react';
// Native HTML/CSS rather than Mantine — content scripts render outside the app's provider.

/**
 * One revealed rung of the hint ladder. The `approach` rung is the full
 * spoiler, so it is the only one marked as such.
 */
export const HintRung = ({ rung, totalRungs, themeColors }) => {
  if (!rung) return null;

  const isSpoiler = rung.kind === 'approach';

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '6px',
        borderRadius: '8px',
        border: `1px solid ${isSpoiler ? themeColors.text : themeColors.containerBorder}`,
        borderLeftWidth: '3px',
        padding: '10px 12px',
        background: themeColors.expandedBg
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
        <span
          style={{
            fontSize: '10px',
            fontWeight: '700',
            letterSpacing: '0.5px',
            textTransform: 'uppercase',
            color: themeColors.text,
            opacity: 0.65
          }}
        >
          {rung.level} of {totalRungs} · {rung.label}
        </span>
      </div>

      <div
        style={{
          fontSize: '14px',
          color: themeColors.text,
          lineHeight: 1.5,
          whiteSpace: 'pre-wrap'
        }}
      >
        {rung.text}
      </div>

      {rung.nodes?.length > 0 && (
        <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', marginTop: '2px' }}>
          {rung.nodes.map((node) => (
            <span
              key={node}
              style={{
                fontSize: '11px',
                padding: '2px 6px',
                borderRadius: '4px',
                border: `1px solid ${themeColors.containerBorder}`,
                color: themeColors.text,
                opacity: 0.85,
                background: 'transparent'
              }}
            >
              {node}
            </span>
          ))}
        </div>
      )}
    </div>
  );
};

export default HintRung;
