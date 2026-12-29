"use client";

import { useState } from "react";
import { toast } from "sonner";
import { completeOnboarding } from "@multica/core/onboarding";
import type { Workspace } from "@multica/core/types";
import { StellarsueWordmark } from "@multica/ui/components/common/multica-wordmark";
import { Button } from "@multica/ui/components/ui/button";
import { useT } from "../i18n";
import { OnboardingLogoutButton } from "./components/onboarding-logout-button";
import { StepWorkspace } from "./steps/step-workspace";

interface WorkspaceSetupProps {
  firstRun?: boolean;
  existing?: Workspace;
  onOpen: (workspace: Workspace) => void;
  onCancel?: () => void;
}

// Web workspaces start empty. Runtime setup remains available in the workspace.
export function WorkspaceSetup({ firstRun, existing, onOpen, onCancel }: WorkspaceSetupProps) {
  const { t } = useT("onboarding");
  const [creating, setCreating] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [created, setCreated] = useState<Workspace>();

  async function open(workspace: Workspace) {
    if (finishing) return;
    if (firstRun) {
      setFinishing(true);
      try {
        await completeOnboarding(existing?.id === workspace.id ? "skip_existing" : "runtime_skipped", workspace.id);
      } catch (error) {
        // Retry with the saved workspace instead of creating a duplicate.
        setCreated(workspace);
        setFinishing(false);
        toast.error(error instanceof Error ? error.message : t(($) => $.errors.skip_failed));
        return;
      }
    }
    onOpen(workspace);
  }

  return (
    <main className="h-full overflow-y-auto bg-background px-6 py-10">
      <div className="mx-auto flex w-full max-w-md flex-col gap-4">
        <header className="flex items-center justify-between">
          <StellarsueWordmark title={t(($) => $.step_nav.wordmark)} className="h-6" />
          {onCancel ? (
            <Button variant="ghost" size="sm" onClick={onCancel} disabled={creating}>
              {t(($) => $.common.cancel)}
            </Button>
          ) : <OnboardingLogoutButton inline />}
        </header>
        <div className="flex flex-col" inert={finishing} aria-busy={creating || finishing}>
          <StepWorkspace existing={created ?? existing} onCreated={open} onBusyChange={setCreating} />
        </div>
      </div>
    </main>
  );
}
