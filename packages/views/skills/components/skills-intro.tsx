"use client";

import { Plus } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { FeatureIntro } from "../../layout/feature-intro";
import { useT } from "../../i18n";
import { SkillIcon } from "../lib/skill-icon";
import type { CreateSkillMethod } from "./create-skill-dialog";
import { SkillCreateMenu } from "./skill-list-controls";

export function SkillsIntro({
  onCreate,
}: {
  onCreate: (method: CreateSkillMethod) => void;
}) {
  const { t } = useT("skills");

  return (
    <FeatureIntro
      icon={SkillIcon}
      label={t(($) => $.page.title)}
      docs="skills"
      action={
        <SkillCreateMenu
          onCreate={onCreate}
          align="start"
          trigger={
            <Button>
              <Plus aria-hidden="true" />
              {t(($) => $.page.new_skill)}
            </Button>
          }
        />
      }
    />
  );
}
