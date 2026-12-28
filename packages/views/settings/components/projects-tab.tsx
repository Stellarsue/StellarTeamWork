"use client";

import { ProjectsPage } from "../../projects/components/projects-page";
import { useT } from "../../i18n";
import { SettingsTab } from "./settings-layout";

/**
 * Keep project management discoverable from Settings while reusing the same
 * project list and editing actions available at the standalone Projects page.
 */
export function ProjectsTab() {
  const { t } = useT("settings");

  return (
    <SettingsTab
      title={t(($) => $.page.tabs.projects)}
      description={t(($) => $.page.projects_description)}
      scope="workspace"
    >
      <ProjectsPage />
    </SettingsTab>
  );
}
