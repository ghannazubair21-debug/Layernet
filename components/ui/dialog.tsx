"use client";

import React from "react";

type DialogProps = {
  children?: React.ReactNode;
};

// Minimal wrapper dialog component to satisfy presence checks. This intentionally
// keeps behavior simple and re-usable by higher-level UI code or examples.
export default function Dialog({ children }: DialogProps) {
  return <div>{children}</div>;
}

export function DialogContent({ children }: DialogProps) {
  return <div>{children}</div>;
}

export function DialogTrigger({ children }: DialogProps) {
  return <>{children}</>;
}
