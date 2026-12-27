"use client";

import { useEffect, useState } from "react";
import { ListTodo } from "@multica/ui/icons";
import { useQuery } from "@tanstack/react-query";
import { issueViewEverywhereOptions } from "@multica/core/issue-views/queries";
import { useWorkspaceId } from "@multica/core/hooks";
import type { IssueView } from "@multica/core/api/schemas";
import {
  PropertyPicker,
  PickerEmpty,
  PickerItem,
  PICKER_TRIGGER_CLASS,
} from "../../../issues/components/pickers/property-picker";
import { matchesPinyin } from "../../../editor/extensions/pinyin-match";
import { useT } from "../../../i18n";

export function IssueViewPicker({
  issueViewId,
  projectId,
  onUpdate,
  onSelect,
  triggerRender,
  align = "start",
  disabled = false,
}: {
  issueViewId: string | null | undefined;
  projectId?: string | null;
  onUpdate: (issueViewId: string | null) => void;
  onSelect?: (view: IssueView) => void;
  triggerRender?: React.ReactElement;
  align?: "start" | "center" | "end";
  disabled?: boolean;
}) {
  const { t } = useT("autopilots");
  const wsId = useWorkspaceId();
  const { data: views = [], isSuccess: viewsLoaded } = useQuery(
    issueViewEverywhereOptions(wsId),
  );
  const [filter, setFilter] = useState("");
  const [open, setOpen] = useState(false);
  const selectedId = issueViewId ?? null;
  const manualViews = views.filter(
    (view) =>
      view.assignment_mode === "manual" &&
      (projectId == null ||
        view.scope_type !== "project" ||
        view.scope_id === projectId),
  );
  const query = filter.trim().toLowerCase();
  const filtered = manualViews.filter(
    (view) =>
      view.name.toLowerCase().includes(query) || matchesPinyin(view.name, query),
  );
  const current = manualViews.find((view) => view.id === selectedId);

  useEffect(() => {
    if (!viewsLoaded || !selectedId) return;
    if (!manualViews.some((view) => view.id === selectedId)) {
      onUpdate(null);
    }
  }, [manualViews, onUpdate, selectedId, viewsLoaded]);

  const resolvedTriggerRender =
    triggerRender ?? (
      <button
        type="button"
        disabled={disabled}
        className={PICKER_TRIGGER_CLASS}
      />
    );

  return (
    <PropertyPicker
      open={disabled ? false : open}
      onOpenChange={disabled ? () => {} : setOpen}
      width="w-64"
      align={align}
      searchable
      searchPlaceholder={t(($) => $.dialog.view_search_placeholder)}
      onSearchChange={setFilter}
      triggerRender={resolvedTriggerRender}
      trigger={
        current ? (
          <>
            <ListTodo className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate">{current.name}</span>
          </>
        ) : (
          <>
            <ListTodo className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate">{t(($) => $.dialog.no_view)}</span>
          </>
        )
      }
    >
      <PickerItem
        emptyValue
        selected={selectedId === null}
        onClick={() => {
          onUpdate(null);
          setOpen(false);
        }}
      >
        <ListTodo className="h-3.5 w-3.5 text-muted-foreground" />
        <span className="text-muted-foreground">{t(($) => $.dialog.no_view)}</span>
      </PickerItem>
      {filtered.map((view) => (
        <PickerItem
          key={view.id}
          selected={view.id === selectedId}
          truncationTooltip={view.name}
          onClick={() => {
            onUpdate(view.id);
            onSelect?.(view);
            setOpen(false);
          }}
        >
          <ListTodo className="h-3.5 w-3.5 text-muted-foreground" />
          <span className="truncate">{view.name}</span>
        </PickerItem>
      ))}
      {manualViews.length === 0 && (
        <div className="px-2 py-1.5 text-caption text-muted-foreground">
          {t(($) => $.dialog.view_empty)}
        </div>
      )}
      {manualViews.length > 0 && filtered.length === 0 && query && <PickerEmpty />}
    </PropertyPicker>
  );
}
