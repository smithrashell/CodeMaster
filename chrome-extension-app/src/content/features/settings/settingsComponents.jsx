/**
 * Settings Components - UI Components for Settings Page
 */

import { useState, useEffect } from "react";
import Button from '../../components/ui/Button.jsx';
import Tooltip from '../../components/ui/Tooltip.jsx';
import SegmentedControl from '../../components/ui/SegmentedControl.jsx';
import Switch from '../../components/ui/Switch.jsx';
import { IconTrophy, IconInfoCircle, IconClock } from "@tabler/icons-react";
import { component, debug } from "../../../shared/utils/logging/logger.js";
import { isFullInterviewLocked } from "../../../shared/hooks/useInterviewReadiness";

// Interview Mode Controls Component
export function InterviewModeControls({ settings, updateSettings, interviewReadiness }) {
  component("InterviewModeControls", "🎯 Rendering with data", {
    hasSettings: !!settings,
    interviewMode: settings?.interviewMode,
    readiness: interviewReadiness
  });

  const getInterviewModeData = () => [
    { label: "Disabled", value: "disabled", description: "Standard learning sessions with full support" },
    { label: "Interview-Like", value: "interview-like", disabled: false, description: "Limited hints, mild time pressure" },
{ label: "Full Interview", value: "full-interview", disabled: isFullInterviewLocked(interviewReadiness), description: "No hints, strict timing, realistic conditions" }
  ];

  const currentMode = settings?.interviewMode || "disabled";
  const currentModeData = getInterviewModeData().find(mode => mode.value === currentMode);

  if (!settings) {
    return <InterviewModeLoadingState />;
  }

  return (
    <div id="tour-settings-interview" className="cm-form-group">
      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '6px', fontSize: '14px', fontWeight: '500' }}>
        <IconTrophy size={14} />
        Interview Mode
        <Tooltip label="Interview practice modes to test skill transfer under pressure" withArrow position="top" classNames={{ tooltip: 'cm-force-tooltip-visible' }}>
          <IconInfoCircle size={12} style={{ cursor: "help", opacity: 0.7 }} />
        </Tooltip>
      </div>

      <SegmentedControl
        value={currentMode}
        onChange={(value) => {
          component("InterviewModeControls", "🎯 Interview mode change", { value });
          const updatedSettings = { ...settings, interviewMode: value };
          debug("🎯 Updated settings", updatedSettings);
          updateSettings(updatedSettings);
        }}
        data={getInterviewModeData().map(item => ({
          ...item,
          label: item.value === "disabled" ? "Disabled" : item.value === "interview-like" ? "Practice" : "Interview"
        }))}
        size="xs"
        style={{ width: '100%', cursor: 'pointer' }}
      />

      {currentModeData && currentMode !== "disabled" && (
        <div style={{ fontSize: '11px', color: 'var(--cm-text-secondary)', marginTop: '6px', display: 'flex', alignItems: 'center', minHeight: '16px' }}>
          <IconClock size={12} style={{ marginRight: '6px', flexShrink: 0, color: 'var(--cm-text-secondary)' }} />
          <span style={{ color: 'var(--cm-text-secondary)' }}>
            {currentMode === "interview-like" ? "Limited hints, mild pressure" : currentMode === "full-interview" ? "No hints, strict timing" : currentModeData.description}
          </span>
        </div>
      )}

      {isFullInterviewLocked(interviewReadiness) && (
        <div style={{ fontSize: '11px', color: 'var(--cm-text)', marginTop: '6px', padding: '6px 8px', background: 'var(--cm-bg-secondary)', border: '1px solid var(--cm-border)', borderRadius: '4px' }}>
          🔒 Full Interview is locked. {interviewReadiness?.reasoning}
          {currentMode === "full-interview" && " Sessions run in standard mode until it unlocks."}
        </div>
      )}

      {currentMode !== "disabled" && (
        <div style={{ fontSize: '11px', color: 'var(--cm-text)', marginTop: '6px', padding: '6px 8px', background: 'var(--cm-bg-secondary)', border: '1px solid var(--cm-border)', borderRadius: '4px' }}>
          🎯 Applies to next session
        </div>
      )}

      {currentMode !== "disabled" && (
        <InterviewFrequencyControls
          settings={settings}
          updateSettings={updateSettings}
          interviewReadiness={interviewReadiness}
        />
      )}
    </div>
  );
}

