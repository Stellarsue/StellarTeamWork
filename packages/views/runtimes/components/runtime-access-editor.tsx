"use client";

import { useId, useMemo, useState, type ComponentProps } from "react";
import { motion } from "motion/react";
import { useReducedMotion } from "@multica/core/appearance";
import { UI_INDICATOR_SPRING } from "@multica/ui/lib/motion";
import { Globe, Lock, Users } from "@multica/ui/icons";
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { AgentRuntime } from "@multica/core/types";
import { useWorkspaceId } from "@multica/core/hooks";
import { parseTokenLimitInput, remainingAccountTokens } from "@multica/core/workspace";
import { memberListOptions, workspaceKeys } from "@multica/core/workspace/queries";
import { api } from "@multica/core/api";
import { useUpdateRuntime } from "@multica/core/runtimes/mutations";
import { refreshFeaturesOnLockedError, usePaidFeatureAccess } from "@multica/core/billing";
import { Button } from "@multica/ui/components/ui/button";
import { Checkbox } from "@multica/ui/components/ui/checkbox";
import { Input } from "@multica/ui/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@multica/ui/components/ui/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@multica/ui/components/ui/tooltip";
import { ActorAvatar } from "../../common/actor-avatar";
import {
  PaidFeatureNotice,
  PaidFeatureUpgradeBadge,
  usePaidFeatureErrorMessage,
} from "../../billing";
import { useT } from "../../i18n";
import { formatTokens } from "../utils";
import {
  RevokeRuntimeAccessDialog,
  parseRuntimeAccessRevocationPlan,
  type RuntimeAccessRevocationPlan,
} from "./revoke-runtime-access-dialog";

export type RuntimeAccessScope = "private" | "public" | "members";

// Below this size the member list fits without scrolling, so a search field
// would only add noise.
const MEMBER_SEARCH_THRESHOLD = 7;

export const SCOPE_ICON = { private: Lock, public: Globe, members: Users } as const;

export function runtimeAccessScope(runtime: AgentRuntime): RuntimeAccessScope {
  if (runtime.visibility === "public") return "public";
  return (runtime.shared_with?.length ?? 0) > 0 ? "members" : "private";
}

export function RuntimeAccessReadout({ runtime }: { runtime: AgentRuntime }) {
  const { t } = useT("runtimes");
  const scope = runtimeAccessScope(runtime);
  const Icon = SCOPE_ICON[scope];
  return (
    <Tooltip>
      <TooltipTrigger render={
        <span className="inline-flex items-center gap-1.5 rounded-md border bg-muted/30 px-2 py-1.5 text-caption">
          <Icon className="h-3 w-3 text-muted-foreground" />
          <span className="font-medium">{t(($) => $.detail.visibility_label[scope])}</span>
        </span>
      } />
      <TooltipContent>{t(($) => $.detail.visibility_hint_readonly[scope])}</TooltipContent>
    </Tooltip>
  );
}

/**
 * The owner's access controls, shared by the detail page's editor and the
 * runtime list's menu. Private and Public apply in one call; restricting
 * access goes through the reviewed revocation dialog when the server reports
 * affected agents or runs, so the caller must render `revokeDialog`.
 */
