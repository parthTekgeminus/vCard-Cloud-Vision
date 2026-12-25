import type { CSSProperties } from "react";
import { AlertCircle, Sparkles, X } from "lucide-react";
import type { Warning } from "@/types";

export function getFieldBorderStyle(
  error?: string | null,
  warnings?: Warning[],
): Pick<CSSProperties, "borderColor" | "boxShadow"> | undefined {
  if (error) {
    return { borderColor: "var(--destructive)", boxShadow: "0 0 0 1px var(--destructive)" };
  }
  if (warnings && warnings.length > 0) {
    return {
      borderColor: "var(--warning)",
      boxShadow: "0 0 0 1px color-mix(in oklab, var(--warning) 40%, transparent)",
    };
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
    <div style={{ display: "flex", flexDirection: "column", gap: "6px", marginTop: "6px" }}>
      {error && (
        <span
          role="alert"
          style={{
            color: "var(--destructive)",
            fontSize: "12px",
            display: "flex",
            alignItems: "center",
            gap: "6px",
            fontWeight: 600,
          }}
        >
          <AlertCircle size={14} />
          <span>{error}</span>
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
            background: "color-mix(in oklab, var(--warning) 10%, var(--card))",
            border: "1px solid color-mix(in oklab, var(--warning) 35%, var(--border))",
            borderRadius: "8px",
            padding: "7px 10px",
            fontSize: "12px",
            color: "var(--foreground)",
            fontWeight: 500,
          }}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: "6px", flex: 1, minWidth: "160px" }}>
            <Sparkles size={14} style={{ color: "var(--warning)" }} />
            <span>{w.message}</span>
          </span>

          <div style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
            {w.suggestion && onApplySuggestion && (
              <button
                type="button"
                onClick={() => onApplySuggestion(w)}
                style={{
                  background: "var(--card)",
                  border: "1px solid var(--warning)",
                  color: "var(--warning)",
                  borderRadius: "6px",
                  padding: "6px 12px",
                  fontSize: "12px",
                  fontWeight: 700,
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
                  color: "var(--muted-foreground)",
                  width: "32px",
                  height: "32px",
                  borderRadius: "6px",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <X size={14} />
              </button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
