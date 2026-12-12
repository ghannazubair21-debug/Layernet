import type { Metadata } from "next";
import "./globals.css";
import AppShell from "@/components/AppShell";
import ThemeProvider from "@/components/ThemeProvider";
import { Geist, Geist_Mono, Fraunces } from "next/font/google";
import { cn } from "@/lib/utils";
import { THEME_INIT_SCRIPT } from "@/lib/themeInitScript";
import { ClerkProvider } from "@clerk/nextjs";
import { authMode } from "@/lib/server/auth/mode";
import { RecordsModeProvider } from "@/lib/records/RecordsMode";

const geistSans = Geist({ subsets: ["latin"], variable: "--font-geist-sans" });
const geistMono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono" });
const fraunces = Fraunces({ subsets: ["latin"], variable: "--font-fraunces", axes: ["opsz"] });

export const metadata: Metadata = {
  title: "LayerNet | Financial Intelligence",
  description:
    "Fraud investigation and financial intelligence with an account-history Transformer and ULB benchmark replay.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Clerk UI renders only when Clerk keys are configured; otherwise protected
  // routes fail closed in proxy.ts (or the dev-only test bypass is active).
  const authEnabled = authMode() === "clerk";
  return (
    <html
      lang="en"
      data-theme="light"
      className={cn(geistSans.variable, geistMono.variable, fraunces.variable)}
      suppressHydrationWarning
    >
      <head>
        {/* Apply the saved layernet-settings theme before first paint (no light flash). */}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="layernet-shell min-h-screen font-sans">
        <ThemeProvider />
        {authEnabled ? (
          // Clerk telemetry is off: it is not needed, and the CSP does not allow its origin.
          // Signed-in sessions keep history in the workspace database (records APIs).
          <ClerkProvider telemetry={false} signInUrl="/sign-in" signUpUrl="/sign-up">
            <RecordsModeProvider mode="server">
              <AppShell authEnabled>{children}</AppShell>
            </RecordsModeProvider>
          </ClerkProvider>
        ) : (
          // No sign-in (dev-only E2E bypass): browser-local history, as before.
          <RecordsModeProvider mode="local">
            <AppShell authEnabled={false}>{children}</AppShell>
          </RecordsModeProvider>
        )}
      </body>
    </html>
  );
}
