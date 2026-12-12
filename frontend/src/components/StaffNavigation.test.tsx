// @vitest-environment jsdom
import { afterEach, expect, test } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { House, Users } from "lucide-react";
import StaffNavigation from "./StaffNavigation";
afterEach(cleanup);
function page() {
  render(
    <MemoryRouter>
      <StaffNavigation
        links={[
          ["/", "Overview", House],
          ["/residents", "Residents", Users],
        ]}
      />
      <main id="main-content" tabIndex={-1}>
        <Routes>
          <Route path="/" element={<h1>Overview</h1>} />
          <Route path="/residents" element={<h1>Resident registry</h1>} />
        </Routes>
      </main>
    </MemoryRouter>,
  );
}
test("Escape closes navigation and returns focus to the disclosure button", () => {
  page();
  fireEvent.click(screen.getByRole("button", { name: "Open navigation" }));
  expect(
    screen
      .getByRole("button", { name: "Close navigation" })
      .getAttribute("aria-expanded"),
  ).toBe("true");
  fireEvent.keyDown(document, { key: "Escape" });
  const toggle = screen.getByRole("button", { name: "Open navigation" });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(toggle);
});
test("route selection closes navigation and focuses the new main content", () => {
  page();
  fireEvent.click(screen.getByRole("button", { name: "Open navigation" }));
  fireEvent.click(screen.getByRole("link", { name: "Residents" }));
  expect(
    screen.getByRole("heading", { name: "Resident registry" }),
  ).toBeTruthy();
  expect(
    screen
      .getByRole("button", { name: "Open navigation" })
      .getAttribute("aria-expanded"),
  ).toBe("false");
  expect(document.activeElement).toBe(document.getElementById("main-content"));
});
test("an outside pointer closes the disclosure without trapping focus", () => {
  page();
  fireEvent.click(screen.getByRole("button", { name: "Open navigation" }));
  fireEvent.pointerDown(screen.getByRole("main"));
  expect(
    screen
      .getByRole("button", { name: "Open navigation" })
      .getAttribute("aria-expanded"),
  ).toBe("false");
});

test("selecting the current page returns focus to content instead of a hidden link", () => {
  page();
  fireEvent.click(screen.getByRole("button", { name: "Open navigation" }));
  fireEvent.click(screen.getByRole("link", { name: "Overview" }));
  expect(document.activeElement).toBe(document.getElementById("main-content"));
});

// Categorized navigation regression coverage.

function categorizedPage(initialEntry = "/") {
  render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <StaffNavigation
        links={[
          ["/", "Overview", House],
          ["/residents", "Residents", Users, "Community Records"],
          ["/households", "Households", Users],
          ["/forms", "Barangay forms", House, "Forms & Profiling"],
          ["/gis/properties", "Property map", House, "GIS & Mapping"],
          ["/gis", "Household map", House],
        ]}
      />

      <main id="main-content" tabIndex={-1}>
        <Routes>
          <Route path="*" element={<h1>Workspace</h1>} />
        </Routes>
      </main>
    </MemoryRouter>,
  );
}

test("navigation categories can expand and collapse", () => {
  categorizedPage();

  const category = screen.getByRole("button", {
    name: "Community Records",
  });

  expect(category.getAttribute("aria-expanded")).toBe("false");

  fireEvent.click(category);

  expect(category.getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByRole("link", { name: "Residents" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "Households" })).toBeTruthy();

  fireEvent.click(category);

  expect(category.getAttribute("aria-expanded")).toBe("false");
});

test("forms have a dedicated navigation category", () => {
  categorizedPage();

  fireEvent.click(
    screen.getByRole("button", {
      name: "Forms & Profiling",
    }),
  );

  expect(
    screen.getByRole("link", { name: "Barangay forms" }).getAttribute("href"),
  ).toBe("/forms");
});

test("direct property routes automatically expand GIS navigation", () => {
  categorizedPage("/gis/properties");

  expect(
    screen
      .getByRole("button", { name: "GIS & Mapping" })
      .getAttribute("aria-expanded"),
  ).toBe("true");

  expect(
    screen
      .getByRole("link", { name: "Property map" })
      .getAttribute("aria-current"),
  ).toBe("page");

  expect(
    screen
      .getByRole("link", { name: "Household map" })
      .getAttribute("aria-current"),
  ).not.toBe("page");
});

test("record detail routes retain their parent navigation selection", () => {
  categorizedPage("/residents/example-record");

  expect(
    screen
      .getByRole("button", { name: "Community Records" })
      .getAttribute("aria-expanded"),
  ).toBe("true");

  expect(
    screen
      .getByRole("link", { name: "Residents" })
      .getAttribute("aria-current"),
  ).toBe("page");
});

test("multiple categories can remain expanded independently", () => {
  categorizedPage();

  const forms = screen.getByRole("button", {
    name: "Forms & Profiling",
  });

  const gis = screen.getByRole("button", {
    name: "GIS & Mapping",
  });

  fireEvent.click(forms);
  fireEvent.click(gis);

  expect(forms.getAttribute("aria-expanded")).toBe("true");
  expect(gis.getAttribute("aria-expanded")).toBe("true");
});