export function useRuntimeAccess(runtime: AgentRuntime) {
  const { t } = useT("runtimes");
  const wsId = useWorkspaceId();
  const { data: members = [] } = useQuery(memberListOptions(wsId));
  const updateRuntime = useUpdateRuntime(wsId);
  const qc = useQueryClient();
  const paidFeatureError = usePaidFeatureErrorMessage();
  const current = runtimeAccessScope(runtime);
  const persisted = useMemo(() => runtime.shared_with ?? [], [runtime.shared_with]);
  // Without the paid feature a runtime keeps the members it is shared with:
  // they can be removed and the runtime made private or public, but nobody
  // can be added, and a runtime without a list cannot get one.
  const memberSharing = usePaidFeatureAccess(wsId, "runtime_member_sharing", {
    hasExistingConfig: current === "members",
  });
  const membersDisabled = !memberSharing.canAdd && current !== "members";
  const [revokePlan, setRevokePlan] = useState<RuntimeAccessRevocationPlan | null>(null);
  const [revokeOpen, setRevokeOpen] = useState(false);
  const [revokeMembers, setRevokeMembers] = useState<string[]>([]);

  const recipients = useMemo(
    () => members.filter((member) => persisted.includes(member.user_id)),
    [members, persisted],
  );
  const candidates = useMemo(
    () => members.filter((member) =>
      member.user_id !== runtime.owner_id &&
      (memberSharing.canAdd || persisted.includes(member.user_id))),
    [members, runtime.owner_id, memberSharing.canAdd, persisted],
  );

  const apply = async (scope: RuntimeAccessScope, sharedWith: string[], onApplied?: () => void) => {
    try {
      await updateRuntime.mutateAsync({
        runtimeId: runtime.id,
        patch: { visibility: scope === "public" ? "public" : "private", shared_with: sharedWith },
      });
      onApplied?.();
      toast.success(t(($) => $.detail.visibility_toast_updated, {
        visibility: t(($) => $.detail.visibility_label[scope]),
      }));
    } catch (err) {
      const plan = parseRuntimeAccessRevocationPlan(err);
      if (plan) {
        onApplied?.();
        setRevokeMembers(sharedWith);
        setRevokePlan(plan);
        setRevokeOpen(true);
        return;
      }
      refreshFeaturesOnLockedError(qc, wsId, err);
      toast.error(paidFeatureError(err, err instanceof Error && err.message ? err.message : t(($) => $.detail.visibility_toast_failed)));
    }
  };

  return {
    wsId,
    current,
    persisted,
    recipients,
    candidates,
    memberSharing,
    membersDisabled,
    saving: updateRuntime.isPending,
    disabled: updateRuntime.isPending || revokeOpen,
    apply,
    revokeDialog: (
      <RevokeRuntimeAccessDialog open={revokeOpen} onOpenChange={setRevokeOpen}
        runtime={runtime} wsId={wsId} initialPlan={revokePlan} sharedWith={revokeMembers} />
    ),
  };
}

/**
 * Owner-only access control on the detail page. Choosing members opens a
 * draft popover that persists only on Save, so a partial selection is never
 * shared.
 */
export function RuntimeAccessEditor({
  runtime,
  showTokenQuota = false,
}: {
  runtime: AgentRuntime;
  /** Workspace admins can set the account-wide token cap while sharing. */
  showTokenQuota?: boolean;
}) {
  const { t } = useT("runtimes");
  const qc = useQueryClient();
  const {
    wsId, current, persisted, recipients, candidates, memberSharing, membersDisabled,
    saving, disabled, apply, revokeDialog,
  } = useRuntimeAccess(runtime);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [quotaSaving, setQuotaSaving] = useState(false);
  const scopeIndicatorId = useId();
  const reduceMotion = useReducedMotion();
  const busy = saving || quotaSaving;

  const saveMembers = async (ids: string[], quotaChanges: MemberTokenQuotaChange[]) => {
    if (quotaChanges.length === 0) {
      await apply("members", ids, () => setPickerOpen(false));
      return;
    }
    setQuotaSaving(true);
    try {
      try {
        await Promise.all(
          quotaChanges.map((change) =>
            api.setMemberTokenQuota(wsId, change.userId, change.tokenLimit),
          ),
        );
      } catch {
        // A batch may have persisted a prefix of the quota changes. Refresh so
        // the inputs and remaining-token readouts show what the server kept.
        await qc.invalidateQueries({ queryKey: workspaceKeys.members(wsId) });
        toast.error(t(($) => $.detail.token_quota_save_failed));
        return;
      }
      await qc.invalidateQueries({ queryKey: workspaceKeys.members(wsId) });
      await apply("members", ids, () => setPickerOpen(false));
    } finally {
      setQuotaSaving(false);
    }
  };

  return (
    <div className="space-y-2">
      <div
        role="group"
        aria-label={t(($) => $.detail.diagnostics_visibility)}
        className="flex w-full items-center gap-0.5 rounded-md bg-muted p-0.5"
      >
        {(["private", "public"] as const).map((scope) => (
          <ScopeButton
            key={scope}
            scope={scope}
            active={current === scope}
            disabled={disabled || busy}
            indicatorId={scopeIndicatorId}
            reduceMotion={reduceMotion}
            onClick={() => {
              if (current !== scope) apply(scope, []);
            }}
          />
        ))}
        <Popover
          open={pickerOpen}
          onOpenChange={(open) => setPickerOpen(open && !disabled && !busy && !membersDisabled)}
        >
          <PopoverTrigger
            render={
              <ScopeButton
                scope="members"
                active={current === "members"}
                disabled={disabled || busy || membersDisabled}
                indicatorId={scopeIndicatorId}
                reduceMotion={reduceMotion}
              />
            }
          />
          <PopoverContent
            align="end"
            className={showTokenQuota ? "w-[min(26rem,calc(100vw-2rem))] p-0" : "w-72 p-0"}
          >
            {pickerOpen ? (
              <MemberPicker
                members={candidates}
                initial={persisted}
                saving={busy}
                onCancel={() => setPickerOpen(false)}
                onSave={showTokenQuota
                  ? saveMembers
                  : (ids) => void apply("members", ids, () => setPickerOpen(false))}
                showTokenQuota={showTokenQuota}
              />
            ) : null}
          </PopoverContent>
        </Popover>
      </div>
      {current === "members" ? (
        <button
          type="button"
          disabled={disabled}
          onClick={() => setPickerOpen(true)}
          className="group flex w-full items-center gap-2 rounded-md px-1 py-1 text-left text-caption text-muted-foreground hover:bg-muted hover:text-foreground disabled:pointer-events-none"
        >
          <span className="flex shrink-0 -space-x-1.5">
            {recipients.slice(0, 4).map((member) => (
              <ActorAvatar key={member.user_id} actorType="member" actorId={member.user_id} size="xs" />
            ))}
          </span>
          <span className="min-w-0 truncate">
            {recipients.length > 0
              ? recipients.map((member) => member.name).join(", ")
              : t(($) => $.detail.visibility_members_count, { count: persisted.length })}
          </span>
          <span className="ml-auto shrink-0 font-medium text-foreground">
            {t(($) => $.detail.visibility_members_edit)}
          </span>
        </button>
      ) : null}
      {memberSharing.state === "read_only" || memberSharing.state === "unavailable" ? (
        // The badge sits with the notice, not in the scope switcher: the
        // properties column is too narrow for both without truncating labels.
        <div className="flex items-start justify-between gap-2">
          <PaidFeatureNotice state={memberSharing.state} feature="runtime_member_sharing" workspaceId={wsId} />
          <PaidFeatureUpgradeBadge feature="runtime_member_sharing" className="shrink-0" />
        </div>
      ) : null}
      {revokeDialog}
    </div>
  );
}

