"use client";

import { useEffect, useState } from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { RotateCcw, SlidersHorizontal, Sparkles } from "@multica/ui/icons";
import { Slider } from "@multica/ui/components/ui/slider";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { cn } from "@multica/ui/lib/utils";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@multica/ui/components/ui/popover";
import { toast } from "sonner";
import type {
  Agent,
  RuntimeModel,
  RuntimeModelThinkingLevel,
  UpdateAgentRequest,
} from "@multica/core/types";
import { api } from "@multica/core/api";
import { useWorkspaceId } from "@multica/core/hooks";
import { useAgentPermissions } from "@multica/core/permissions";
import { runtimeListOptions, runtimeModelsOptions } from "@multica/core/runtimes";
import {
  cacheAgentResponse,
  workspaceKeys,
} from "@multica/core/workspace/queries";
import { ModelPicker } from "../../agents/components/inspector/model-picker";
import { ThinkingPicker } from "../../agents/components/inspector/thinking-picker";
import {
  findModelCapabilityEntry,
  thinkingLevelRequiredForProvider,
} from "../../agents/components/inspector/model-capability";
import { runtimeModelOptions } from "../../agents/components/runtime-model-options";
import { useExecutionControls } from "../../agents/components/inspector/use-execution-controls";
import { useT } from "../../i18n";

const REASONING_ACCENT =
  "color-mix(in oklab, var(--brand) 45%, var(--destructive) 55%)";
const REASONING_TRACK = [
  "radial-gradient(circle, color-mix(in srgb, var(--brand-foreground) 78%, transparent) 0 1px, transparent 1.5px)",
  "radial-gradient(circle, color-mix(in srgb, var(--brand-foreground) 55%, transparent) 0 1px, transparent 1.5px)",
  `linear-gradient(90deg, var(--brand) 0%, ${REASONING_ACCENT} 100%)`,
].join(", ");

/**
 * Compact execution settings for the chat composer. The values are agent
 * settings, so a change applies to the next run and is shared by every chat
 * surface that uses this agent.
 *
 * The outer component intentionally has no hooks. Chat can render it while the
 * agent list is still loading, then mount the hooked implementation once an
 * agent is available without changing hook order in the parent.
 */
export function ChatAgentExecutionControls({
  agent,
  userId,
  enabled = true,
}: {
  agent: Agent | null;
  userId: string | null | undefined;
  enabled?: boolean;
}) {
  if (!enabled || !agent?.runtime_id) return null;
  return <ChatAgentExecutionControlsInner agent={agent} userId={userId ?? null} />;
}

