import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AuthContext } from "../app/providers/AuthProvider";
import { ThemeProvider } from "../app/providers/ThemeProvider";
import { AppShell } from "../components/layout/AppShell.jsx";

// AppShell renders TeacherTopbar, which needs router + auth context, and
// ThemeToggle, which needs the theme context.
const renderShell = (props = {}, children = null) =>
  render(
    <ThemeProvider>
      <AuthContext.Provider value={{ logout: vi.fn() }}>
        <MemoryRouter>
          <AppShell {...props}>{children}</AppShell>
        </MemoryRouter>
      </AuthContext.Provider>
    </ThemeProvider>,
  );

const TABS = [
  { key: "list", label: "Quizzes" },
  { key: "details", label: "Details" },
];

const shellProps = (overrides = {}) => ({
  tabs: TABS,
  activeTab: "list",
  onChange: vi.fn(),
  ...overrides,
});

describe("AppShell", () => {
  it("renders the topbar and the tab strip", () => {
    renderShell(shellProps());
    expect(screen.getByRole("link")).toBeInTheDocument(); // TeacherTopbar logo
    expect(
      screen.getByRole("button", { name: "Quizzes" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Details" }),
    ).toBeInTheDocument();
  });

  it("calls onChange with the tab key when a tab is clicked", () => {
    const onChange = vi.fn();
    renderShell(shellProps({ onChange }));
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith("details");
  });

  it("hides the strip when tabs is empty (Quizzes/Classes gate it on selection)", () => {
    renderShell(shellProps({ tabs: [] }));
    expect(screen.queryByRole("button", { name: "Quizzes" })).toBeNull();
    expect(screen.getByRole("link")).toBeInTheDocument(); // topbar still there
  });

  it("shows the active panel and hides inactive ones", () => {
    renderShell(
      shellProps({
        panels: [
          { key: "list", children: <div>Panel one</div> },
          { key: "details", children: <div>Panel two</div> },
        ],
      }),
    );
    const one = screen.getByText("Panel one").parentElement;
    const two = screen.getByText("Panel two").parentElement;
    expect(one.className).toContain("flex");
    expect(one.className).not.toContain("hidden");
    expect(one.className).toContain("lg:contents");
    expect(two.className).toContain("hidden");
    expect(two.className).not.toContain("flex");
  });

  it("honors a visible override regardless of the active tab", () => {
    renderShell(
      shellProps({
        activeTab: "details",
        panels: [
          {
            key: "list",
            visible: true, // e.g. QuizzesPage's "!selectedQuizId || …" clause
            children: <div>Forced visible</div>,
          },
          { key: "questions", children: <div>Inactive</div> },
        ],
      }),
    );
    expect(
      screen.getByText("Forced visible").parentElement.className,
    ).not.toContain("hidden");
    expect(screen.getByText("Inactive").parentElement.className).toContain(
      "hidden",
    );
  });

  it("applies a per-panel activeClass", () => {
    renderShell(
      shellProps({
        activeTab: "details",
        panels: [
          { key: "details", activeClass: "flex h-full", children: <div>Sized</div> },
        ],
      }),
    );
    expect(screen.getByText("Sized").parentElement.className).toContain(
      "flex h-full",
    );
  });

  it("renders extras (children) inside the panel container", () => {
    renderShell(shellProps(), <div>Extra content</div>);
    expect(screen.getByText("Extra content")).toBeInTheDocument();
  });

  it("renders the nav slot first in the container, desktop-only", () => {
    renderShell(
      shellProps({
        nav: (
          <nav aria-label="Sections">
            <a href="/x">Nav item</a>
          </nav>
        ),
      }),
      <div>Extra content</div>,
    );
    // Wrapped `hidden lg:contents`: mobile hides it, lg dissolves the wrapper
    // so the nav is a direct flex child of the container.
    const nav = screen.getByRole("navigation", { name: "Sections" });
    expect(nav.parentElement.className).toContain("hidden");
    expect(nav.parentElement.className).toContain("lg:contents");
    // …and it sits before the panels/children.
    expect(nav.parentElement.previousElementSibling).toBeNull();
    expect(nav.parentElement.nextElementSibling).not.toBeNull();
  });

  it("renders no nav wrapper when nav is omitted", () => {
    renderShell(shellProps(), <div>Extra content</div>);
    expect(screen.queryByRole("navigation", { name: "Sections" })).toBeNull();
  });

  it("spreads topbarProps onto the topbar (QuizMakerPage's Forge action)", () => {
    renderShell(
      shellProps({
        topbarProps: { actions: <button type="button">Forge quiz</button> },
      }),
    );
    expect(
      screen.getByRole("button", { name: "Forge quiz" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link")).toBeInTheDocument(); // logo still there
  });
});
