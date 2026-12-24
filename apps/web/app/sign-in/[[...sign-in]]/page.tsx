import { SignIn } from "@clerk/nextjs";
import type { Metadata } from "next";
import Link from "next/link";
import { AppearanceControl } from "@/components/ui/theme-provider";
import { AtelierAuthFrame } from "@/features/auth/atelier-auth-frame";
import { isAtelierEnabled } from "@/lib/atelier-flag";

export const metadata: Metadata = { title: "Sign in · ScentIQ" };

/**
 * Who may enrol is decided in Clerk, so this page only renders the
 * provider's own flow.
 */
export default function SignInPage() {
  if (isAtelierEnabled()) return <AtelierAuthFrame mode="sign-in"><SignIn /></AtelierAuthFrame>;
  return (
    <main className="auth-page">
      <nav className="auth-nav" aria-label="Account navigation"><Link href="/" className="brand"><span className="brand__mark" aria-hidden="true" />ScentIQ</Link><AppearanceControl /></nav>
      <div><div className="auth-welcome"><p className="eyebrow">Your fragrance wardrobe</p><h1>Welcome back.</h1><p className="muted">A more considered scent, every day.</p></div><SignIn /></div>
    </main>
  );
}
