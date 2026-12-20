"use client";

import { Users, Plus } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { FeatureIntro } from "../../layout/feature-intro";
import { useT } from "../../i18n";

export function SquadsIntro({ onCreate }: { onCreate: () => void }) {
  const { t } = useT("squads");

  return (
    <FeatureIntro
      icon={Users}
      label={t(($) => $.page.title)}
      docs="squads"
      action={
        <Button onClick={onCreate}>
          <Plus aria-hidden="true" />
          {t(($) => $.page.new_button)}
        </Button>
      }
    />
  );
}
