import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";

import { AtelierLanding } from "./atelier-landing";

const auth = vi.hoisted(() => ({ signedIn: false }));

vi.mock("@clerk/nextjs", () => ({
  SignedIn: ({ children }: { children: ReactNode }) => (auth.signedIn ? <>{children}</> : null),
  SignedOut: ({ children }: { children: ReactNode }) => (auth.signedIn ? null : <>{children}</>),
}));

beforeEach(() => {
  auth.signedIn = false;
});

it("says what ScentIQ is, word for word", () => {
  render(<AtelierLanding />);

  expect(screen.getByRole("heading", { level: 1, name: "Every bottle has its day." })).toBeVisible();
  expect(screen.getByText("ScentIQ is your scentral intelligence hub where you can catalog, plan, and monitor your fragrance collection.")).toBeVisible();
  for (const name of ["Catalog", "Plan", "Monitor", "Blend", "Discover", "Meet Scentinel."]) {
    expect(screen.getByRole("heading", { name })).toBeVisible();
  }
});

it("offers sign-up and sign-in to signed-out visitors", () => {
  render(<AtelierLanding />);

  for (const link of screen.getAllByRole("link", { name: "Start your collection" })) expect(link).toHaveAttribute("href", "/sign-up");
  expect(screen.getAllByRole("link", { name: "Sign in" })[0]).toHaveAttribute("href", "/sign-in");
  expect(screen.queryByRole("link", { name: "Open ScentIQ" })).not.toBeInTheDocument();
});

it("sends signed-in members to the app", () => {
  auth.signedIn = true;
  render(<AtelierLanding />);

  expect(screen.getAllByRole("link", { name: "Open ScentIQ" })[0]).toHaveAttribute("href", "/dashboard");
  expect(screen.queryByRole("link", { name: "Start your collection" })).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Sign in" })).not.toBeInTheDocument();
});

it("keeps the catalog attribution and says the bottles are illustrations", () => {
  render(<AtelierLanding />);

  expect(screen.getByText(/CC BY-NC-SA 4\.0.*original illustrations/)).toBeVisible();
});

it("changes the pick with the weather, and moves on after Not today", () => {
  render(<AtelierLanding />);
  const demo = within(screen.getByTestId("today-demo"));
  const pick = () => demo.getByRole("heading", { level: 3 }).textContent;

  const coldDinner = pick();
  fireEvent.click(demo.getByRole("button", { name: "Day off" }));
  fireEvent.click(demo.getByRole("button", { name: "Evening" }));
  fireEvent.change(demo.getByRole("slider"), { target: { value: "32" } });
  const hotDay = pick();
  expect(hotDay).not.toBe(coldDinner);
  expect(demo.getByText("90°F")).toBeVisible();

  fireEvent.click(demo.getByRole("button", { name: "Not today" }));
  expect(pick()).not.toBe(hotDay);
});

it("offers to start over once every bottle has been turned down", () => {
  render(<AtelierLanding />);
  const demo = within(screen.getByTestId("today-demo"));

  for (let turn = 0; turn < 12; turn += 1) fireEvent.click(demo.getByRole("button", { name: "Not today" }));
  expect(demo.getByRole("status")).toHaveTextContent("That was the whole shelf.");
  fireEvent.click(demo.getByRole("button", { name: "Start over" }));
  expect(demo.getByRole("button", { name: "Not today" })).toBeVisible();
});

it("reads two bottles together, and says so when they are the same", () => {
  render(<AtelierLanding />);
  fireEvent.click(screen.getByRole("button", { name: "Blend two" }));
  const demo = within(screen.getByTestId("blend-demo"));

  expect(demo.getByRole("heading", { level: 3, name: "Terre d'Hermès, then Acqua di Giò Profondo" })).toBeVisible();
  fireEvent.change(demo.getByLabelText("On top"), { target: { value: "terre-dhermes" } });
  expect(demo.getByRole("heading", { level: 3, name: "Twice the same" })).toBeVisible();
});
