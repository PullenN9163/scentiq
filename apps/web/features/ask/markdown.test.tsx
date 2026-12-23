import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Markdown, plainText } from "./markdown";

describe("Markdown", () => {
  it("builds paragraphs, lists, headings and emphasis", () => {
    const { container } = render(<Markdown text={"## Today\nWear **Alpha**, *lightly*.\n\n- One\n- Two\n\n1. First\n2. Second"} />);
    expect(container.innerHTML).toBe("<p><strong>Today</strong></p><p>Wear <strong>Alpha</strong>, <em>lightly</em>.</p><ul><li>One</li><li>Two</li></ul><ol><li>First</li><li>Second</li></ol>");
  });

  it("never renders markup or follows a link", () => {
    const { container } = render(<Markdown text={'<img src=x onerror="alert(1)"> [read this](https://example.com) ![pixel](https://example.com/a.png)'} />);
    expect(container.querySelector("img, a")).toBeNull();
    expect(screen.getByText(/<img src=x/)).toHaveTextContent("read this pixel");
    expect(container.textContent).not.toContain("example.com");
  });

  it("leaves out stars that are still being typed", () => {
    const { container } = render(<Markdown text="Wear **Another" />);
    expect(container.textContent).toBe("Wear Another");
  });

  it("copies as plain words", () => {
    expect(plainText("## Today\nWear **Alpha** with `two` [sprays](https://example.com).")).toBe("Today\nWear Alpha with two sprays.");
  });
});
