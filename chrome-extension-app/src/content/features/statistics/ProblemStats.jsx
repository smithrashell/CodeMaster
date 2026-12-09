import { useState, useEffect } from "react";
import { useLocation } from "react-router-dom";
import Header from "../../components/navigation/header";
import { useChromeMessage } from "../../../shared/hooks/useChromeMessage";
import { useNav } from "../../../shared/provider/navprovider";
import { useAnimatedClose } from "../../../shared/hooks/useAnimatedClose";

// Loading component
const _LoadingState = () => (
  <div className="cm-stats-loading">
    <p>Loading statistics...</p>
    <div className="cm-loading-spinner"></div>
  </div>
);

// Error component
const _ErrorState = ({ error }) => (
  <div className="cm-stats-error">
    <p>⚠️ {error}</p>
    <button
      className="cm-retry-button"
      onClick={() => window.location.reload()}
    >
      Retry
    </button>
  </div>
);

const BoxLevelHint = () => (
  <div className="cm-stats-hint">
    <p>Problems move up the boxes as you remember them for longer:</p>
    <ul>
      <li>📦 Boxes 1-5: Still learning, reviewed within a few weeks</li>
      <li>📦 Boxes 6-8: Mastered, reviewed every two to four months or longer</li>
    </ul>
  </div>
);

const StatsBreakdown = ({ boxLevelData, totalProblems }) => (
  <div className="cm-stats-breakdown">
    <h4>Box Level Distribution</h4>
    {Object.entries(boxLevelData)
      .sort(([a], [b]) => parseInt(a) - parseInt(b))
      .map(([level, count]) => {
        const percentage =
          totalProblems > 0
            ? ((count / totalProblems) * 100).toFixed(1)
            : 0;
        return (
          <div key={level} className="cm-stat-row">
            <div className="cm-stat-info">
              <span className="cm-stat-level">📦 Box {level}</span>
              <span className="cm-stat-count">
                {count} problems ({percentage}%)
              </span>
            </div>
            <div className="cm-stat-bar">
              <div
                className="cm-stat-fill"
                style={{ width: `${percentage}%` }}
              ></div>
            </div>
          </div>
        );
      })}
  </div>
);

// One line inside the Total Problems card, so recall never competes with it as a
// second card. The count of problems below the cutoff keeps the percentage
// from standing alone.
const RecallLine = ({ recall }) => {
  if (!recall || recall.averageRecall === null) return null;
  const percent = Math.round(recall.averageRecall * 100);
  return (
    <span
      className="cm-stat-label"
      title="Average predicted chance of recalling each attempted problem if tested today"
    >
      {percent}% predicted recall · {recall.slippingCount} below 70%
    </span>
  );
};

const ProbStat = () => {
  const { isAppOpen, setIsAppOpen } = useNav();
  const { shouldRender, isClosing } = useAnimatedClose(isAppOpen);
  const { state: routeState } = useLocation();

  const handleClose = () => {
    setIsAppOpen(false);
  };
  const [boxLevelData, setBoxLevelData] = useState({});
  const [error, setError] = useState(null);
  const [recall, setRecall] = useState(null);

  // Check if we just completed a submission to show fresh data
  const wasJustSubmitted = routeState?.submissionComplete;

  // New approach using custom hook with cache invalidation support
  const {
    data: _statisticsData,
    loading,
    error: _hookError,
    refetch,
  } = useChromeMessage({ type: "countProblemsByBoxLevel", forceRefresh: true }, [], {
    onSuccess: (response) => {
      if (response && response.success) {
        setBoxLevelData(response.data);
        setError(null);
        console.log("📊 Problem stats updated:", response.data);
      } else {
        console.error("Failed to get problem count by box level");
        setError("Failed to load statistics. Please try refreshing.");
      }
    },
    onError: (_errorMsg) => {
      console.error("Failed to get problem count by box level");
      setError("Failed to load statistics. Please try refreshing.");
    },
  });

  // Recall is supplementary: a failure just hides the row instead of erroring the page.
  const { refetch: refetchRecall } = useChromeMessage({ type: "getLibraryRecall" }, [], {
    onSuccess: (response) => {
      if (response && response.success) setRecall(response.data);
    },
    onError: () => setRecall(null),
  });

  // Refresh data when coming from a fresh submission
  useEffect(() => {
    if (wasJustSubmitted) {
      console.log("🔄 Fresh submission detected, refreshing stats data...");
      // Small delay to ensure database operation is fully complete
      const refreshTimer = setTimeout(() => {
        refetch();
        refetchRecall();
      }, 500);
      
      return () => clearTimeout(refreshTimer);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wasJustSubmitted]);

  const totalProblems = Object.values(boxLevelData).reduce(
    (sum, count) => sum + count,
    0
  );
  const hasData = Object.keys(boxLevelData).length > 0;

  // NOTE: We use CSS display:none instead of returning null to prevent unmounting.
  // This preserves component state when the sidebar is closed and reopened.
  return (
    <div
      id="cm-mySidenav"
      className={`cm-sidenav${isClosing ? ' cm-closing' : ''}`}
      style={{ display: shouldRender ? 'flex' : 'none' }}
    >
      <Header title="Statistics" onClose={handleClose} />
      <div className="cm-sidenav__content cd-stats-container">
        {loading ? (
          <div className="cm-stats-loading">
            <p>Loading statistics...</p>
            <div className="cm-loading-spinner"></div>
          </div>
        ) : error ? (
          <div className="cm-stats-error">
            <p>⚠️ {error}</p>
            <button
              className="cm-retry-button"
              onClick={() => window.location.reload()}
            >
              Retry
            </button>
          </div>
        ) : !hasData ? (
          <div className="cm-stats-empty">
            <h3>📊 No Data Yet</h3>
            <p>Start solving problems to see your statistics!</p>
            <BoxLevelHint />
          </div>
        ) : (
          <div className="cm-stats-content">
            <div className="cm-stats-summary">
              <h3>Your Progress</h3>
              <div className="cm-total-problems">
                <span className="cm-stat-number">{totalProblems}</span>
                <span className="cm-stat-label">Total Problems</span>
                <RecallLine recall={recall} />
              </div>
            </div>
            <StatsBreakdown boxLevelData={boxLevelData} totalProblems={totalProblems} />
          </div>
        )}
      </div>
    </div>
  );
};

export default ProbStat;
