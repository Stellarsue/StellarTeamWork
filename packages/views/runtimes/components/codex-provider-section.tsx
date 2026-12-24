"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import type { AgentRuntime, CodexModelProvider } from "@multica/core/types";
import {
  getCodexProvidersFromRuntime,
  useSwitchCodexProvider,
} from "@multica/core/runtimes";
import { useWorkspaceId } from "@multica/core/hooks";
import { Button } from "@multica/ui/components/ui/button";
import {
  ObjectSectionCard,
  ObjectSectionEmpty,
} from "../../layout/object-page";
import { useT } from "../../i18n";

function providerLabel(provider: CodexModelProvider): string {
  return provider.name?.trim() || provider.id;
}

export function CodexProviderSection({
  runtime,
  canEdit,
}: {
  runtime: AgentRuntime;
  canEdit: boolean;
}) {
  const { t } = useT("runtimes");
  const wsId = useWorkspaceId();
  const switchProvider = useSwitchCodexProvider(wsId);
  const { currentProvider, providers } = getCodexProvidersFromRuntime(runtime);
  const [selectedProvider, setSelectedProvider] = useState(currentProvider);
  const canSwitch = canEdit && runtime.status === "online";

  useEffect(() => {
    setSelectedProvider(currentProvider);
  }, [currentProvider]);

  if (providers.length === 0) {
    return (
      <ObjectSectionEmpty
        description={
          runtime.status === "offline"
            ? t(($) => $.detail.codex_providers.offline)
            : t(($) => $.detail.codex_providers.empty)
        }
      />
    );
  }

  const submit = () => {
    if (!canSwitch || !selectedProvider || selectedProvider === currentProvider) return;
    void switchProvider
      .mutateAsync({ runtimeId: runtime.id, providerId: selectedProvider })
      .then(() => {
        toast.success(t(($) => $.detail.codex_providers.switched));
      })
      .catch((error: unknown) => {
        toast.error(
          error instanceof Error && error.message
            ? error.message
            : t(($) => $.detail.codex_providers.failed),
        );
      });
  };

  return (
    <div className="space-y-3">
      <ObjectSectionCard className="divide-y-0">
        {providers.map((provider) => {
          const isCurrent = provider.id === currentProvider;
          const isSelected = provider.id === selectedProvider;
          return (
            <label
              key={provider.id}
              className={`flex cursor-pointer items-start gap-3 px-3 py-2.5 ${
                isSelected ? "bg-accent/40" : "hover:bg-accent/20"
              }`}
            >
              <input
                type="radio"
                name={`codex-provider-${runtime.id}`}
                value={provider.id}
                checked={isSelected}
                onChange={() => setSelectedProvider(provider.id)}
                disabled={!canSwitch || switchProvider.isPending}
                className="mt-1 accent-foreground"
              />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2 text-body font-medium">
                  <span className="truncate">{providerLabel(provider)}</span>
                  {isCurrent && (
                    <span className="shrink-0 text-caption text-muted-foreground">
                      {t(($) => $.detail.codex_providers.current)}
                    </span>
                  )}
                </span>
                <span className="block truncate font-mono text-caption text-muted-foreground">
                  {provider.id}
                </span>
                {provider.base_url && (
                  <span className="mt-1 block truncate text-caption text-muted-foreground">
                    {t(($) => $.detail.codex_providers.endpoint)} {provider.base_url}
                  </span>
                )}
              </span>
            </label>
          );
        })}
      </ObjectSectionCard>
      <div className="flex items-center gap-3">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={submit}
          disabled={
            !canSwitch ||
            switchProvider.isPending ||
            !selectedProvider ||
            selectedProvider === currentProvider
          }
        >
          {switchProvider.isPending
            ? t(($) => $.detail.codex_providers.switching)
            : t(($) => $.detail.codex_providers.switch)}
        </Button>
        <span className="text-caption text-muted-foreground">
          {runtime.status === "offline"
            ? t(($) => $.detail.codex_providers.offline)
            : t(($) => $.detail.codex_providers.after_switch)}
        </span>
      </div>
    </div>
  );
}
