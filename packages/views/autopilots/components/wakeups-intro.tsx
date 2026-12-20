"use client";

import { AlarmClock, Plus } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { FeatureIntro } from "../../layout/feature-intro";
import { useT } from "../../i18n";

export function WakeupsIntro({ onCreate }: { onCreate: () => void }) {
  const { t } = useT("autopilots");

  return (
    <FeatureIntro
      icon={AlarmClock}
      label={t(($) => $.wakeups.title)}
      docs="issue-wakeups"
      action={
        <Button onClick={onCreate}>
          <Plus aria-hidden="true" />
          {t(($) => $.wakeups.create)}
        </Button>
      }
    />
  );
}
