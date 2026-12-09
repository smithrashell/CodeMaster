import React, { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { usePreviousRoute } from "../../../shared/provider/PreviousRouteProvider.js";
import AccurateTimer from "../../../shared/utils/timing/AccurateTimer.js";
import ChromeAPIErrorHandler from "../../../shared/services/chrome/chromeAPIErrorHandler.js";

import { useForm } from "react-hook-form";
import { FormFields, GiveUpButton } from "./ProblemSubmissionFields.jsx";

/**
 * Get form configuration with default values
 */
const getFormConfig = (routeState) => ({
  defaultValues: {
    leetCodeID: routeState?.LeetCodeID || "",
    title: routeState?.title || "",
    timeSpent: routeState?.Time ? `${Math.round(routeState.Time)}` : "",
    success: "",
    difficulty: "",
    comments: "",
  },
});

/**
 * Get submit button styles
 */
const getSubmitButtonStyles = () => ({
  base: {
    width: '100%',
    maxWidth: '100%',
    padding: '8px 16px',
    boxSizing: 'border-box',
    backgroundColor: 'var(--cm-active-blue)',
    color: 'white',
    border: 'none',
    borderRadius: '6px',
    fontSize: '13px',
    fontWeight: '600',
    cursor: 'pointer',
    marginTop: '8px',
    transition: 'all 0.2s ease',
    boxShadow: '0 2px 4px rgba(37, 99, 235, 0.2)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '8px'
  },
  hover: {
    backgroundColor: 'var(--cm-active-blue-hover, #1d4ed8)',
    transform: 'translateY(-1px)',
    boxShadow: '0 4px 12px rgba(37, 99, 235, 0.3)'
  },
  normal: {
    backgroundColor: 'var(--cm-active-blue)',
    transform: 'translateY(0)',
    boxShadow: '0 2px 4px rgba(37, 99, 235, 0.2)'
  }
});

/**
 * Handle form submission logic with proper database completion wait
 */
const handleFormSubmission = async (data, routeState, navigate, setSubmitting) => {
  try {
    setSubmitting(true);
    
    // Convert time from minutes to seconds for consistent database storage
    const timeInMinutes = Number(data.timeSpent) || 0;
    const timeInSeconds = AccurateTimer.minutesToSeconds(timeInMinutes);

    const formData = {
      ...data,
      leetcode_id: data.leetCodeID, // Map form field to expected backend field
      timeSpent: timeInSeconds, // Store as seconds
      perceived_difficulty: Number(data.difficulty), // User's perceived difficulty as a number
      date: new Date(),
      address: window.location.href,
      id: null,
      success: data.success.trim().toLowerCase() === "true",
      tags: routeState?.Tags || [],

      // Enhanced time tracking from timer (if available)
      exceededRecommendedTime: routeState?.exceededRecommendedTime || false,
      overageTime: routeState?.overageTime || 0,
      ...(routeState?.exceededRecommendedTime ? { userIntent: routeState.userIntent } : {}),
      timeWarningLevel: routeState?.timeWarningLevel || 0,
    };

    console.log("📌 ProbSubmission data:", {
      originalTimeMinutes: timeInMinutes,
      timeInSeconds: timeInSeconds,
      formData,
    });

    // Use established Chrome messaging pattern and wait for completion
    await ChromeAPIErrorHandler.sendMessageWithRetry({
      type: "addProblem",
      contentScriptData: formData,
    });

    console.log("✅ Problem submission completed");

    // Add a small delay to ensure database commit completes
    // This allows the problem to be properly saved before navigation refresh
    await new Promise(resolve => setTimeout(resolve, 1000));

    // Notify navigation component to refresh problem status
    if (chrome?.runtime?.sendMessage) {
      chrome.runtime.sendMessage({ type: "problemSubmitted" });
    }

    // Navigate to stats page after successful submission
    navigate("/Probstat", { state: { ...data, submissionComplete: true } });
    
  } catch (error) {
    console.error("❌ Error submitting problem:", error);
    setSubmitting(false);
  }
};

const formStyles = { 
  pointerEvents: 'auto',
  padding: '2px',
  margin: '0',
  maxWidth: '100%',
  width: '100%',
  boxSizing: 'border-box',
  overflow: 'hidden'
};

/**
 * Submit Button component with loading state
 */
const SubmitButton = ({ isSubmitting }) => {
  const buttonStyles = getSubmitButtonStyles();
  
  return (
    <button 
      type="submit"
      disabled={isSubmitting}
      style={{
        ...buttonStyles.base,
        backgroundColor: isSubmitting ? 'var(--cm-link-color)' : buttonStyles.base.backgroundColor,
        cursor: isSubmitting ? 'not-allowed' : 'pointer'
      }}
      onMouseEnter={(e) => {
        if (!isSubmitting) {
          Object.assign(e.target.style, buttonStyles.hover);
        }
      }}
      onMouseLeave={(e) => {
        if (!isSubmitting) {
          Object.assign(e.target.style, buttonStyles.normal);
        }
      }}
    >
      {isSubmitting ? 'Submitting...' : 'Submit Problem'}
    </button>
  );
};

const ProbSubmission = () => {
  const { state: routeState } = useLocation();
  const navigate = useNavigate();
  const previousRoute = usePreviousRoute();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [confirmingGiveUp, setConfirmingGiveUp] = useState(false);

  console.log("🔍 ProbSubmission component rendered", {
    routeState,
    previousRoute,
    routeStateKeys: routeState ? Object.keys(routeState) : 'null',
    routeStateValues: routeState ? Object.keys(routeState).reduce((acc, key) => ({
      ...acc,
      [key]: routeState[key]
    }), {}) : 'null',
    leetCodeID: routeState?.LeetCodeID,
    description: routeState?.title,
    time: routeState?.Time,
    // Check for snake_case versions
    leetcode_id: routeState?.leetcode_id,
    title: routeState?.title,
    // Check for other possible field names
    id: routeState?.id,
    problemId: routeState?.problemId,
    problem_id: routeState?.problem_id
  });

  const {
    control,
    handleSubmit,
    formState: { errors },
    watch,
  } = useForm(getFormConfig(routeState));

  // Debug: Watch all form values
  const watchedValues = watch();
  console.log("🔍 Form values:", watchedValues);
  console.log("🔍 Form errors:", errors);


  const onSubmit = async (data) => {
    await handleFormSubmission(data, routeState, navigate, setIsSubmitting);
  };

  const handleGiveUp = async () => {
    if (!confirmingGiveUp) {
      setConfirmingGiveUp(true);
      return;
    }
    setIsSubmitting(true);
    try {
      const response = await ChromeAPIErrorHandler.sendMessageWithRetry({
        type: "skipProblem",
        leetcodeId: Number(routeState?.LeetCodeID),
        skipReason: "gave_up",
      });
      if (response?.error) throw new Error(response.error);
      navigate("/Probgen");
    } catch (error) {
      console.error("❌ Error giving up on problem:", error);
      setIsSubmitting(false);
      setConfirmingGiveUp(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit(onSubmit)}
      className="form"
      style={formStyles}
    >
      <FormFields control={control} errors={errors} />
      <SubmitButton isSubmitting={isSubmitting} />
      <GiveUpButton confirming={confirmingGiveUp} disabled={isSubmitting} onClick={handleGiveUp} />
    </form>
  );
};

export default ProbSubmission;
