/**
 * Centralized Error Notifications for CodeMaster
 *
 * Replaces console-only error logging with user-facing notifications
 * and provides consistent error messaging across the application.
 */

import NotificationManager from "./NotificationManager.js";

// Global notification manager instance
const notifications = new NotificationManager();

// Error notification functions
export const showErrorNotification = (error, options = {}) => {
  const errorMessage = error instanceof Error ? error.message : String(error);

  return notifications.show({
    type: "error",
    title: "Error",
    message: errorMessage,
    duration: 8000,
    actions: [
      {
        label: "Dismiss",
        onClick: () => {},
      },
      ...(options.actions || []),
    ],
    ...options,
  });
};

export const showSuccessNotification = (message, options = {}) => {
  return notifications.show({
    type: "success",
    title: "Success",
    message,
    duration: 4000,
    ...options,
  });
};

// Chrome API error handlers
export const handleChromeAPIError = (apiName, error, options = {}) => {
  // Chrome API error logged

  return showErrorNotification(error, {
    title: "Extension Connection Issue",
    message:
      "Connection to CodeMaster extension failed. Try refreshing the page.",
    actions: [
      {
        label: "Refresh Page",
        primary: true,
        onClick: () => window.location.reload(),
      },
      {
        label: "Report Issue",
        onClick: options.onReport,
      },
    ],
    ...options,
  });
};