function ChatAgentExecutionControlsInner({
  agent,
  userId,
}: {
  agent: Agent;
  userId: string | null;
}) {
  const { t } = useT("agents");
  const wsId = useWorkspaceId();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [agent.id]);
  const { data: runtimes = [] } = useQuery(runtimeListOptions(wsId));
  const runtime = runtimes.find((candidate) => candidate.id === agent.runtime_id) ?? null;
  const { canEdit } = useAgentPermissions(agent, wsId);
  const updateFailureMessage = t(($) => $.detail.update_failed_toast);
  const {
    qoderRuntime,
    canDiscoverRuntimeModels,
    runtimeDefaultModel,
    changeModel,
  } = useExecutionControls({
    agent,
    runtime,
    runtimes,
    currentUserId: userId,
    update: async (data) => {
      await updateAgent(queryClient, wsId, agent.id, data, updateFailureMessage);
    },
  });
  const { data: modelsResult } = useQuery(
    runtimeModelsOptions(canDiscoverRuntimeModels ? agent.runtime_id : null),
  );

  if (!runtime || qoderRuntime) return null;

  const modelLabel = t(($) => $.inspector.prop_model);
  const thinkingLabel = t(($) => $.inspector.prop_thinking);
  const settingsLabel = `${modelLabel} / ${thinkingLabel}`;
  const models = modelsResult?.models ?? [];
  const configuredModel = runtimeDefaultModel?.trim() || "";
  const selectedModelId = agent.model || configuredModel;
  const selectedModelLabel =
    runtimeModelOptions(configuredModel, modelsResult?.models).find(
      (model) => model.id === selectedModelId,
    )?.label ||
    selectedModelId ||
    t(($) => $.pickers.model_default);
  const modelEntry = pickModelEntry(models, agent.model ?? "", runtime.provider);
  const thinkingLevels = modelEntry?.thinking?.supported_levels ?? [];
  const thinkingRequired = thinkingLevelRequiredForProvider(runtime.provider);
  const thinkingValue = agent.thinking_level ?? "";
  const defaultThinkingLabel = t(($) => $.pickers.thinking_default);
  const selectedThinkingLabel = thinkingValue
    ? thinkingLevels.find((level) => level.value === thinkingValue)?.label ?? thinkingValue
    : thinkingRequired
      ? thinkingLevels.find((level) => level.value === modelEntry?.thinking?.default_level)?.label ??
        defaultThinkingLabel
      : defaultThinkingLabel;
  const canResetThinking =
    canEdit.allowed && !!thinkingValue && (!thinkingRequired || thinkingLevels.length === 0);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            // eslint-disable-next-line no-restricted-syntax -- circular compact chat model trigger
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-solid aria-expanded:bg-muted motion-reduce:transition-none @min-[34rem]/chat-composer:h-9 @min-[34rem]/chat-composer:w-auto @min-[34rem]/chat-composer:justify-start @min-[34rem]/chat-composer:gap-1.5 @min-[34rem]/chat-composer:px-2.5"
            aria-label={settingsLabel}
            title={settingsLabel}
          />
        }
      >
        <SlidersHorizontal
          className="size-4 text-muted-foreground @min-[34rem]/chat-composer:hidden"
          aria-hidden="true"
        />
        <span className="hidden min-w-0 items-center gap-1.5 @min-[34rem]/chat-composer:inline-flex">
          <span className="max-w-36 truncate text-body font-normal text-foreground">
            {selectedModelLabel}
          </span>
          {thinkingValue && (
            <span
              className="shrink-0 text-body font-medium"
              style={{ color: REASONING_ACCENT }}
            >
              {selectedThinkingLabel}
            </span>
          )}
        </span>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        sideOffset={8}
        aria-label={settingsLabel}
        className="w-[19.5rem] max-w-[calc(100vw-2rem)] gap-0 overflow-hidden rounded-3xl border border-surface-border bg-surface-raised p-0 shadow-floating"
      >
        <div className="relative flex min-w-0 flex-col items-center gap-1 px-12 pb-3 pt-3.5">
          <Sparkles
            className="absolute left-4 top-4 size-4"
            style={{ color: REASONING_ACCENT }}
            aria-hidden="true"
          />
          <IconButton
            label={t(($) => $.pickers.thinking_clear_title)}
            disabled={!canResetThinking}
            onClick={() => {
              void updateAgent(queryClient, wsId, agent.id, {
                thinking_level: "",
              }, updateFailureMessage);
            }}
            className="absolute right-2.5 top-2.5 size-8 text-muted-foreground"
          >
            <RotateCcw className="size-4" />
          </IconButton>
          <span
            className={cn(
              "max-w-full truncate text-title-sm font-semibold leading-6",
              !thinkingValue && "text-muted-foreground",
            )}
            style={thinkingValue ? { color: REASONING_ACCENT } : undefined}
          >
            {selectedThinkingLabel}
          </span>
          <ModelPicker
            variant="compact"
            showLabel={false}
            runtimeId={agent.runtime_id}
            runtimeDefaultModel={runtimeDefaultModel}
            runtimeOnline={canDiscoverRuntimeModels}
            value={agent.model ?? ""}
            canEdit={canEdit.allowed}
            onChange={changeModel}
          />
        </div>
        <div className="px-4 pb-5 pt-1">
          <ChatThinkingSlider
            label={thinkingLabel}
            provider={runtime.provider}
            model={agent.model ?? ""}
            value={thinkingValue}
            canEdit={canEdit.allowed}
            models={models}
            onChange={(thinkingLevel) =>
              void updateAgent(queryClient, wsId, agent.id, {
                thinking_level: thinkingLevel,
              }, updateFailureMessage)
            }
          />
        </div>
      </PopoverContent>
    </Popover>
  );
}

function ChatThinkingSlider({
  label,
  provider,
  model,
  value,
  canEdit,
  models,
  onChange,
}: {
  label: string;
  provider: string;
  model: string;
  value: string;
  canEdit: boolean;
  models: RuntimeModel[];
  onChange: (next: string) => Promise<void> | void;
}) {
  const { t } = useT("agents");
  const entry = pickModelEntry(models, model, provider);
  const levels = entry?.thinking?.supported_levels ?? [];
  const required = thinkingLevelRequiredForProvider(provider);
  const defaultLevel = entry?.thinking?.default_level ?? "";
  const unknownValue = value && !levels.some((level) => level.value === value);

  // Keep the existing picker for an unknown or undiscovered capability so a
  // stale saved token can still be inspected and cleared safely.
  if (levels.length === 0 && !value) return null;
  if (levels.length < 2 || unknownValue) {
    return (
      <ThinkingPicker
        variant="field"
        showLabel={false}
        value={value}
        levels={levels}
        canEdit={canEdit}
        allowClear={!required || levels.length === 0}
        onChange={onChange}
      />
    );
  }

  const options: RuntimeModelThinkingLevel[] = required
    ? levels
    : [
        { value: "", label: t(($) => $.pickers.thinking_default) },
        ...levels,
      ];
  const selectedIndex = Math.max(
    0,
    options.findIndex(
      (option) => option.value === (value || (required ? defaultLevel : "")),
    ),
  );

  return (
    <ThinkingSliderField
      label={label}
      options={options}
      selectedIndex={selectedIndex}
      canEdit={canEdit}
      onChange={(index) => onChange(options[index]?.value ?? "")}
    />
  );
}

