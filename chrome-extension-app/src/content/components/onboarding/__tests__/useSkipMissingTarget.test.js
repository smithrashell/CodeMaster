import { renderHook } from '@testing-library/react';
import { useSkipMissingTarget, MISSING_TARGET_GRACE_MS } from '../PageSpecificTourHooks';

jest.mock('../../../../shared/utils/logging/logger.js', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

const step = (overrides = {}) => ({ id: 'new-badge', target: '.cm-new-tag', ...overrides });

describe('useSkipMissingTarget', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    document.body.innerHTML = '';
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('skips a step whose target never renders', () => {
    const onSkip = jest.fn();
    renderHook(() => useSkipMissingTarget(true, step(), onSkip));

    jest.advanceTimersByTime(MISSING_TARGET_GRACE_MS - 1);
    expect(onSkip).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(onSkip).toHaveBeenCalledTimes(1);
  });

  it('does not skip when the target is present', () => {
    document.body.innerHTML = '<span class="cm-new-tag">NEW</span>';
    const onSkip = jest.fn();
    renderHook(() => useSkipMissingTarget(true, step(), onSkip));

    jest.advanceTimersByTime(MISSING_TARGET_GRACE_MS * 2);
    expect(onSkip).not.toHaveBeenCalled();
  });

  it('waits for a target that appears within the grace period', () => {
    const onSkip = jest.fn();
    renderHook(() => useSkipMissingTarget(true, step(), onSkip));

    jest.advanceTimersByTime(MISSING_TARGET_GRACE_MS / 2);
    document.body.innerHTML = '<span class="cm-new-tag">NEW</span>';
    jest.advanceTimersByTime(MISSING_TARGET_GRACE_MS);
    expect(onSkip).not.toHaveBeenCalled();
  });

  it('ignores centered steps, menu-dependent steps, and a hidden tour', () => {
    const onSkip = jest.fn();
    renderHook(() => useSkipMissingTarget(true, step({ target: null }), onSkip));
    renderHook(() => useSkipMissingTarget(true, step({ requiresMenuOpen: true }), onSkip));
    renderHook(() => useSkipMissingTarget(false, step(), onSkip));

    jest.advanceTimersByTime(MISSING_TARGET_GRACE_MS * 2);
    expect(onSkip).not.toHaveBeenCalled();
  });

  it('cancels the pending skip when the step changes first', () => {
    const onSkip = jest.fn();
    const { rerender } = renderHook(
      ({ data }) => useSkipMissingTarget(true, data, onSkip),
      { initialProps: { data: step() } }
    );

    jest.advanceTimersByTime(MISSING_TARGET_GRACE_MS - 100);
    rerender({ data: step({ id: 'next', target: null }) });
    jest.advanceTimersByTime(MISSING_TARGET_GRACE_MS * 2);
    expect(onSkip).not.toHaveBeenCalled();
  });
});
