import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { RemoteImagesProvider } from "@/components/catalog-image";

import { Plate } from "./plate";
import { plateFragrance } from "./plate-fragrance";

const fragrance = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Another 13",
  brand: "Le Labo",
  imageUrl: "https://fimgs.net/mdimg/perfume/375x500.1.jpg",
};

describe("Plate", () => {
  it("stands the bottle on the accord plate", () => {
    const { container } = render(<Plate fragrance={fragrance} accord="musk" />);
    const plate = container.firstElementChild as HTMLElement;
    expect(plate).toHaveAttribute("data-accord", "musk");
    expect(plate.style.getPropertyValue("--af")).toBe("var(--accord-musk-field)");
    expect(screen.getByRole("img", { name: "Another 13 by Le Labo" })).toBeInTheDocument();
  });

  it("shows an unbranded bottle with the name on its label when there is no picture", () => {
    render(<Plate fragrance={{ ...fragrance, imageUrl: null }} accord="neutral" />);
    const fallback = screen.getByTestId("plate-fallback");
    expect(fallback).toHaveTextContent("Another 13 by Le Labo");
    expect(fallback.querySelector("img")?.getAttribute("src")).toMatch(/^\/bottles\/[a-z]+-neutral\.webp$/);
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("shows the cut-out, then the photo, then an unbranded bottle as each fails to load", () => {
    render(<Plate fragrance={fragrance} accord="woody" />);
    const picture = screen.getByRole("img", { name: "Another 13 by Le Labo" });
    expect(picture).toHaveAttribute("src", "https://fimgs.net/mdimg/perfume-thumbs/dark-375x500.1.avif");
    expect(picture.getAttribute("srcset")).toContain("dark-375x500.1.2x.avif 750w");
    fireEvent.error(picture);
    expect(screen.getByRole("img")).toHaveAttribute("src", expect.stringContaining(encodeURIComponent("/mdimg/perfume/375x500.1.jpg")));
    fireEvent.error(screen.getByRole("img"));
    expect(screen.getByTestId("plate-fallback")).toHaveTextContent("Le Labo");
  });

  it("moves on from a picture that failed before the page could listen", () => {
    const image = vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    const source = vi.spyOn(HTMLImageElement.prototype, "currentSrc", "get").mockReturnValue("https://fimgs.net/x.avif");
    render(<Plate fragrance={fragrance} accord="woody" />);
    expect(screen.queryByRole("img")?.getAttribute("src") ?? "").not.toContain("perfume-thumbs");
    image.mockRestore();
    source.mockRestore();
  });

  it("respects the remote image switch but still shows private uploads", () => {
    const { rerender } = render(
      <RemoteImagesProvider enabled={false}>
        <Plate fragrance={fragrance} accord="woody" />
      </RemoteImagesProvider>,
    );
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    rerender(
      <RemoteImagesProvider enabled={false}>
        <Plate fragrance={{ ...fragrance, imageUrl: `/api/fragrances/${fragrance.id}/image` }} accord="woody" />
      </RemoteImagesProvider>,
    );
    expect(screen.getByRole("img")).toBeInTheDocument();
  });

  it("uses a stored cut-out for a fragrance without a photo, but keeps a member's own photo", () => {
    const { unmount } = render(<Plate fragrance={{ ...fragrance, imageUrl: null, cutoutCode: "scent-1a2b" }} accord="woody" />);
    expect(screen.getByRole("img")).toHaveAttribute("src", "/api/cutouts/scent-1a2b/375");
    unmount();
    render(<Plate fragrance={{ ...fragrance, cutoutCode: "scent-1a2b", imageUrl: "/api/fragrances/1/image" }} accord="woody" />);
    expect(screen.getByRole("img")).toHaveAttribute("src", expect.stringContaining("/api/fragrances/1/image"));
  });

  it("uses an empty alt when the name is printed beside it", () => {
    render(<Plate fragrance={fragrance} accord="woody" decorative />);
    expect(screen.getByRole("presentation")).toHaveAttribute("alt", "");
  });

  it("shapes catalog fragrances", () => {
    expect(
      plateFragrance({ id: "1", name: "A", brand: { name: "B" }, image_url: null }),
    ).toEqual({ id: "1", name: "A", brand: "B", imageUrl: null, cutoutCode: null, cutoutFoot: null });
  });
});