function ThinkingSliderField({
  label,
  options,
  selectedIndex,
  canEdit,
  onChange,
}: {
  label: string;
  options: RuntimeModelThinkingLevel[];
  selectedIndex: number;
  canEdit: boolean;
  onChange: (index: number) => void;
}) {
  const [draftIndex, setDraftIndex] = useState(selectedIndex);
  useEffect(() => setDraftIndex(selectedIndex), [selectedIndex]);

  const readIndex = (next: number | readonly number[]) => {
    const index = Array.isArray(next) ? next[0] : next;
    return typeof index === "number" ? Math.round(index) : selectedIndex;
  };

  return (
    <div className={cn("relative py-2", !canEdit && "opacity-60")}>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-1/2 h-4 -translate-y-1/2 rounded-full"
        style={{
          backgroundImage: REASONING_TRACK,
          backgroundSize: "34px 100%, 53px 100%, 100% 100%",
          backgroundPosition: "0 0, 13px 0, 0 0",
        }}
      />
      <Slider
        aria-label={label}
        min={0}
        max={Math.max(0, options.length - 1)}
        step={1}
        value={[draftIndex]}
        disabled={!canEdit}
        onValueChange={(next) => setDraftIndex(readIndex(next))}
        onValueCommitted={(next) => {
          const nextIndex = readIndex(next);
          if (nextIndex !== selectedIndex) onChange(nextIndex);
        }}
        className={cn(
          "relative",
          "[&_[data-slot=slider-track]]:h-4 [&_[data-slot=slider-track]]:bg-transparent",
          "[&_[data-slot=slider-range]]:bg-transparent",
          "[&_[data-slot=slider-thumb]]:size-6 [&_[data-slot=slider-thumb]]:border-0 [&_[data-slot=slider-thumb]]:bg-surface [&_[data-slot=slider-thumb]]:shadow-menu",
        )}
      />
    </div>
  );
}

function pickModelEntry(
  models: RuntimeModel[],
  model: string,
  provider: string,
): RuntimeModel | undefined {
  if (model) return findModelCapabilityEntry(models, model, provider);
  if (provider === "codex" || provider === "omp") return undefined;
  return models.find((candidate) => candidate.default) ?? models[0];
}

async function updateAgent(
  queryClient: QueryClient,
  wsId: string,
  agentId: string,
  data: Record<string, unknown>,
  updateFailureMessage: string,
) {
  const queryKey = workspaceKeys.agents(wsId);
  const detailQueryKey = workspaceKeys.agent(wsId, agentId);
  const previousListAgent = queryClient
    .getQueryData<Agent[]>(queryKey)
    ?.find((candidate) => candidate.id === agentId);
  const previousDetailAgent = queryClient.getQueryData<Agent>(detailQueryKey);
  const previousListFields = previousFields(previousListAgent, data);
  const previousDetailFields = previousFields(previousDetailAgent, data);

  queryClient.setQueryData<Agent[]>(queryKey, (current) =>
    current?.map((candidate) =>
      candidate.id === agentId ? ({ ...candidate, ...data } as Agent) : candidate,
    ),
  );
  queryClient.setQueryData<Agent>(detailQueryKey, (current) =>
    current ? ({ ...current, ...data } as Agent) : current,
  );

  try {
    const updatedAgent = await api.updateAgent(agentId, data as UpdateAgentRequest);
    cacheAgentResponse(queryClient, wsId, updatedAgent, { insertIntoList: false });
    void queryClient.invalidateQueries({ queryKey });
    void queryClient.invalidateQueries({ queryKey: detailQueryKey });
  } catch (error) {
    queryClient.setQueryData<Agent[]>(queryKey, (current) =>
      current?.map((candidate) =>
        candidate.id === agentId
          ? ({ ...candidate, ...previousListFields } as Agent)
          : candidate,
      ),
    );
    queryClient.setQueryData<Agent>(detailQueryKey, (current) =>
      current ? ({ ...current, ...previousDetailFields } as Agent) : current,
    );
    void queryClient.invalidateQueries({ queryKey });
    void queryClient.invalidateQueries({ queryKey: detailQueryKey });
    toast.error(
      error instanceof Error && error.message.trim()
        ? error.message
        : updateFailureMessage,
    );
  }
}

function previousFields(
  agent: Agent | undefined,
  data: Record<string, unknown>,
): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  if (!agent) return fields;
  const source = agent as unknown as Record<string, unknown>;
  for (const key of Object.keys(data)) fields[key] = source[key];
  return fields;
}
