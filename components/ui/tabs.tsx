"use client";

import React from "react";

type TabsWrapperProps = {
  children?: React.ReactNode;
};

// Minimal wrapper for tabs UI component. Keeps API small for presence checks.
export default function UITabs({ children }: TabsWrapperProps) {
  return <div>{children}</div>;
}

export function TabList({ children }: TabsWrapperProps) {
  return <div role="tablist">{children}</div>;
}

export function TabPanel({ children }: TabsWrapperProps) {
  return <div role="tabpanel">{children}</div>;
}
