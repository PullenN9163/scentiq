import { readFileSync } from "node:fs";
import path from "node:path";

import { expect, it } from "vitest";

import { atelierClerkAppearance } from "./clerk-appearance";

it("reshapes only the sign-in, sign-up and request-access forms, so the account window keeps its card and headings", () => {
  for (const key of ["rootBox", "cardBox", "card", "header", "footer"]) {
    expect(atelierClerkAppearance.elements).not.toHaveProperty(key);
    expect(atelierClerkAppearance.signIn.elements).toHaveProperty(key);
    expect(atelierClerkAppearance.signUp.elements).toHaveProperty(key);
    expect(atelierClerkAppearance.waitlist.elements).toHaveProperty(key);
  }
});

it("hides Clerk's heading on the first step only, so later messages are never lost", () => {
  const css = readFileSync(path.join(import.meta.dirname, "auth.module.css"), "utf8");
  const rules = css.match(/[^}]*\.clerkHeader\s*\{[^}]*\}/g) ?? [];
  expect(rules).toHaveLength(1);
  expect(rules[0]).toContain(".cl-signIn-start, .cl-signUp-start");
});