// Helper component for loading state
export const InterviewModeLoadingState = () => (
  <div className="cm-form-group">
    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '6px', fontSize: '14px', fontWeight: '500' }}>
      <IconTrophy size={14} />
      Interview Mode
      <Tooltip label="Loading interview settings..." withArrow position="top" classNames={{ tooltip: 'cm-force-tooltip-visible' }}>
        <IconInfoCircle size={12} style={{ cursor: "help", opacity: 0.7 }} />
      </Tooltip>
    </div>
    <div style={{ padding: '8px', background: '#f8f9fa', borderRadius: '4px', fontSize: '12px', color: 'var(--cm-text)' }}>⏳ Loading...</div>
  </div>
);

// Helper component for interview frequency controls
export const InterviewFrequencyControls = ({ settings, updateSettings, interviewReadiness }) => (
  <>
    <div style={{ marginTop: '12px', paddingTop: '8px', borderTop: '1px solid #e0e0e0' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '6px', fontSize: '13px', fontWeight: '500' }}>
        📅 Interview Frequency
        <Tooltip label="When should interview sessions be automatically suggested?" withArrow position="top" classNames={{ tooltip: 'cm-force-tooltip-visible' }}>
          <IconInfoCircle size={12} style={{ cursor: "help", opacity: 0.7 }} />
        </Tooltip>
      </div>

      <SegmentedControl
        value={settings?.interviewFrequency || "manual"}
        onChange={(value) => {
          component("InterviewModeControls", "🎯 Interview frequency change", { value });
          const updatedSettings = { ...settings, interviewFrequency: value };
          debug("🎯 Updated settings", updatedSettings);
          updateSettings(updatedSettings);
        }}
        data={[
          { label: "Manual", value: "manual", description: "You decide when" },
          { label: "Weekly", value: "weekly", description: "Auto-suggest weekly" },
          { label: "Level Up", value: "level-up", description: "On new cell mastery" }
        ]}
        size="xs"
        style={{ width: '100%', cursor: 'pointer' }}
      />

      <div style={{ fontSize: '10px', color: 'var(--cm-text)', marginTop: '4px' }}>
        {settings?.interviewFrequency === "manual" && "Interview sessions available on demand"}
        {settings?.interviewFrequency === "weekly" && "An interview session is suggested once 7 days pass without one"}
        {settings?.interviewFrequency === "level-up" && "An interview session is suggested each time you master a new DS×technique cell"}
      </div>
    </div>

    {settings?.interviewFrequency === "level-up" && (
      <ReadinessThresholdControl
        settings={settings}
        updateSettings={updateSettings}
        interviewReadiness={interviewReadiness}
      />
    )}
  </>
);

/**
 * Readiness Threshold Control.
 *
 * The bar it sets is paired with the current values behind it — a lone
 * "unlocks at 85%" said nothing about how close you actually are, and the
 * percentage was never wired to anything at all until interviewService started
 * reading interviewReadinessThreshold. Floor is 70%, Interview-Like's own bar,
 * which the service clamps to anyway.
 */
