import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { RemoteImagesProvider } from "@/components/catalog-image";

import { StandingBottle } from "./standing-bottle";

const fragrance = { id: "1", name: "La Vie Est Belle", brand: "Lancôme", imageUrl: "https://fimgs.net/mdimg/perfume/375x500.14982.jpg" };
const picture = (container: HTMLElement) => container.querySelector("img")!;
const foot = (container: HTMLElement) => (container.firstElementChild as HTMLElement).style.getPropertyValue("--foot");

describe("StandingBottle", () => {
  it("stands a wide bottle on its own foot and any other on the usual one", () => {
    const { container, rerender } = render(<StandingBottle fragrance={fragrance} accord="floral" />);
    expect(picture(container)).toHaveAttribute("src", expect.stringContaining("dark-375x500.14982.avif"));
    expect(foot(container)).toBe("0.968");
    rerender(<StandingBottle fragrance={{ ...fragrance, cutoutFoot: 0.892 }} accord="floral" />);
    expect(foot(container)).toBe("0.892");
  });

  it("falls back to a labeled bottle when the cut-out fails, or pictures are switched off", () => {
    const { container, unmount } = render(<StandingBottle fragrance={fragrance} accord="floral" />);
    fireEvent.error(picture(container));
    expect(picture(container)).toHaveAttribute("src", expect.stringMatching(/^\/bottles\/[a-z]+-floral\.webp$/));
    expect(container).toHaveTextContent("La Vie Est Belle");
    unmount();
    const off = render(<RemoteImagesProvider enabled={false}><StandingBottle fragrance={fragrance} accord="floral" /></RemoteImagesProvider>);
    expect(picture(off.container)).toHaveAttribute("src", expect.stringMatching(/^\/bottles\//));
  });

  it("stands a member's own photo as a print", () => {
    const { container } = render(<StandingBottle fragrance={{ ...fragrance, imageUrl: "/api/fragrances/1/image" }} accord="floral" />);
    expect(picture(container)).toHaveAttribute("src", "/api/fragrances/1/image");
    expect(foot(container)).toBe("1");
  });
});
