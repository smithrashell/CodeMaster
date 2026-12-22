/**
 * resolveAutoSessionType: a locked Full Interview is never offered, whether by
 * the manual banner or by the cadence.
 */

jest.mock('../../../shared/services/storage/storageService.js', () => ({
  StorageService: { getSettings: jest.fn() },
}));
jest.mock('../../../shared/services/session/sessionService.js', () => ({
  SessionService: { resumeSession: jest.fn().mockResolvedValue(null) },
}));
jest.mock('../../../shared/services/session/interviewService.js', () => ({
  InterviewService: { isModeAllowed: jest.fn() },
}));
jest.mock('../../../shared/services/session/sessionInterviewHelpers.js', () => ({
  shouldCreateInterviewSession: jest.fn(),
}));

import { resolveAutoSessionType } from '../sessionTypeResolver.js';
import { StorageService } from '../../../shared/services/storage/storageService.js';
import { InterviewService } from '../../../shared/services/session/interviewService.js';
import { shouldCreateInterviewSession } from '../../../shared/services/session/sessionInterviewHelpers.js';

describe('resolveAutoSessionType', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => console.log.mockRestore());

  it('returns standard when interview mode is disabled, without checking readiness', async () => {
    StorageService.getSettings.mockResolvedValue({ interviewMode: 'disabled' });

    expect(await resolveAutoSessionType()).toEqual({ sessionType: 'standard' });
    expect(InterviewService.isModeAllowed).not.toHaveBeenCalled();
  });

  it('offers no banner and creates no interview while full-interview is locked (manual)', async () => {
    StorageService.getSettings.mockResolvedValue({ interviewMode: 'full-interview', interviewFrequency: 'manual' });
    InterviewService.isModeAllowed.mockResolvedValue({ allowed: false, reasoning: 'locked' });

    expect(await resolveAutoSessionType()).toEqual({ sessionType: 'standard' });
  });

  it('does not run the cadence while full-interview is locked (weekly)', async () => {
    StorageService.getSettings.mockResolvedValue({ interviewMode: 'full-interview', interviewFrequency: 'weekly' });
    InterviewService.isModeAllowed.mockResolvedValue({ allowed: false, reasoning: 'locked' });

    expect(await resolveAutoSessionType()).toEqual({ sessionType: 'standard' });
    expect(shouldCreateInterviewSession).not.toHaveBeenCalled();
  });

  it('offers the banner for an unlocked mode on the manual cadence', async () => {
    StorageService.getSettings.mockResolvedValue({ interviewMode: 'full-interview', interviewFrequency: 'manual' });
    InterviewService.isModeAllowed.mockResolvedValue({ allowed: true, reasoning: null });

    expect(await resolveAutoSessionType()).toEqual({ sessionType: 'standard', showBanner: true });
  });

  it('creates the interview when the cadence says it is due and the mode is unlocked', async () => {
    StorageService.getSettings.mockResolvedValue({ interviewMode: 'interview-like', interviewFrequency: 'weekly' });
    InterviewService.isModeAllowed.mockResolvedValue({ allowed: true, reasoning: null });
    shouldCreateInterviewSession.mockResolvedValue(true);

    expect(await resolveAutoSessionType()).toEqual({ sessionType: 'interview-like' });
  });
});