const ReadinessThresholdControl = ({ settings, updateSettings, interviewReadiness }) => {
  const threshold = settings?.interviewReadinessThreshold || 0.8;
  const thresholdPct = Math.round(threshold * 100);
  const metrics = interviewReadiness?.metrics;
  const required = metrics?.masteredCellsRequired ?? 2;
  const asPct = (value) => (Number.isFinite(value) ? Math.round(value * 100) : "—");

  return (
    <div style={{ marginTop: '12px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '6px', fontSize: '13px', fontWeight: '500' }}>
        🎯 Readiness Threshold
        <Tooltip label="How strict the unlock for Full Interview mode is. Applies to recent accuracy and transfer readiness; Interview-Like keeps its own fixed bar." withArrow position="top" styles={{ tooltip: { zIndex: 9700, fontSize: '11px' } }}>
          <IconInfoCircle size={12} style={{ cursor: "help", opacity: 0.7 }} />
        </Tooltip>
      </div>

      <div style={{ padding: '8px', background: 'var(--cm-bg-secondary)', borderRadius: '4px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
          <span style={{ fontSize: '11px', color: 'var(--cm-text)' }}>Unlock earlier</span>
          <span style={{ fontSize: '12px', fontWeight: '500' }}>{thresholdPct}%</span>
          <span style={{ fontSize: '11px', color: 'var(--cm-text)' }}>Strictest</span>
        </div>

        <input
          type="range"
          min="0.7"
          max="1.0"
          step="0.05"
          value={threshold}
          onChange={(e) => updateSettings({ ...settings, interviewReadinessThreshold: parseFloat(e.target.value) })}
          style={{ width: '100%', height: '4px', borderRadius: '2px', background: '#ddd', outline: 'none', cursor: 'pointer' }}
        />

        <div style={{ fontSize: '10px', color: 'var(--cm-text)', marginTop: '6px' }}>
          Full Interview unlocks at {thresholdPct}% recent accuracy and {thresholdPct}% transfer readiness,
          with at least {required} mastered DS×technique cells.
        </div>

        {metrics && (
          <div style={{ fontSize: '10px', color: 'var(--cm-text-secondary)', marginTop: '4px' }}>
            Now: {asPct(metrics.accuracy)}% accuracy · {asPct(metrics.transferReadinessScore)}% transfer ·{' '}
            {metrics.masteredCellCount ?? 0} of {required} mastered cells
          </div>
        )}
      </div>
    </div>
  );
};

// Learning Progress Display Component
export const LearningProgressDisplay = ({ learningStatus }) => {
  const daysNeeded = Math.max(0, 14 - (learningStatus.dataSpanDays || 0));
  const progressPercentage = learningStatus.learningPhase ? Math.max(0, (learningStatus.dataSpanDays || 0) / 14 * 100) : 100;

  return (
    <div style={{ marginBottom: '10px', padding: '8px 12px', backgroundColor: 'var(--cm-bg-secondary)', borderRadius: '6px', border: '1px solid var(--cm-border)', fontSize: '12px' }}>
      <div style={{ display: 'flex', alignItems: 'center', marginBottom: '4px' }}>
        <span style={{ marginRight: '6px' }}>🧠</span>
        <span style={{ fontWeight: '500', color: 'var(--cm-text)' }}>
          {learningStatus.learningPhase ? 'Learning your habits...' : 'Habits learned!'}
        </span>
      </div>
      <div style={{ color: 'var(--cm-text-secondary)' }}>
        {learningStatus.learningPhase ? `Practice for ${daysNeeded} more days for personalized reminders` : 'Personalized reminders are now available'}
        <div style={{ width: '100%', height: '4px', backgroundColor: 'var(--cm-bg-tertiary)', borderRadius: '2px', marginTop: '4px', overflow: 'hidden' }}>
          <div style={{ width: `${progressPercentage}%`, height: '100%', backgroundColor: 'var(--cm-primary, #228be6)', transition: 'width 0.3s ease' }} />
        </div>
      </div>
    </div>
  );
};

// Unstyled, these render with Chrome's own dark form-control palette whenever
// the host LeetCode page is in dark mode (its cascade reaches injected content
// script DOM) -- a gray-filled box even though the extension's own theme is
// light. `colorScheme: 'light'` pins them to Chrome's light-mode checkbox
// rendering (white box) regardless of the page around them; accentColor swaps
// the checked-state fill from Chrome's default blue to the app's own.
const reminderCheckboxStyle = {
  marginRight: '8px',
  colorScheme: 'light',
  accentColor: 'var(--cm-active-blue)'
};

// Reminder Type Checkboxes Component
export const ReminderTypeCheckboxes = ({ settings, handleReminderTypeChange }) => (
  <div style={{ marginTop: '12px', marginLeft: '8px' }}>
    <div style={{ display: 'block', fontSize: '13px', fontWeight: '500', color: 'var(--cm-text)', marginBottom: '8px' }}>
      Reminder Types
    </div>

    <div style={{ display: 'flex', alignItems: 'center', marginBottom: '8px' }}>
      <input type="checkbox" id="streakAlerts" checked={settings.reminder?.streakAlerts || false} onChange={(e) => handleReminderTypeChange('streakAlerts', e.target.checked)} style={reminderCheckboxStyle} />
      <label htmlFor="streakAlerts" style={{ fontSize: '12px', color: 'var(--cm-text)' }}>🔥 Streak alerts (protect practice streaks)</label>
    </div>

    <div style={{ display: 'flex', alignItems: 'center', marginBottom: '8px' }}>
      <input type="checkbox" id="cadenceNudges" checked={settings.reminder?.cadenceNudges || false} onChange={(e) => handleReminderTypeChange('cadenceNudges', e.target.checked)} style={reminderCheckboxStyle} />
      <label htmlFor="cadenceNudges" style={{ fontSize: '12px', color: 'var(--cm-text)' }}>📅 Cadence reminders (based on your practice rhythm)</label>
    </div>

    <div style={{ display: 'flex', alignItems: 'center', marginBottom: '8px' }}>
      <input type="checkbox" id="weeklyGoals" checked={settings.reminder?.weeklyGoals || false} onChange={(e) => handleReminderTypeChange('weeklyGoals', e.target.checked)} style={reminderCheckboxStyle} />
      <label htmlFor="weeklyGoals" style={{ fontSize: '12px', color: 'var(--cm-text)' }}>🎯 Weekly goal notifications (mid-week & weekend check-ins)</label>
    </div>

    <div style={{ display: 'flex', alignItems: 'center' }}>
      <input type="checkbox" id="reEngagement" checked={settings.reminder?.reEngagement || false} onChange={(e) => handleReminderTypeChange('reEngagement', e.target.checked)} style={reminderCheckboxStyle} />
      <label htmlFor="reEngagement" style={{ fontSize: '12px', color: 'var(--cm-text)' }}>👋 Re-engagement prompts (gentle return after breaks)</label>
    </div>
  </div>
);

// Custom Reminders Component
export const RemindersSection = ({ settings, setSettings }) => {
  const [learningStatus, setLearningStatus] = useState({ totalSessions: 0, learningPhase: true, dataSpanDays: 0, loading: true });

  useEffect(() => {
    fetchLearningStatus();
  }, []);

  const fetchLearningStatus = () => {
    try {
      if (typeof chrome !== "undefined" && chrome.runtime) {
        chrome.runtime.sendMessage({ type: "getLearningStatus" }, (response) => {
          if (response && !chrome.runtime.lastError) {
            setLearningStatus({ totalSessions: response.totalSessions || 0, learningPhase: response.learningPhase ?? true, dataSpanDays: response.dataSpanDays || 0, loading: false });
          } else {
            setLearningStatus({ totalSessions: 0, learningPhase: true, dataSpanDays: 0, loading: false });
          }
        });
      } else {
        setLearningStatus({ totalSessions: 0, learningPhase: true, dataSpanDays: 0, loading: false });
      }
    } catch (error) {
      console.warn("Error fetching learning status:", error);
      setLearningStatus({ totalSessions: 0, learningPhase: true, dataSpanDays: 0, loading: false });
    }
  };

  const handleToggle = () => {
    setSettings(prev => ({ ...prev, reminder: { ...prev.reminder, enabled: !prev.reminder?.enabled } }));
  };

  const handleReminderTypeChange = (reminderType, value) => {
    setSettings(prev => ({ ...prev, reminder: { ...prev.reminder, [reminderType]: value } }));
  };

  return (
    <div id="tour-settings-reminders" className="cm-form-group">
      <div style={{ fontSize: '14px', fontWeight: '500', marginBottom: '8px', color: 'var(--cm-text)' }}>Reminders</div>
      <LearningProgressDisplay learningStatus={learningStatus} />
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', margin: '5px' }}>
        <Switch checked={settings.reminder?.enabled || false} onChange={handleToggle} size="md" disabled={learningStatus.learningPhase && !learningStatus.loading} />
      </div>
      {settings.reminder?.enabled && !learningStatus.learningPhase && (
        <ReminderTypeCheckboxes settings={settings} handleReminderTypeChange={handleReminderTypeChange} />
      )}
    </div>
  );
};

// Save Button Component
export const SaveSettingsButton = ({ workingSettings, handleSave }) => (
  <Button
    id="save-settings-button"
    onClick={() => handleSave(workingSettings)}
    size="lg"
    style={{ width: '100%', padding: '12px 24px', backgroundColor: 'var(--cm-primary, #228be6)', fontSize: '16px', fontWeight: '600', marginTop: '16px', transition: 'all 0.2s ease' }}
    onMouseOver={(e) => { e.target.style.backgroundColor = 'var(--cm-primary-hover, #1971c2)'; e.target.style.transform = 'translateY(-1px)'; }}
    onMouseOut={(e) => { e.target.style.backgroundColor = 'var(--cm-primary, #228be6)'; e.target.style.transform = 'translateY(0px)'; }}
    onFocus={(e) => { e.target.style.backgroundColor = 'var(--cm-primary-hover, #1971c2)'; }}
    onBlur={(e) => { e.target.style.backgroundColor = 'var(--cm-primary, #228be6)'; }}
  >
    Save Settings
  </Button>
);

// Component for debug/loading state information
export const LoadingDebugInfo = ({ settings, _loading, _error }) => {
  if (settings) return null;
  return (
    <div style={{ padding: '8px', background: '#fff3cd', border: '1px solid #ffeaa7', borderRadius: '4px', marginBottom: '8px' }}>
      <div style={{ fontSize: '11px', color: 'var(--cm-text)' }}>⚠️ Settings loading: {_loading ? 'Loading...' : _error ? 'Error' : 'Using defaults'}</div>
    </div>
  );
};

// Component for session controls
export const SessionControls = ({ workingSettings, setSettings, maxNewProblems }) => {
  if (workingSettings.adaptive) return null;

  return (
    <>
      <div className="cm-form-group">
        <div style={{ fontSize: '14px', fontWeight: '500', marginBottom: '8px', color: 'var(--cm-text)' }}>Session Length: {workingSettings.sessionLength} problems</div>
        <input type="range" min="3" max="12" value={workingSettings.sessionLength} onChange={(e) => setSettings({ ...workingSettings, sessionLength: parseInt(e.target.value) })} style={{ width: '100%', height: '4px', borderRadius: '2px', outline: 'none', cursor: 'pointer' }} />
      </div>

      <div className="cm-form-group">
        <div style={{ fontSize: '14px', fontWeight: '500', marginBottom: '8px', color: 'var(--cm-text)' }}>
          New Problems Per Session: {workingSettings.numberofNewProblemsPerSession === 'auto' ? 'Automatic' : Math.min(workingSettings.numberofNewProblemsPerSession || 1, Math.min(maxNewProblems, workingSettings.sessionLength || 8))}
          {workingSettings.numberofNewProblemsPerSession !== 'auto' && maxNewProblems < (workingSettings.sessionLength || 8) && <span style={{ fontSize: '11px', color: 'var(--cm-text-secondary)', marginLeft: '8px' }}>(Max {maxNewProblems} during onboarding)</span>}
        </div>
        {workingSettings.numberofNewProblemsPerSession === 'auto' ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span style={{ fontSize: '12px', color: 'var(--cm-text-secondary)' }}>Open slots filled with new problems automatically</span>
            <button onClick={() => setSettings({ ...workingSettings, numberofNewProblemsPerSession: 2 })} style={{ fontSize: '11px', color: 'var(--cm-primary, #228be6)', background: 'none', border: 'none', cursor: 'pointer', textDecoration: 'underline' }}>Set manually</button>
          </div>
        ) : (
          <>
            <input type="range" min="1" max={Math.min(maxNewProblems, workingSettings.sessionLength || 8)} value={Math.min(workingSettings.numberofNewProblemsPerSession || 1, Math.min(maxNewProblems, workingSettings.sessionLength || 8))} onChange={(e) => { const newValue = parseInt(e.target.value); setSettings({ ...workingSettings, numberofNewProblemsPerSession: Math.min(newValue, workingSettings.sessionLength || 8) }); }} style={{ width: '100%', height: '4px', borderRadius: '2px', outline: 'none', cursor: 'pointer' }} />
            <button onClick={() => setSettings({ ...workingSettings, numberofNewProblemsPerSession: 'auto' })} style={{ fontSize: '11px', color: 'var(--cm-primary, #228be6)', background: 'none', border: 'none', cursor: 'pointer', textDecoration: 'underline', marginTop: '4px' }}>Switch to Automatic</button>
          </>
        )}
      </div>
    </>
  );
};
