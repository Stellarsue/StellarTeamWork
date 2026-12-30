"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import type { AgentRuntime } from "@multica/core/types";
import { useAuthStore } from "@multica/core/auth";
import { useWorkspaceId } from "@multica/core/hooks";
import { useCurrentMember } from "@multica/core/permissions";
import { runtimeDisplayLabel } from "@multica/core/runtimes";
import { runtimeListOptions } from "@multica/core/runtimes/queries";
import { memberListOptions } from "@multica/core/workspace/queries";
import { Loader2, Network } from "@multica/ui/icons";
import { useT } from "../../i18n";
import {
  RuntimeAccessEditor,
  RuntimeAccessReadout,
} from "../../runtimes/components/runtime-access-editor";
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsReadOnlyNotice,
  SettingsTab,
} from "./settings-layout";

function sortRuntimes(runtimes: AgentRuntime[]): AgentRuntime[] {
  return [...runtimes].sort((a, b) => {
    const left = runtimeDisplayLabel(a).toLocaleLowerCase();
    const right = runtimeDisplayLabel(b).toLocaleLowerCase();
    return left.localeCompare(right) || a.id.localeCompare(b.id);
  });
}

/** Workspace owners and admins can review runtime access in one place. */
export function RuntimeAccessSettingsTab() {
  const { t } = useT("settings");
  const wsId = useWorkspaceId();
  const currentUserId = useAuthStore((state) => state.user?.id ?? null);
  const { role, isLoading: roleLoading } = useCurrentMember(wsId);
  const runtimesQuery = useQuery(runtimeListOptions(wsId));
  const membersQuery = useQuery(memberListOptions(wsId));
  const runtimes = useMemo(
    () => sortRuntimes(runtimesQuery.data ?? []),
    [runtimesQuery.data],
  );
  const members = membersQuery.data ?? [];

  if (!roleLoading && role !== "owner" && role !== "admin") {
    return (
      <SettingsTab
        title={t(($) => $.runtime_access.title)}
        description={t(($) => $.runtime_access.description)}
        scope="workspace"
      >
        <SettingsReadOnlyNotice wsId={wsId} />
      </SettingsTab>
    );
  }

  return (
    <SettingsTab
      title={t(($) => $.runtime_access.title)}
      description={t(($) => $.runtime_access.description)}
      scope="workspace"
    >
      <SettingsSection
        title={t(($) => $.runtime_access.section_title)}
        description={t(($) => $.runtime_access.section_description)}
      >
        <SettingsCard>
          {runtimesQuery.isLoading ? (
            <div className="flex items-center gap-2 px-4 py-8 text-caption text-muted-foreground">
              <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              {t(($) => $.runtime_access.loading)}
            </div>
          ) : runtimes.length === 0 ? (
            <div className="flex items-center gap-3 px-4 py-8 text-caption text-muted-foreground">
              <Network className="size-4" aria-hidden="true" />
              {t(($) => $.runtime_access.empty)}
            </div>
          ) : (
            runtimes.map((runtime) => {
              const owner = members.find((member) => member.user_id === runtime.owner_id);
              const isOwner = runtime.owner_id === currentUserId;
              return (
                <SettingsRow
                  key={runtime.id}
                  label={runtimeDisplayLabel(runtime)}
                  description={
                    owner
                      ? t(($) => $.runtime_access.owner, { name: owner.name })
                      : t(($) => $.runtime_access.owner_unknown)
                  }
                  size="none"
                  align="start"
                >
                  <div className="min-w-64">
                    {isOwner ? (
                      <RuntimeAccessEditor runtime={runtime} showTokenQuota />
                    ) : (
                      <div className="space-y-1.5">
                        <RuntimeAccessReadout runtime={runtime} />
                        <p className="text-caption text-muted-foreground">
                          {t(($) => $.runtime_access.owner_only)}
                        </p>
                      </div>
                    )}
                  </div>
                </SettingsRow>
              );
            })
          )}
        </SettingsCard>
      </SettingsSection>

      <p className="text-caption leading-5 text-muted-foreground">
        {t(($) => $.runtime_access.usage_note)}
      </p>
    </SettingsTab>
  );
}
