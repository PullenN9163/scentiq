import { expect, it } from "vitest";

import { atelierClerkAppearance } from "./clerk-appearance";

it("reshapes only the sign-in and sign-up forms, so the account window keeps its card and headings", () => {
  for (const key of ["rootBox", "cardBox", "card", "headerTitle", "headerSubtitle", "footer"]) {
    expect(atelierClerkAppearance.elements).not.toHaveProperty(key);
    expect(atelierClerkAppearance.signIn.elements).toHaveProperty(key);
    expect(atelierClerkAppearance.signUp.elements).toHaveProperty(key);
  }
});
