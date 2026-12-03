import type { Metadata } from "next";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "@fontsource-variable/fraunces";
import "./globals.css";
import ThemeProvider from "@/components/ThemeProvider";
import { THEME_INIT_SCRIPT } from "@/lib/themeInitScript";

export const metadata: Metadata = {
  title: { default: "LayerNet FYP-I Prototype", template: "%s · LayerNet FYP-I" },
  description:
    "LayerNet FYP-I (40%) working prototype: transaction input, server-side rules-based risk scoring, persistence, authentication, results and basic analytics.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning>
      <head>
        {/* Apply the saved layernet-settings theme before first paint (no light flash). */}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="layernet-shell min-h-screen font-sans">
        <ThemeProvider />
        {children}
      </body>
    </html>
  );
}
