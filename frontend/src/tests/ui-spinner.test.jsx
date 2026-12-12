import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { Spinner } from "../components/ui/Spinner.jsx";

describe("Spinner", () => {
  it.each([
    ["xs", "h-3.5 w-3.5", "border-2"],
    ["sm", "h-4 w-4", "border-2"],
    ["md", "h-10 w-10", "border-4"],
    ["lg", "h-12 w-12", "border-4"],
  ])("renders size %s with matching border width", (size, dims, border) => {
    const { container } = render(<Spinner size={size} />);
    const el = container.firstChild;
    expect(el.className).toContain(dims);
    expect(el.className).toContain(border);
  });

  it("renders tone red", () => {
    const { container } = render(<Spinner tone="red" />);
    expect(container.firstChild.className).toContain("border-red-400");
  });
});
