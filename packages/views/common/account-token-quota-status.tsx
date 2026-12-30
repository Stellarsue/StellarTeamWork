"use client";

import { useState } from "react";
import { Gauge } from "@multica/ui/icons";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@multica/ui/components/ui/popover";
import { useCurrentMember } from "@multica/core/permissions";
import { useAuthStore } from "@multica/core/auth";
import { remainingAccountTokens } from "@multica/core/workspace";
import { useWorkspacePaths } from "@multica/core/paths";
import { BOTTOM_BAR_ITEM_CLASS } from "../layout/bottom-bar-styles";
import { useNavigation } from "../navigation";
import { formatTokens } from "../runtimes/utils";
import { useT } from "../i18n";

/**
 * Bottom-right readout of the signed-in account's token allowance. The
 * instance-wide total is the primary allowance; the current workspace's
 * allocation is shown beneath it when present.
 */
export function AccountTokenQuotaStatus({ wsId }: { wsId: string }) {
  const { t } = useT("settings");
  const paths = useWorkspacePaths();
  const { push } = useNavigation();
  const isInstanceAdmin = useAuthStore((state) => state.user?.is_instance_admin === true);
  const { member } = useCurrentMember(wsId);
  const [open, setOpen] = useState(false);
  const workspaceQuota = member?.token_quota;
  const totalQuota = member?.user_token_quota;
  const quota = totalQuota ?? workspaceQuota;
  if (!member || member.role === "guest" || !quota) return null;

  const limit = quota.limit;
  const remaining = remainingAccountTokens(limit, quota.used);
  const availableToAllocate = totalQuota && totalQuota.limit !== null
    ? Math.max(totalQuota.limit - totalQuota.allocated, 0)
    : null;
  const workspaceRemaining = workspaceQuota
    ? remainingAccountTokens(workspaceQuota.limit, workspaceQuota.used)
    : null;
  const percentLeft = limit === null || remaining === null
    ? null
    : limit <= 0
      ? 0
      : Math.min(100, Math.max(0, Math.round((remaining / limit) * 100)));
  const low = remaining !== null && (percentLeft === 0 || quota.used >= (limit ?? 0));

  const openSettings = () => {
    setOpen(false);
    push(`${paths.settings()}?tab=${isInstanceAdmin ? "instance-users" : "runtime-access"}`);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        data-slot="account-token-quota-trigger"
        aria-label={t(($) => $.account_management.account_token_quota.bar_aria)}
        className={BOTTOM_BAR_ITEM_CLASS}
      >
        <Gauge aria-hidden="true" />
        <span className={low ? "font-medium text-destructive tabular-nums" : "tabular-nums"}>
          {remaining === null
            ? t(($) => $.account_management.account_token_quota.bar_unlimited)
            : t(($) => $.account_management.account_token_quota.bar_remaining, {
                remaining: formatTokens(remaining),
              })}
        </span>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        sideOffset={8}
        className="w-64 gap-0 overflow-hidden p-0"
        data-slot="account-token-quota-popover"
      >
        <div className="border-b border-border/70 px-3.5 py-2.5">
          <p className="text-caption font-medium">{t(($) => $.account_management.account_token_quota.title)}</p>
          <p className="mt-0.5 text-micro text-muted-foreground">
            {t(($) => $.account_management.account_token_quota.description)}
          </p>
        </div>
        <div className="space-y-2 px-3.5 py-3 text-caption tabular-nums">
          <div className="flex items-center justify-between gap-3">
            <span className="text-muted-foreground">{t(($) => $.account_management.account_token_quota.limit)}</span>
            <span className="font-medium">
              {quota.limit === null
                ? t(($) => $.account_management.account_token_quota.unlimited)
                : formatTokens(quota.limit)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-muted-foreground">{t(($) => $.account_management.account_token_quota.used)}</span>
            <span>{formatTokens(quota.used)}</span>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-muted-foreground">{t(($) => $.account_management.account_token_quota.remaining)}</span>
            <span className={low ? "font-medium text-destructive" : "font-medium text-foreground"}>
              {remaining === null
                ? t(($) => $.account_management.account_token_quota.unlimited)
                : formatTokens(remaining)}
            </span>
          </div>
          {totalQuota ? (
            <>
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted-foreground">
                  {t(($) => $.account_management.account_token_quota.allocated)}
                </span>
                <span>{formatTokens(totalQuota.allocated)}</span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted-foreground">
                  {t(($) => $.account_management.account_token_quota.allocatable)}
                </span>
                <span>
                  {availableToAllocate === null
                    ? t(($) => $.account_management.account_token_quota.unlimited)
                    : formatTokens(availableToAllocate)}
                </span>
              </div>
            </>
          ) : null}
          {percentLeft !== null ? (
            <div
              role="meter"
              aria-label={t(($) => $.account_management.account_token_quota.remaining)}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percentLeft}
              className="relative h-1 w-full overflow-hidden rounded-full bg-foreground/10"
            >
              <div
                className={low ? "h-full rounded-full bg-destructive" : "h-full rounded-full bg-foreground/55"}
                style={{ width: `${percentLeft}%` }}
              />
            </div>
          ) : null}
          {totalQuota && workspaceQuota ? (
            <div className="space-y-2 border-t border-border/60 pt-2">
              <p className="text-micro font-medium text-muted-foreground">
                {t(($) => $.account_management.account_token_quota.current_workspace)}
              </p>
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted-foreground">
                  {t(($) => $.account_management.account_token_quota.limit)}
                </span>
                <span>
                  {workspaceQuota.limit === null
                    ? t(($) => $.account_management.account_token_quota.unlimited)
                    : formatTokens(workspaceQuota.limit)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted-foreground">
                  {t(($) => $.account_management.account_token_quota.remaining)}
                </span>
                <span>
                  {workspaceRemaining === null
                    ? t(($) => $.account_management.account_token_quota.unlimited)
                    : formatTokens(workspaceRemaining)}
                </span>
              </div>
            </div>
          ) : null}
        </div>
        <div className="flex justify-end border-t border-border/60 bg-surface/35 px-3.5 py-2">
          <button
            type="button"
            onClick={openSettings}
            className="text-caption text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:underline"
          >
            {t(($) => $.account_management.account_token_quota.manage)}
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
