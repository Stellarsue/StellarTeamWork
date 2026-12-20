import { describe, expect, it } from "vitest";
import { screen } from "@testing-library/react";
import { Users } from "@multica/ui/icons";
import { renderWithI18n } from "../test/i18n";
import { FeatureIntro } from "./feature-intro";

function renderIntro(locale: "en" | "zh-Hans" = "en") {
  return renderWithI18n(
    <FeatureIntro
      icon={Users}
      label="Squads"
      action={<button type="button">New squad</button>}
      docs="squads"
    />,
    { locale },
  );
}

describe("FeatureIntro", () => {
  it("names the section by its headline and offers create plus docs", () => {
    renderIntro();

    expect(screen.getByRole("region", { name: "Squads" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Squads" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New squad" })).toBeInTheDocument();
    const docs = screen.getByRole("link", { name: "Read the docs" });
    expect(docs).toHaveAttribute("href", "https://multica.ai/docs/squads");
    expect(docs).toHaveAttribute("target", "_blank");
  });

  it("links to the docs in the reader's language", () => {
    renderIntro("zh-Hans");
    expect(screen.getByRole("link", { name: "阅读文档" })).toHaveAttribute(
      "href",
      "https://multica.ai/docs/zh/squads",
    );
  });

  it("does not render sample records or promotional slides", () => {
    renderIntro();
    expect(screen.queryByTestId("feature-intro-backdrop")).toBeNull();
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });
});
