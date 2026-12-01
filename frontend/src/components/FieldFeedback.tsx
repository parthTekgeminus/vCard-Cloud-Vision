import type { CSSProperties } from "react";
import type { Warning } from "../types";

export function getFieldBorderStyle(
  error?: string | null,
  warnings?: Warning[]
): CSSProperties | undefined {
  if (error) {
    return { borderColor: "#ef4444", boxShadow: "0 0 0 1px #ef4444" };
  }
  if (warnings && warnings.length > 0) {
    return { borderColor: "#f59e0b", boxShadow: "0 0 0 1px rgba(245, 158, 11, 0.35)" };
  }
  return undefined;
}

interface FieldFeedbackProps {
  error?: string | null;
  warnings?: Warning[];
  onApplySuggestion?: (warning: Warning) => void;
  onDismissWarning?: (warning: Warning) => void;
}

export default function FieldFeedback({
  error,
  warnings = [],
  onApplySuggestion,
  onDismissWarning,
}: FieldFeedbackProps) {
  if (!error && warnings.length === 0) return null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "4px", marginTop: "4px" }}>
      {error && (
        <span
          style={{
            color: "#ef4444",
            fontSize: "0.8rem",
            display: "flex",
            alignItems: "center",
            gap: "5px",
            fontWeight: 600,
          }}
        >
          <i className="fa-solid fa-circle-exclamation" /> {error}
        </span>
      )}

      {warnings.map((w) => (
        <div
          key={`${w.field}::${w.code}`}
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "8px",
            flexWrap: "wrap",
            background: "#fffbeb",
            border: "1px solid #fde68a",
            borderRadius: "8px",
            padding: "5px 9px",
            fontSize: "0.76rem",
            color: "#92400e",
            fontWeight: 500,
          }}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: "6px", flex: 1, minWidth: "160px" }}>
            <i className="fa-solid fa-wand-magic-sparkles" style={{ color: "#d97706", fontSize: "0.72rem" }} />
            <span>{w.message}</span>
          </span>

          <div style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
            {w.suggestion && onApplySuggestion && (
              <button
                type="button"
                onClick={() => onApplySuggestion(w)}
                style={{
                  background: "#fef3c7",
                  border: "1px solid #f59e0b",
                  color: "#78350f",
                  borderRadius: "6px",
                  padding: "2px 8px",
                  fontSize: "0.72rem",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                {w.suggestion.label}
              </button>
            )}
            {onDismissWarning && (
              <button
                type="button"
                onClick={() => onDismissWarning(w)}
                aria-label="Dismiss suggestion"
                style={{
                  background: "none",
                  border: "none",
                  color: "#b45309",
                  cursor: "pointer",
                  padding: "2px 4px",
                  fontSize: "0.72rem",
                }}
              >
                <i className="fa-solid fa-xmark" />
              </button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
