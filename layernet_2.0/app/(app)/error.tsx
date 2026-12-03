"use client";

import ErrorState from "@/components/ErrorState";
import Panel from "@/components/Panel";

/** Catches unexpected rendering errors inside the signed-in app without exposing details. */
export default function AppError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <Panel>
      <ErrorState title="Something went wrong" message="This page hit an unexpected error. Try again; if it persists, reload the page." onRetry={reset} />
    </Panel>
  );
}
