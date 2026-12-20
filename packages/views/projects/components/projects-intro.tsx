"use client";

import { FolderKanban, Plus } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { FeatureIntro } from "../../layout/feature-intro";
import { useT } from "../../i18n";

export function ProjectsIntro({ onCreate }: { onCreate: () => void }) {
  const { t } = useT("projects");

  return (
    <FeatureIntro
      icon={FolderKanban}
      label={t(($) => $.page.title)}
      docs="projects"
      action={
        <Button onClick={onCreate}>
          <Plus aria-hidden="true" />
          {t(($) => $.page.new_project)}
        </Button>
      }
    />
  );
}
