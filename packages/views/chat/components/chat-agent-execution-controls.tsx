"use client";

import { useEffect, useState } from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { SlidersHorizontal } from "@multica/ui/icons";
import { Slider } from "@multica/ui/components/ui/slider";
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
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
import { ThinkingSettingField } from "../../agents/components/inspector/thinking-prop-row";
import {
  findModelCapabilityEntry,
  thinkingLevelRequiredForProvider,
} from "../../agents/components/inspector/model-capability";
import { useExecutionControls } from "../../agents/components/inspector/use-execution-controls";
import { useT } from "../../i18n";
import { COMPOSER_PILL_CLASS } from "../../common/composer-styles";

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

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            className={`${COMPOSER_PILL_CLASS} flex shrink-0 items-center justify-center gap-1 bg-muted/70 px-2 transition-colors motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-solid aria-expanded:bg-muted`}
            aria-label={settingsLabel}
            title={settingsLabel}
          />
        }
      >
        <SlidersHorizontal className="size-3.5 text-muted-foreground" aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent side="top" align="end" sideOffset={6} className="w-80 gap-3 p-3">
        <PopoverHeader>
          <PopoverTitle className="text-label">{settingsLabel}</PopoverTitle>
        </PopoverHeader>
        <div className="space-y-3">
          <ModelPicker
            variant="field"
            runtimeId={agent.runtime_id}
            runtimeDefaultModel={runtimeDefaultModel}
            runtimeOnline={canDiscoverRuntimeModels}
            value={agent.model ?? ""}
            canEdit={canEdit.allowed}
            onChange={changeModel}
          />
          <ChatThinkingSlider
            label={thinkingLabel}
            runtimeId={agent.runtime_id}
            runtimeOnline={canDiscoverRuntimeModels}
            provider={runtime.provider}
            model={agent.model ?? ""}
            value={agent.thinking_level ?? ""}
            canEdit={canEdit.allowed}
            models={modelsResult?.models ?? []}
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
  runtimeId,
  runtimeOnline,
  provider,
  model,
  value,
  canEdit,
  models,
  onChange,
}: {
  label: string;
  runtimeId: string | null;
  runtimeOnline: boolean;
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
  if (levels.length < 2 || unknownValue) {
    return (
      <ThinkingSettingField
        label={label}
        runtimeId={runtimeId}
        runtimeOnline={runtimeOnline}
        provider={provider}
        model={model}
        value={value}
        canEdit={canEdit}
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
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-label font-medium">{label}</span>
        <span className="truncate text-caption text-muted-foreground">
          {options[draftIndex]?.label ?? options[selectedIndex]?.label}
        </span>
      </div>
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
      />
      <div className="flex items-start justify-between gap-2 text-micro text-muted-foreground">
        <span>{options[0]?.label}</span>
        <span className="text-right">{options[options.length - 1]?.label}</span>
      </div>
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