function ScopeButton({
  scope,
  active,
  disabled,
  indicatorId,
  reduceMotion,
  ...props
}: {
  scope: RuntimeAccessScope;
  active: boolean;
  disabled: boolean;
  indicatorId: string;
  reduceMotion: boolean;
} & ComponentProps<"button">) {
  const { t } = useT("runtimes");
  const Icon = SCOPE_ICON[scope];
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            {...props}
            aria-pressed={active}
            disabled={disabled}
            className={`relative inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xs px-2 py-1 text-caption font-medium transition-colors ${
              active
                ? "text-foreground"
                : "text-muted-foreground hover:text-foreground"
            } disabled:cursor-not-allowed disabled:opacity-60`}
          >
            {active && (
              <motion.span
                layoutId={indicatorId}
                transition={reduceMotion ? { duration: 0 } : UI_INDICATOR_SPRING}
                aria-hidden="true"
                data-slot="scope-indicator"
                className="pointer-events-none absolute inset-0 rounded-xs bg-background shadow-surface"
              />
            )}
            <Icon className="relative z-10 size-3 shrink-0" aria-hidden="true" />
            <span className="relative z-10 truncate">{t(($) => $.detail.visibility_choice[scope])}</span>
          </button>
        }
      />
      <TooltipContent>{t(($) => $.detail.visibility_hint[scope])}</TooltipContent>
    </Tooltip>
  );
}

export interface MemberTokenQuotaChange {
  userId: string;
  tokenLimit: number | null;
}

interface MemberPickerMember {
  user_id: string;
  name: string;
  token_quota?: { limit: number | null; used: number };
  user_token_quota?: { limit: number | null; used: number; allocated: number };
}

