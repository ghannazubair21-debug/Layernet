import React from "react";
import { formatScore, type AssessmentView } from "@/lib/assessmentView";

const DECISION_COLOR = { Block: "var(--danger)", Review: "var(--warning)", Clear: "var(--success)" } as const;

/**
 * Semicircular gauge of a stored score on its own declared scale: a model
 * score on 0–1, or a historical rules heuristic on 0–100. Colour follows the
 * stored decision, never a re-derived band.
 */
export default function ScoreIndicator({
  assessment,
  size = 160,
}: {
  assessment: Pick<AssessmentView, "assessorKind" | "score" | "scoreScale" | "decision">;
  size?: number;
}) {
  const { min, max } = assessment.scoreScale;
  const fraction = Math.max(0, Math.min(1, (assessment.score - min) / (max - min)));
  const radius = 42;
  const circumference = Math.PI * radius;
  const color = DECISION_COLOR[assessment.decision];
  const caption = assessment.assessorKind === "model" ? "Model score (0–1)" : "Historical rules score (0–100)";
  const text = formatScore(assessment);

  return (
    <figure className="flex flex-col items-center" role="img" aria-label={`${caption}: ${text}`}>
      <svg viewBox="0 0 100 58" width={size} height={size * 0.58} aria-hidden="true">
        <path d="M 8 52 A 42 42 0 0 1 92 52" fill="none" stroke="color-mix(in srgb, var(--muted-text) 22%, transparent)" strokeWidth="8" strokeLinecap="round" />
        <path
          d="M 8 52 A 42 42 0 0 1 92 52"
          fill="none"
          stroke={color}
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={`${fraction * circumference} ${circumference}`}
          style={{ transition: "stroke-dasharray 0.5s cubic-bezier(0.32,0.72,0,1)" }}
        />
        <text x="50" y="48" textAnchor="middle" className="ln-data" fill="var(--text)" fontSize={assessment.assessorKind === "model" ? 15 : 13} fontWeight="600">
          {text}
        </text>
      </svg>
      <figcaption className="mt-1 text-xs text-[var(--muted-text)]">{caption}</figcaption>
    </figure>
  );
}