export function MemberPicker({
  members,
  initial,
  saving,
  onCancel,
  onSave,
  title,
  allowEmpty = false,
  scopeChange = false,
  showTokenQuota = false,
}: {
  members: MemberPickerMember[];
  initial: string[];
  saving: boolean;
  onCancel: () => void;
  onSave: (ids: string[], quotaChanges: MemberTokenQuotaChange[]) => void;
  /** Defaults to the runtime's "Share with members". */
  title?: string;
  /** Whether saving nobody is a valid list. */
  allowEmpty?: boolean;
  /** Saving also switches the access scope, so an unchanged list still saves. */
  scopeChange?: boolean;
  /** Let workspace admins set each account's workspace-wide token cap here. */
  showTokenQuota?: boolean;
}) {
  const { t } = useT("runtimes");
  const { t: tc } = useT("common");
  const [selected, setSelected] = useState(initial);
  const [query, setQuery] = useState("");
  // Only edited fields live in local state, so a late member refresh keeps the
  // server value as the baseline instead of looking like a pending clear.
  const [limits, setLimits] = useState<Record<string, string>>({});
  const rawLimitFor = (member: MemberPickerMember) =>
    limits[member.user_id] ??
    (member.token_quota?.limit === null || member.token_quota?.limit === undefined
      ? ""
      : String(member.token_quota.limit));
  const needle = query.trim().toLowerCase();
  const visible = needle
    ? members.filter((member) => member.name.toLowerCase().includes(needle))
    : members;
  // Order-insensitive: the server stores the list sorted.
  const dirty = selected.length !== initial.length || selected.some((id) => !initial.includes(id));

  const parsedLimits = useMemo(
    () => Object.fromEntries(members.map((member) => [
      member.user_id,
      parseTokenLimitInput(
        limits[member.user_id] ??
        (member.token_quota?.limit === null || member.token_quota?.limit === undefined
          ? ""
          : String(member.token_quota.limit)),
      ),
    ])) as Record<string, ReturnType<typeof parseTokenLimitInput>>,
    [members, limits],
  );
  const invalidQuota = showTokenQuota && selected.some((id) => {
    const parsed = parsedLimits[id];
    return parsed !== undefined && !parsed.valid;
  });
  const maxWorkspaceLimitFor = (member: MemberPickerMember): number | null => {
    const globalQuota = member.user_token_quota;
    if (!globalQuota || globalQuota.limit === null) return null;
    const currentLimit = member.token_quota?.limit ?? 0;
    const otherAllocated = Math.max(globalQuota.allocated - currentLimit, 0);
    return Math.max(globalQuota.limit - otherAllocated, 0);
  };
  const invalidAllocation = showTokenQuota && selected.some((id) => {
    const member = members.find((candidate) => candidate.user_id === id);
    const parsed = parsedLimits[id];
    if (!member || !parsed?.valid || parsed.value === null) return false;
    const maxLimit = maxWorkspaceLimitFor(member);
    return maxLimit !== null && parsed.value > maxLimit;
  });
  // Only selected accounts are part of this runtime assignment. Unselected
  // rows keep their last saved quota untouched.
  const quotaChanges: MemberTokenQuotaChange[] = showTokenQuota
    ? members.flatMap((member) => {
        if (!selected.includes(member.user_id)) return [];
        const parsed = parsedLimits[member.user_id];
        if (!parsed?.valid) return [];
        if (parsed.value === (member.token_quota?.limit ?? null)) return [];
        return [{ userId: member.user_id, tokenLimit: parsed.value }];
      })
    : [];

  return (
    <div className="flex flex-col">
      <div className="space-y-2 border-b px-3 py-2.5">
        <p className="text-caption font-medium">{title ?? t(($) => $.detail.visibility_members_title)}</p>
        {showTokenQuota ? (
          <p className="text-micro leading-4 text-muted-foreground">
            {t(($) => $.detail.token_quota_note)}
          </p>
        ) : null}
        {invalidQuota ? (
          <p role="alert" className="text-micro text-destructive">
            {t(($) => $.detail.token_quota_invalid)}
          </p>
        ) : invalidAllocation ? (
          <p role="alert" className="text-micro text-destructive">
            {t(($) => $.detail.token_quota_allocation_exceeded)}
          </p>
        ) : null}
        {members.length >= MEMBER_SEARCH_THRESHOLD ? (
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t(($) => $.detail.visibility_members_search)}
            aria-label={t(($) => $.detail.visibility_members_search)}
            className="h-8"
            autoFocus
          />
        ) : null}
      </div>
      <div className={showTokenQuota ? "max-h-80 overflow-y-auto overscroll-contain py-1" : "max-h-64 overflow-y-auto overscroll-contain py-1"}>
        {members.length === 0 || visible.length === 0 ? (
          <p className="px-3 py-3 text-caption text-muted-foreground">
            {members.length === 0
              ? t(($) => $.detail.visibility_members_none)
              : t(($) => $.detail.visibility_members_no_match)}
          </p>
        ) : visible.map((member) => {
          const id = `runtime-share-${member.user_id}`;
          const isSelected = selected.includes(member.user_id);
          const parsed = parsedLimits[member.user_id] ?? { valid: true as const, value: null };
          const quota = member.token_quota;
          const used = quota?.used ?? 0;
          const globalQuota = member.user_token_quota;
          const previewLimit = parsed.valid ? parsed.value : (quota?.limit ?? null);
          const maxWorkspaceLimit = maxWorkspaceLimitFor(member);
          const overAllocation = parsed.valid && parsed.value !== null &&
            maxWorkspaceLimit !== null && parsed.value > maxWorkspaceLimit;
          const remaining = remainingAccountTokens(previewLimit, used);
          const globalRemaining = globalQuota
            ? remainingAccountTokens(globalQuota.limit, globalQuota.used)
            : null;
          const globalAvailable = globalQuota && globalQuota.limit !== null
            ? Math.max(globalQuota.limit - globalQuota.allocated, 0)
            : null;
          const globalLabel = !globalQuota
            ? t(($) => $.detail.token_quota_scope)
            : globalQuota.limit === null
              ? t(($) => $.detail.token_quota_user_unlimited)
              : t(($) => $.detail.token_quota_user_summary, {
                  remaining: formatTokens(globalRemaining ?? 0),
                  available: formatTokens(globalAvailable ?? 0),
                });
          const remainingLabel = remaining === null
            ? t(($) => $.detail.token_quota_unlimited)
            : t(($) => $.detail.token_quota_remaining, { remaining: formatTokens(remaining) });
          const usageTitle = remaining === null
            ? t(($) => $.detail.token_quota_usage_unlimited, { used: formatTokens(used) })
            : t(($) => $.detail.token_quota_usage, {
                used: formatTokens(used),
                remaining: formatTokens(remaining),
              });
          return (
            <div
              key={member.user_id}
              className={showTokenQuota
                ? "flex items-center gap-2 px-3 py-2 hover:bg-surface-hover"
                : "flex items-center gap-2 px-3 py-1.5 hover:bg-surface-hover"}
            >
              <Checkbox
                id={id}
                checked={isSelected}
                disabled={saving}
                onCheckedChange={(checked) => setSelected((ids) => checked === true
                  ? [...ids, member.user_id]
                  : ids.filter((value) => value !== member.user_id))}
              />
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <ActorAvatar actorType="member" actorId={member.user_id} size="sm" />
                <div className="min-w-0 flex-1">
                  <label htmlFor={id} className="block cursor-pointer truncate text-caption">
                    {member.name}
                  </label>
                  {showTokenQuota ? (
                    <span className="block truncate text-micro text-muted-foreground">
                      {globalLabel}
                    </span>
                  ) : null}
                </div>
              </div>
              {showTokenQuota ? (
                <div className="flex w-28 shrink-0 flex-col items-end gap-1">
                  <Input
                    type="text"
                    inputMode="numeric"
                    value={rawLimitFor(member)}
                    disabled={saving || !isSelected}
                    aria-invalid={!parsed.valid || overAllocation}
                    aria-label={t(($) => $.detail.token_quota_input, { name: member.name })}
                    placeholder={t(($) => $.detail.token_quota_placeholder)}
                    onChange={(event) => setLimits((current) => ({
                      ...current,
                      [member.user_id]: event.target.value,
                    }))}
                    className={`h-7 w-28 px-2 text-right text-caption tabular-nums ${parsed.valid && !overAllocation ? "" : "border-destructive"}`}
                  />
                  <span
                    title={usageTitle}
                    className="max-w-full truncate text-micro tabular-nums text-muted-foreground"
                  >
                    {remainingLabel}
                  </span>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      <div className="flex items-center justify-end gap-2 border-t px-3 py-2">
        <Button type="button" variant="outline" size="sm" onClick={onCancel} disabled={saving}>
          {tc(($) => $.cancel)}
        </Button>
        <Button
          type="button"
          size="sm"
          onClick={() => onSave(selected, quotaChanges)}
          disabled={
            saving ||
            (!dirty && quotaChanges.length === 0 && !scopeChange) ||
            invalidQuota ||
            invalidAllocation ||
            (!allowEmpty && selected.length === 0)
          }
          aria-busy={saving}
        >
          {showTokenQuota
            ? t(($) => $.detail.token_quota_save)
            : tc(($) => $.save)}
        </Button>
      </div>
    </div>
  );
}
