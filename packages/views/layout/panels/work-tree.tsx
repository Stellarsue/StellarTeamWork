"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  DndContext,
  PointerSensor,
  closestCenter,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
} from "@dnd-kit/core";
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { restrictToFirstScrollableAncestor, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { CSS } from "@dnd-kit/utilities";
import { BookOpenText, Copy, Folder, FolderInput, FolderKanban, FolderMinus, FolderOpen, History, MessageSquare, Plus, RefreshCw } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { IconButton } from "@multica/ui/components/common/icon-button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { issueKeys, issueTableFacetsOptions, sidebarIssuesOptions } from "@multica/core/issues/queries";
import { filterDependencyState, statusCatalogSource } from "@multica/core/issues/surface/filter-dependency";
import {
  NO_PROJECT_FACET_KEY,
  NO_PROJECT_ORDER_ID,
  NO_PROJECT_SIDEBAR_SOURCE,
  SIDEBAR_FIRST_PAGE,
  noProjectCountRequest,
  noProjectSidebarRequest,
  projectSidebarRequest,
  projectSidebarSource,
  type SidebarIssuesRequest,
} from "@multica/core/issues/sidebar-list";
import { useSidebarProjectPrefs, useUpdateSidebarProjectPrefs } from "@multica/core/issues/sidebar-project-prefs";
import { openCreateIssueWithPreference } from "@multica/core/issues/stores/create-mode-store";
import { useSidebarKeptStore } from "@multica/core/issues/stores/sidebar-kept-store";
import { useSidebarTreeStore, type SidebarIssueSettings } from "@multica/core/issues/stores/sidebar-tree-store";
import { useModalStore } from "@multica/core/modals";
import { useCopyChatSession, useSetChatSessionProject } from "@multica/core/chat/mutations";
import { useWorkspacePaths } from "@multica/core/paths";
import { projectKeys } from "@multica/core/projects";
import {
  projectFolderTreeKey,
  sidebarProjectRowIds,
  sidebarProjectRows,
  type SidebarFolderChild,
  type SidebarFolderRow,
  type SidebarProjectRow,
} from "@multica/core/projects/folder-tree";
import type { ChatSession, Issue, ListIssuesResponse, Project } from "@multica/core/types";
import { useT } from "../../i18n";
import { RowActionsPointMenu, type RowActionItem } from "../../common/row-actions-menu";
import {
  PANEL_ROW_CLASS,
  PanelCount,
  PanelDisclosure,
  PanelLink,
  PanelList,
  PanelSection,
  isPathWithin,
  panelRowStateClass,
} from "../panel-nav";
import { ProjectIcon } from "../../projects/components/project-icon";
import { ProjectMenu } from "../../projects/components/project-row-actions";
import { getProjectFoldersExtension, useProjectFolders, type ProjectFolders } from "../../extensions";
import { shouldOpenRowMenu, useRowMenu } from "../../common/point-menu";
import { CollectionRowContext } from "../collection-list/row-context";
import { useDragClickGuard } from "../use-drag-click-guard";
import { ProjectsSectionSettings, SECTION_SETTINGS_REVEAL_CLASS } from "./sidebar-settings";
import { PrivateProjectLock, SidebarIssueList, TreeRow, TreeToggleRow } from "./sidebar-tree";
import {
  LOCAL_CODEX_INDEX_KEY,
  isLocalCodexProjectDescription,
  localCodexThreadHref,
  primeLocalCodexBridge,
  REMOTE_LOCAL_CODEX_THREADS_KEY,
  syncLocalCodexProject,
  type LocalCodexThread,
} from "../local-codex-projects";
import { useAppShell } from "../app-shell-context";
import { ProjectDevelopmentHistoryDialog } from "../project-development-history-dialog";
import { SessionKnowledgeDialog, type SessionKnowledgeSource } from "../session-knowledge-dialog";
import { toast } from "sonner";

const DRAG_MODIFIERS = [restrictToVerticalAxis, restrictToFirstScrollableAncestor];
const EMPTY_CHAT_SESSIONS: ChatSession[] = [];

function useExpanded(key: string) {
  const expanded = useSidebarTreeStore((s) => s.expanded.includes(key));
  const setExpanded = useSidebarTreeStore((s) => s.setExpanded);
  return [expanded, (next: boolean) => setExpanded(key, next)] as const;
}

function usePrefetch(wsId: string, source: string, request: SidebarIssuesRequest | null | undefined) {
  const qc = useQueryClient();
  return () => {
    if (request) void qc.prefetchQuery(sidebarIssuesOptions(wsId, source, request, SIDEBAR_FIRST_PAGE));
  };
}

export interface IssueInTree {
  /** `null` when no expanded row lists the issue. */
  issueId: string | null;
  /** The sidebar sources of the expanded rows that list or keep it. */
  sources: readonly string[];
}

const NOT_IN_TREE: IssueInTree = { issueId: null, sources: [] };

function hasPrefix(key: readonly unknown[], prefix: readonly unknown[]): boolean {
  return prefix.every((part, i) => key[i] === part);
}

/**
 * Whether a cache entry can change `useIssueInTree`'s answer: a sidebar list,
 * or the detail of an issue a list keeps.
 */
function readsIntoTree(wsId: string, key: readonly unknown[]): boolean {
  if (hasPrefix(key, issueKeys.sidebarAll(wsId))) return true;
  const detail = issueKeys.detail(wsId, "");
  if (key.length !== detail.length || !hasPrefix(key, detail.slice(0, -1))) return false;
  const id = key[detail.length - 1];
  return Object.values(useSidebarKeptStore.getState().held).some((held) => held.id === id);
}

/**
 * Where the expanded rows list or keep the issue under `ref` — its UUID, or
 * an identifier like `MUL-123` matched case-insensitively as the server does.
 */
export function useIssueInTree(wsId: string, ref: string | null): IssueInTree {
  const qc = useQueryClient();
  const cache = qc.getQueryCache();
  const subscribe = useCallback(
    (onChange: () => void) => {
      // Only events on the entries the answer reads. Opening an issue mounts
      // hundreds of observers elsewhere in the cache, and rescanning the
      // whole cache for each of them blocked the main thread for seconds,
      // more the longer the session had filled the cache (MUL-9375).
      const unsubscribeCache = cache.subscribe((event) => {
        if (readsIntoTree(wsId, event.query.queryKey)) onChange();
      });
      const unsubscribeKept = useSidebarKeptStore.subscribe(onChange);
      return () => {
        unsubscribeCache();
        unsubscribeKept();
      };
    },
    [cache, wsId],
  );
  // The snapshot is a string so an unchanged answer compares equal.
  const snapshot = useSyncExternalStore(subscribe, () => {
    if (!ref) return "";
    const identifier = ref.toUpperCase();
    const matches = (issue: Issue) => issue.id === ref || issue.identifier.toUpperCase() === identifier;
    const sourceAt = issueKeys.sidebarAll(wsId).length;
    const shown = (queryKey: readonly unknown[]) =>
      cache.findAll({ queryKey }).filter((query) => query.getObserversCount() > 0);
    let issueId: string | null = null;
    const sources = new Set<string>();
    for (const query of shown(issueKeys.sidebarAll(wsId))) {
      const issue = (query.state.data as ListIssuesResponse | undefined)?.issues?.find(matches);
      if (!issue) continue;
      issueId = issue.id;
      sources.add(String(query.queryKey[sourceAt]));
    }
    // A shown list keeps the open issue its query dropped (`useKeptActiveItem`).
    for (const [list, held] of Object.entries(useSidebarKeptStore.getState().held)) {
      const issue = qc.getQueryData<Issue>(issueKeys.detail(wsId, held.id));
      if (!issue || !matches(issue) || shown([...issueKeys.sidebarAll(wsId), list]).length === 0) continue;
      issueId = issue.id;
      sources.add(list);
    }
    return issueId ? [issueId, ...sources].join("\n") : "";
  });
  return useMemo(() => {
    if (!snapshot) return NOT_IN_TREE;
    const [issueId, ...sources] = snapshot.split("\n");
    return { issueId: issueId!, sources };
  }, [snapshot]);
}

interface ProjectsSectionProps {
  wsId: string;
  userId: string | undefined;
  pathname: string;
  /** Already filtered and ordered by the section's settings. */
  projects: readonly Project[];
  /** All accessible projects, including projects hidden by sidebar settings. */
  allProjects?: readonly Project[];
  totalProjects: number;
  plainRowsLit: boolean;
  activeIssueId: string | null;
  /** The one list that lights the open issue. */
  litSource: string | null;
  /** The row, a project's or "No project", that marks the open issue no list shows. */
  locatedSource: string | null;
  /** Chat sessions shown under their associated project row. */
  sessions?: readonly ChatSession[];
  /** The active chat session query parameter, when the chat page is open. */
  activeChatSessionId?: string | null;
  /** Read-only conversations from the imported local Codex project. */
  localCodexThreads?: readonly LocalCodexThread[];
  /** Maps a Stellarsue project id to its imported local Codex project id. */
  localCodexProjectLinks?: Readonly<Record<string, string>>;
}

export function ProjectsSection({
  wsId,
  userId,
  pathname,
  projects,
  totalProjects,
  plainRowsLit,
  activeIssueId,
  litSource,
  locatedSource,
  sessions = EMPTY_CHAT_SESSIONS,
  allProjects,
  activeChatSessionId = null,
  localCodexThreads = [],
  localCodexProjectLinks = {},
}: ProjectsSectionProps) {
  const { t } = useT("layout");
  const p = useWorkspacePaths();
  const collapsed = useSidebarTreeStore((s) => s.projectsCollapsed);
  const setCollapsed = useSidebarTreeStore((s) => s.setProjectsCollapsed);
  const setExpanded = useSidebarTreeStore((s) => s.setExpanded);
  const locate = useSidebarTreeStore((s) => s.locate);
  const { projectSettings, issueSettings, projectOrder } = useSidebarProjectPrefs(wsId);
  const updatePrefs = useUpdateSidebarProjectPrefs(wsId);
  const folders = useProjectFolders(wsId);
  const foldersExtension = getProjectFoldersExtension();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const { arm: armClickGuard, release: releaseClickGuard } = useDragClickGuard();
  const rows = useMemo(
    () => sidebarProjectRows(projects, folders.folders, folders.folderOf, projectSettings, projectOrder),
    [projects, folders.folders, folders.folderOf, projectSettings, projectOrder],
  );
  const topIds = useMemo(() => rows.map((row) => row.id), [rows]);
  const projectChoices = allProjects ?? projects;
  const placement = useMemo(() => projectRowPlacement(rows), [rows]);
  const collisionDetection = useMemo(
    () => projectCollisionDetection(placement, folders.canFile),
    [placement, folders.canFile],
  );
  const activeProjectId = plainRowsLit
    ? (projects.find((project) => isPathWithin(pathname, p.projectDetail(project.id)))?.id ?? null)
    : null;
  const [developmentHistoryProject, setDevelopmentHistoryProject] = useState<Project | null>(null);
  const [knowledgeSource, setKnowledgeSource] = useState<SessionKnowledgeSource | null>(null);

  // "Show in sidebar" on an issue opens the folders its project sits in.
  useEffect(() => {
    if (!locate) return;
    const path = folderPathTo(rows, (project) => projectSidebarSource(project.id) === locate.source);
    for (const folderId of path) setExpanded(projectFolderTreeKey(folderId), true);
  }, [locate, rows, setExpanded]);

  const { canFile, moveProject } = folders;

  const onDragEnd = useCallback(
    ({ active, over }: DragEndEvent) => {
      releaseClickGuard();
      if (!over) return;
      const activeId = String(active.id);
      const overId = String(over.id);
      const from = placement.get(activeId);
      if (!from) return;
      if (overId.startsWith(FOLDER_DROP_PREFIX)) {
        const folderId = overId.slice(FOLDER_DROP_PREFIX.length);
        if (canFile && from.kind === "project" && from.container !== folderId) moveProject(activeId, folderId);
        return;
      }
      if (activeId === overId) return;
      const to = placement.get(overId);
      if (!to) return;
      let order: string[];
      if (from.container === to.container) {
        order = reorderedRowIds(rows, from.container, activeId, overId);
      } else {
        if (from.kind !== "project" || (!canFile && to.container !== TOP_CONTAINER)) return;
        moveProject(activeId, to.container === TOP_CONTAINER ? null : to.container);
        order = sidebarProjectRowIds(rows).filter((id) => id !== activeId);
        order.splice(order.indexOf(overId), 0, activeId);
      }
      updatePrefs({
        // Rows the settings hide keep their relative place after the shown ones.
        projectOrder: [...order, ...projectOrder.filter((id) => !order.includes(id))],
        projectSettings: { ordering: "manual" },
      });
    },
    [rows, placement, projectOrder, releaseClickGuard, updatePrefs, canFile, moveProject],
  );

  const isOpenProject = (project: Project) =>
    project.id === activeProjectId || locatedSource === projectSidebarSource(project.id);

  const renderProject = (project: Project) => (
    <ProjectTreeItem
      key={project.id}
      wsId={wsId}
      userId={userId}
      project={project}
      projectChoices={projectChoices}
      active={activeProjectId === project.id}
      showCount={projectSettings.showCount}
      minimalIcon={projectSettings.minimalIcons}
      issueSettings={issueSettings}
      activeIssueId={litSource === projectSidebarSource(project.id) ? activeIssueId : null}
      openIssueId={activeIssueId}
      located={locatedSource === projectSidebarSource(project.id)}
      sessions={sessions.filter((session) => session.project_id === project.id && session.status === "active")}
      activeChatSessionId={activeChatSessionId}
      localCodexThreads={localCodexThreads.filter(
        (thread) =>
          thread.workspaceProjectId === project.id || thread.project === localCodexProjectLinks[project.id],
      )}
      localCodexProjectId={localCodexProjectLinks[project.id] ?? null}
      onViewDevelopmentHistory={setDevelopmentHistoryProject}
      onGenerateKnowledge={setKnowledgeSource}
    />
  );

  return (
    <PanelSection
      label={t(($) => $.nav.projects)}
      collapsed={collapsed}
      onCollapsedChange={setCollapsed}
      action={
        <>
          <ProjectsSectionSettings wsId={wsId} className={SECTION_SETTINGS_REVEAL_CLASS} />
          {foldersExtension ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <IconButton
                    label={t(($) => $.panels.work.new_project)}
                    size="icon-xs"
                    className="text-muted-foreground"
                  >
                    <Plus />
                  </IconButton>
                }
              />
              <DropdownMenuContent align="end" className="w-auto min-w-44">
                <DropdownMenuItem onClick={() => useModalStore.getState().open("create-project")}>
                  <FolderKanban className="size-3.5" />
                  {t(($) => $.panels.work.new_project)}
                </DropdownMenuItem>
                <foldersExtension.AddMenuItems />
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <IconButton
              label={t(($) => $.panels.work.new_project)}
              size="icon-xs"
              className="text-muted-foreground"
              onClick={() => useModalStore.getState().open("create-project")}
            >
              <Plus />
            </IconButton>
          )}
        </>
      }
    >
      <DndContext
        sensors={sensors}
        collisionDetection={collisionDetection}
        modifiers={DRAG_MODIFIERS}
        onDragStart={armClickGuard}
        onDragEnd={onDragEnd}
        onDragCancel={releaseClickGuard}
      >
        <SortableContext items={topIds} strategy={verticalListSortingStrategy}>
          <PanelList>
            {rows.map((row) =>
              row.kind === "no_project" ? (
                <NoProjectTreeItem
                  key={row.id}
                  wsId={wsId}
                  userId={userId}
                  showCount={projectSettings.showCount}
                  issueSettings={issueSettings}
                  activeIssueId={litSource === NO_PROJECT_SIDEBAR_SOURCE ? activeIssueId : null}
                  openIssueId={activeIssueId}
                  located={locatedSource === NO_PROJECT_SIDEBAR_SOURCE}
                  localCodexThreads={localCodexThreads.filter(
                    (thread) =>
                      !thread.workspaceProjectId &&
                      (!thread.project || !Object.values(localCodexProjectLinks).includes(thread.project)),
                  )}
                />
              ) : row.kind === "folder" ? (
                <ProjectFolderTreeItem
                  key={row.id}
                  row={row}
                  folders={folders}
                  isOpenProject={isOpenProject}
                  renderProject={renderProject}
                />
              ) : (
                renderProject(row.project)
              ),
            )}
          </PanelList>
        </SortableContext>
      </DndContext>
      <PanelList className="mt-px">
        {totalProjects === 0 ? (
          <li>
            <button
              type="button"
              className={cn(
                PANEL_ROW_CLASS,
                panelRowStateClass(false),
                "w-full text-caption text-muted-foreground [&_svg]:size-4 [&_svg]:shrink-0",
              )}
              onClick={() => useModalStore.getState().open("create-project")}
            >
              <Plus aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-left">
                {t(($) => $.panels.work.new_project)}
              </span>
            </button>
          </li>
        ) : (
          <PanelLink
            href={p.projects()}
            icon={<span className="size-4" aria-hidden />}
            label={t(($) => $.panels.work.all_projects, { count: totalProjects })}
            active={pathname === p.projects()}
            className="text-caption"
          />
        )}
      </PanelList>
      <ProjectDevelopmentHistoryDialog
        project={developmentHistoryProject}
        open={developmentHistoryProject !== null}
        onOpenChange={(open) => {
          if (!open) setDevelopmentHistoryProject(null);
        }}
      />
      <SessionKnowledgeDialog
        source={knowledgeSource}
        open={knowledgeSource !== null}
        onOpenChange={(open) => {
          if (!open) setKnowledgeSource(null);
        }}
      />
    </PanelSection>
  );
}

function RefreshLocalCodexProjectMenuItem({
  project,
  wsId,
}: {
  project: Project;
  wsId: string;
}) {
  const { t } = useT("layout");
  const queryClient = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);

  const refresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      // Start the loopback bridge while the menu click is still a user gesture.
      primeLocalCodexBridge();
      const synced = await syncLocalCodexProject(project);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: LOCAL_CODEX_INDEX_KEY }),
        queryClient.invalidateQueries({ queryKey: [...REMOTE_LOCAL_CODEX_THREADS_KEY, wsId] }),
        queryClient.invalidateQueries({ queryKey: projectKeys.developmentHistory(wsId, project.id) }),
      ]);
      toast.success(t(($) => $.sidebar.local_codex_sync_success, { count: synced }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <DropdownMenuItem disabled={refreshing} onClick={() => void refresh()}>
      <RefreshCw className={refreshing ? "animate-spin motion-reduce:animate-none" : undefined} />
      {t(($) => $.panels.work.development_history.refresh)}
    </DropdownMenuItem>
  );
}

/** The sortable list a row sits in: the top level, or a folder's id. */
const TOP_CONTAINER = "top";
/** A folder row's drop target for filing a project in it, apart from its sortable id. */
const FOLDER_DROP_PREFIX = "folder-drop:";

interface ProjectRowPlace {
  kind: SidebarProjectRow<Project>["kind"];
  container: string;
}

function projectRowPlacement(rows: readonly SidebarProjectRow<Project>[]): Map<string, ProjectRowPlace> {
  const placement = new Map<string, ProjectRowPlace>();
  const place = (list: readonly SidebarProjectRow<Project>[], container: string) => {
    for (const row of list) {
      placement.set(row.id, { kind: row.kind, container });
      if (row.kind === "folder") place(row.children, row.id);
    }
  };
  place(rows, TOP_CONTAINER);
  return placement;
}

/** The manual order to save after moving `activeId` to `overId`'s place among `container`'s rows. */
function reorderedRowIds(
  rows: readonly SidebarProjectRow<Project>[],
  container: string,
  activeId: string,
  overId: string,
): string[] {
  const walk = (list: readonly SidebarProjectRow<Project>[], id: string): string[] => {
    let ordered = list;
    if (id === container) {
      const ids = list.map((row) => row.id);
      ordered = arrayMove([...list], ids.indexOf(activeId), ids.indexOf(overId));
    }
    return ordered.flatMap((row) => (row.kind === "folder" ? [row.id, ...walk(row.children, row.id)] : [row.id]));
  };
  return walk(rows, TOP_CONTAINER);
}

/** The folders, outermost first, down to the first project `match` accepts; empty when none does. */
function folderPathTo(rows: readonly SidebarProjectRow<Project>[], match: (project: Project) => boolean): string[] {
  for (const row of rows) {
    if (row.kind !== "folder") continue;
    if (row.children.some((child) => child.kind === "project" && match(child.project))) return [row.id];
    const inner = folderPathTo(row.children, match);
    if (inner.length > 0) return [row.id, ...inner];
  }
  return [];
}

function folderHolds(row: SidebarFolderRow<Project>, match: (project: Project) => boolean): boolean {
  return row.children.some((child) => (child.kind === "project" ? match(child.project) : folderHolds(child, match)));
}

/**
 * A project held over a folder row files into that folder, when filing is
 * allowed. Otherwise rows sort among their neighbours, and a project dropped
 * among another list's rows moves to that list. Folders and "No project"
 * stay among their siblings, and a project sorts within its own folder
 * without its folder row in the way.
 */
const projectCollisionDetection = (
  placement: ReadonlyMap<string, ProjectRowPlace>,
  canFile: boolean,
): CollisionDetection => (args) => {
  const from = placement.get(String(args.active.id));
  const isProject = from?.kind === "project";
  if (isProject && canFile) {
    const into = pointerWithin({
      ...args,
      droppableContainers: args.droppableContainers.filter(
        (container) =>
          String(container.id).startsWith(FOLDER_DROP_PREFIX) &&
          String(container.id) !== FOLDER_DROP_PREFIX + from.container,
      ),
    });
    if (into.length > 0) return into;
  }
  return closestCenter({
    ...args,
    droppableContainers: args.droppableContainers.filter((container) => {
      if (String(container.id).startsWith(FOLDER_DROP_PREFIX)) return false;
      if (!isProject) return placement.get(String(container.id))?.container === from?.container;
      return container.id !== from.container;
    }),
  });
};

/**
 * A folder of projects and subfolders: it only expands, and what it holds
 * sits under it on the same connector line as an expanded project's issues.
 */
function ProjectFolderTreeItem({
  row,
  folders,
  isOpenProject,
  renderProject,
}: {
  row: SidebarFolderRow<Project>;
  folders: ProjectFolders;
  /** The open project, or the one whose row marks the open issue. */
  isOpenProject: (project: Project) => boolean;
  renderProject: (project: Project) => ReactNode;
}) {
  const { t } = useT("layout");
  const { folder, children } = row;
  const extension = getProjectFoldersExtension();
  const FolderMenu = extension?.FolderMenu;
  const AddMenuItems = extension?.AddMenuItems;
  const listId = useId();
  const rowRef = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useExpanded(projectFolderTreeKey(folder.id));
  const { listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: folder.id });
  const { setNodeRef: setDropRef, isOver } = useDroppable({ id: FOLDER_DROP_PREFIX + folder.id });
  const setRowRef = useCallback(
    (node: HTMLDivElement | null) => {
      setActivatorNodeRef(node);
      setDropRef(node);
    },
    [setActivatorNodeRef, setDropRef],
  );
  const rowMenu = useRowMenu();
  const rowMenuContext = useMemo(
    () => ({ menu: rowMenu.menu, setMenu: rowMenu.setMenu }),
    [rowMenu.menu, rowMenu.setMenu],
  );
  const childIds = useMemo(() => children.map((child) => child.id), [children]);

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(isDragging && SORTABLE_ROW_DRAGGING_CLASS)}
    >
      <TreeToggleRow
        ref={rowRef}
        rowRef={setRowRef}
        {...listeners}
        label={folder.name}
        icon={expanded ? <FolderOpen className="size-4 shrink-0" /> : <Folder className="size-4 shrink-0" />}
        located={!expanded && folderHolds(row, isOpenProject)}
        expanded={expanded}
        onExpandedChange={setExpanded}
        listId={listId}
        className={cn(isOver && "bg-nav-item-hover text-nav-item-hover-foreground ring-1 ring-surface-border")}
        onContextMenu={(event: MouseEvent) => {
          if (shouldOpenRowMenu(event)) rowMenu.openAtPointer(event);
        }}
        trailing={
          folders.canFile && (
            <span className="relative flex h-5 min-w-5 items-center justify-end">
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <IconButton
                      label={folders.labels.addTo(folder.name)}
                      size="icon-xs"
                      className="absolute -right-2 z-10 text-muted-foreground opacity-0 transition-opacity group-focus-within/row:opacity-100 group-hover/row:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100 [@media(pointer:coarse)]:opacity-100"
                      onPointerDown={(event) => event.stopPropagation()}
                    >
                      <Plus />
                    </IconButton>
                  }
                />
                <DropdownMenuContent align="end" className="w-auto min-w-44">
                  <DropdownMenuItem
                    onClick={() => useModalStore.getState().open("create-project", { folderId: folder.id })}
                  >
                    <FolderKanban className="size-3.5" />
                    {t(($) => $.panels.work.new_project)}
                  </DropdownMenuItem>
                  {AddMenuItems && <AddMenuItems parent={folder} />}
                </DropdownMenuContent>
              </DropdownMenu>
            </span>
          )
        }
      />
      {rowMenu.menu.point && FolderMenu && (
        <CollectionRowContext.Provider value={rowMenuContext}>
          <FolderMenu folder={folder} />
        </CollectionRowContext.Provider>
      )}
      <PanelDisclosure open={expanded}>
        {/* Same connector as an expanded project's issues, so the projects'
            icons sit on the folder's label column: 1px border + 5px + the
            row's 12px reaches the folder row's 12px + 16px icon + 10px gap. */}
        <SortableContext items={childIds} strategy={verticalListSortingStrategy}>
          <ul id={listId} className="ml-5 space-y-px border-l border-surface-border pl-[5px]">
            {children.length === 0 ? (
              <li className="flex h-7 items-center px-3 text-caption text-faint-foreground">
                {folders.labels.empty}
              </li>
            ) : (
              children.map((child: SidebarFolderChild<Project>) =>
                child.kind === "folder" ? (
                  <ProjectFolderTreeItem
                    key={child.id}
                    row={child}
                    folders={folders}
                    isOpenProject={isOpenProject}
                    renderProject={renderProject}
                  />
                ) : (
                  renderProject(child.project)
                ),
              )
            )}
          </ul>
        </SortableContext>
      </PanelDisclosure>
    </li>
  );
}

const SORTABLE_ROW_DRAGGING_CLASS =
  "relative z-20 rounded-lg bg-surface-raised shadow-menu ring-1 ring-surface-border";

/**
 * Issues outside every project, listed like a project's. No page shows them,
 * so the row only expands.
 */
function NoProjectTreeItem({
  wsId,
  userId,
  showCount,
  issueSettings,
  activeIssueId,
  openIssueId,
  located,
  localCodexThreads,
}: {
  wsId: string;
  userId: string | undefined;
  showCount: boolean;
  issueSettings: SidebarIssueSettings;
  activeIssueId: string | null;
  openIssueId: string | null;
  located: boolean;
  localCodexThreads: readonly LocalCodexThread[];
}) {
  const { t } = useT("layout");
  const listId = useId();
  const rowRef = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useExpanded(NO_PROJECT_SIDEBAR_SOURCE);
  const statusCatalog = useIssueStatuses(wsId);
  const catalogDependency = filterDependencyState(true, [statusCatalogSource(statusCatalog)]);
  const params = catalogDependency.unresolved
    ? undefined
    : noProjectSidebarRequest(issueSettings, statusCatalog.statuses, userId);
  const prefetch = usePrefetch(wsId, NO_PROJECT_SIDEBAR_SOURCE, params);
  const { data: count = 0 } = useQuery({
    ...issueTableFacetsOptions(wsId, noProjectCountRequest(statusCatalog.statuses)),
    enabled: showCount && !catalogDependency.unresolved,
    select: (data) =>
      data.facets[0]?.values.find((value) => value.key === NO_PROJECT_FACET_KEY)?.count ?? 0,
  });
  const label = t(($) => $.panels.work.no_project);
  const { listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: NO_PROJECT_ORDER_ID,
  });
  const rowMenu = useRowMenu();

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(isDragging && SORTABLE_ROW_DRAGGING_CLASS)}
    >
      <TreeToggleRow
        ref={rowRef}
        rowRef={setActivatorNodeRef}
        {...listeners}
        label={label}
        icon={<FolderMinus className="size-4 shrink-0" />}
        located={located}
        expanded={expanded}
        onExpandedChange={setExpanded}
        listId={listId}
        onPrefetch={prefetch}
        onContextMenu={(event: MouseEvent) => {
          if (shouldOpenRowMenu(event)) rowMenu.openAtPointer(event);
        }}
        trailing={
          <span className="relative flex h-5 min-w-5 items-center justify-end">
            {showCount && (
              <PanelCount
                value={count}
                className="transition-opacity group-focus-within/row:opacity-0 group-hover/row:opacity-0 [@media(pointer:coarse)]:opacity-0"
              />
            )}
            <IconButton
              label={t(($) => $.panels.work.new_issue_no_project)}
              size="icon-xs"
              className="absolute -right-2 z-10 text-muted-foreground opacity-0 transition-opacity group-focus-within/row:opacity-100 group-hover/row:opacity-100 focus-visible:opacity-100 [@media(pointer:coarse)]:opacity-100"
              onPointerDown={(event) => event.stopPropagation()}
              // Explicit: an unfinished draft's project must not fill in.
              onClick={() => openCreateIssueWithPreference({ project_id: null })}
            >
              <Plus />
            </IconButton>
          </span>
        }
      />
      <RowActionsPointMenu
        menu={rowMenu.menu}
        onOpenChange={(open) => {
          if (!open) rowMenu.setMenu((current) => ({ ...current, open: false }));
        }}
        groups={[[
          {
            key: "new-issue-no-project",
            icon: <Plus className="size-3.5" />,
            label: t(($) => $.panels.work.new_issue_no_project),
            onSelect: () => openCreateIssueWithPreference({ project_id: null }),
          },
        ]]}
      />
      <PanelDisclosure open={expanded}>
        <LocalCodexThreadList
          threads={localCodexThreads}
        />
        <SidebarIssueList
          id={listId}
          wsId={wsId}
          source={NO_PROJECT_SIDEBAR_SOURCE}
          params={params}
          paramsError={catalogDependency.error}
          onRetry={catalogDependency.retry}
          activeIssueId={activeIssueId}
          openIssueId={openIssueId}
          ownsOpen={(issue) => !issue.project_id}
          onCollapse={() => {
            setExpanded(false);
            rowRef.current?.focus();
          }}
        />
      </PanelDisclosure>
    </li>
  );
}

function LocalCodexThreadList({
  threads,
  project,
  onGenerateKnowledge,
}: {
  threads: readonly LocalCodexThread[];
  project?: Project;
  onGenerateKnowledge?: (source: SessionKnowledgeSource) => void;
}) {
  const shell = useAppShell();
  const { t } = useT("layout");
  const rowMenu = useRowMenu();
  const [menuThreadId, setMenuThreadId] = useState<string | null>(null);
  if (threads.length === 0) return null;
  const menuThread = menuThreadId ? threads.find((thread) => thread.id === menuThreadId) : undefined;
  const actions: RowActionItem[] = project && onGenerateKnowledge && menuThread
    ? [{
        key: "generate-knowledge",
        icon: <BookOpenText className="size-3.5" />,
        label: t(($) => $.panels.work.session_knowledge.menu),
        onSelect: () => onGenerateKnowledge({ kind: "local_codex", project, thread: menuThread }),
      }]
    : [];
  return (
    <>
      <ul className="ml-5 space-y-px border-l border-surface-border pl-[5px]">
        {threads.map((thread) => (
          <PanelLink
            key={thread.id}
            href={localCodexThreadHref(thread, shell?.localCodexHref)}
            label={thread.title}
            description={thread.model ?? undefined}
            active={shell?.selectedLocalCodexThread?.id === thread.id}
            icon={<MessageSquare className="size-3.5" />}
            onClick={(event) => {
              event.preventDefault();
              shell?.openLocalCodexThread(thread);
            }}
            onContextMenu={(event) => {
              if (!project || !onGenerateKnowledge || !shouldOpenRowMenu(event)) return;
              setMenuThreadId(thread.id);
              rowMenu.openAtPointer(event);
            }}
            className="min-h-7 px-2.5 text-caption"
          />
        ))}
      </ul>
      <RowActionsPointMenu
        menu={rowMenu.menu}
        onOpenChange={(open) => {
          if (!open) {
            setMenuThreadId(null);
            rowMenu.setMenu((current) => ({ ...current, open: false }));
          }
        }}
        groups={[actions]}
      />
    </>
  );
}

function ChatSessionProjectSubmenu({
  icon,
  label,
  projects,
  currentProjectId,
  emptyLabel,
  onSelect,
}: {
  icon: ReactNode;
  label: string;
  projects: readonly Project[];
  currentProjectId: string;
  emptyLabel: string;
  onSelect: (project: Project) => void;
}) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        {icon}
        <span className="flex-1">{label}</span>
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="max-h-80 min-w-52">
        {projects.length === 0 ? (
          <DropdownMenuItem disabled>{emptyLabel}</DropdownMenuItem>
        ) : (
          projects.map((target) => (
            <DropdownMenuItem
              key={target.id}
              disabled={target.id === currentProjectId}
              onClick={() => onSelect(target)}
            >
              <FolderKanban className="size-3.5" />
              <span className="min-w-0 truncate">{target.title}</span>
            </DropdownMenuItem>
          ))
        )}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

function ProjectTreeItem({
  wsId,
  userId,
  project,
  projectChoices,
  active,
  showCount,
  minimalIcon,
  issueSettings,
  activeIssueId,
  openIssueId,
  located,
  sessions,
  activeChatSessionId,
  localCodexThreads,
  localCodexProjectId,
  onViewDevelopmentHistory,
  onGenerateKnowledge,
}: {
  wsId: string;
  userId: string | undefined;
  project: Project;
  projectChoices: readonly Project[];
  active: boolean;
  showCount: boolean;
  minimalIcon: boolean;
  issueSettings: SidebarIssueSettings;
  activeIssueId: string | null;
  openIssueId: string | null;
  located: boolean;
  sessions: readonly ChatSession[];
  activeChatSessionId: string | null;
  localCodexThreads: readonly LocalCodexThread[];
  localCodexProjectId: string | null;
  onViewDevelopmentHistory: (project: Project) => void;
  onGenerateKnowledge: (source: SessionKnowledgeSource) => void;
}) {
  const { t } = useT("layout");
  const p = useWorkspacePaths();
  const listId = useId();
  const linkRef = useRef<HTMLAnchorElement>(null);
  const source = projectSidebarSource(project.id);
  const [expanded, setExpanded] = useExpanded(source);
  const statusCatalog = useIssueStatuses(wsId);
  const catalogDependency = filterDependencyState(true, [statusCatalogSource(statusCatalog)]);
  const params = catalogDependency.unresolved
    ? undefined
    : projectSidebarRequest(project.id, issueSettings, statusCatalog.statuses, userId);
  const prefetch = usePrefetch(wsId, source, params);

  const { listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: project.id });
  // Right-click opens the projects page's row menu at the cursor. It mounts on
  // the first right-click, so idle rows hold no menu or its queries.
  const rowMenu = useRowMenu();
  const rowMenuContext = useMemo(
    () => ({ menu: rowMenu.menu, setMenu: rowMenu.setMenu }),
    [rowMenu.menu, rowMenu.setMenu],
  );
  const sessionMenu = useRowMenu();
  const [sessionMenuId, setSessionMenuId] = useState<string | null>(null);
  const sessionMenuSource = sessionMenuId ? sessions.find((session) => session.id === sessionMenuId) : undefined;
  const setSessionProject = useSetChatSessionProject();
  const copyChatSession = useCopyChatSession();
  const targetProjects = projectChoices.filter(
    (candidate) => candidate.id !== project.id && !candidate.archived_at,
  );
  const moveSessionToProject = async (session: ChatSession, target: Project) => {
    try {
      await setSessionProject.mutateAsync({ sessionId: session.id, projectId: target.id });
      toast.success(t(($) => $.panels.work.chat_session_moved, { name: target.title }));
    } catch {
      toast.error(t(($) => $.panels.work.chat_session_transfer_failed));
    }
  };
  const copySessionToProject = async (session: ChatSession, target: Project) => {
    try {
      await copyChatSession.mutateAsync({ sessionId: session.id, projectId: target.id });
      toast.success(t(($) => $.panels.work.chat_session_copied, { name: target.title }));
    } catch {
      toast.error(t(($) => $.panels.work.chat_session_transfer_failed));
    }
  };
  const sessionActions: RowActionItem[] = sessionMenuSource
    ? [{
        key: "generate-knowledge",
        icon: <BookOpenText className="size-3.5" />,
        label: t(($) => $.panels.work.session_knowledge.menu),
        onSelect: () => onGenerateKnowledge({ kind: "chat", project, session: sessionMenuSource }),
      }]
    : [];
  const hasLocalCodexProject =
    isLocalCodexProjectDescription(project) || Boolean(localCodexProjectId) || localCodexThreads.length > 0;

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(isDragging && SORTABLE_ROW_DRAGGING_CLASS)}
    >
      <TreeRow
        ref={linkRef}
        rowRef={setActivatorNodeRef}
        {...listeners}
        href={p.projectDetail(project.id)}
        label={project.title}
        icon={
          project.icon && !minimalIcon ? (
            <ProjectIcon project={project} size="md" />
          ) : (
            <FolderKanban className="size-4 shrink-0" />
          )
        }
        active={active}
        located={located}
        expanded={expanded}
        onExpandedChange={setExpanded}
        listId={listId}
        toggleLabel={t(($) => $.panels.work.project_issues, { name: project.title })}
        onPrefetch={prefetch}
        labelSuffix={project.visibility === "private" && <PrivateProjectLock />}
        onContextMenu={(event: MouseEvent) => {
          if (shouldOpenRowMenu(event)) rowMenu.openAtPointer(event);
        }}
        trailing={
          // The button takes the count's place on hover, so the row never reflows.
          <span className="relative flex h-5 min-w-5 items-center justify-end">
            {showCount && (
              <PanelCount
                value={project.issue_count - project.done_count}
                className="transition-opacity group-focus-within/row:opacity-0 group-hover/row:opacity-0 [@media(pointer:coarse)]:opacity-0"
              />
            )}
            <IconButton
              label={t(($) => $.panels.work.new_issue_in_project, { name: project.title })}
              size="icon-xs"
              className="absolute -right-2 z-10 text-muted-foreground opacity-0 transition-opacity group-focus-within/row:opacity-100 group-hover/row:opacity-100 focus-visible:opacity-100 [@media(pointer:coarse)]:opacity-100"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={() => openCreateIssueWithPreference({ project_id: project.id })}
            >
              <Plus />
            </IconButton>
          </span>
        }
      />
      {rowMenu.menu.point && (
        <CollectionRowContext.Provider value={rowMenuContext}>
          <ProjectMenu
            project={project}
            triggerHidden
            leading={
              <>
                <DropdownMenuItem onClick={() => openCreateIssueWithPreference({ project_id: project.id })}>
                  <Plus />
                  {t(($) => $.panels.work.new_issue_here)}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => {
                    // Start the loopback bridge from the user's menu gesture
                    // before the history dialog begins its background sync.
                    primeLocalCodexBridge();
                    onViewDevelopmentHistory(project);
                  }}
                >
                  <History />
                  {t(($) => $.panels.work.development_history.menu)}
                </DropdownMenuItem>
                {hasLocalCodexProject && <RefreshLocalCodexProjectMenuItem project={project} wsId={wsId} />}
              </>
            }
          />
        </CollectionRowContext.Provider>
      )}
      <PanelDisclosure open={expanded}>
        {sessions.length > 0 && (
          <ul className="ml-5 space-y-px border-l border-surface-border pl-[5px]">
            {sessions.map((session) => {
              const href = p.chatSession(session.id);
              return (
                <PanelLink
                  key={session.id}
                  href={href}
                  label={session.title || t(($) => $.sidebar.local_codex_unnamed_session)}
                  description={session.last_message?.content}
                  active={activeChatSessionId === session.id}
                  icon={<MessageSquare className="size-3.5" />}
                  onContextMenu={(event) => {
                    if (!shouldOpenRowMenu(event)) return;
                    setSessionMenuId(session.id);
                    sessionMenu.openAtPointer(event);
                  }}
                  trailing={
                    session.has_unread ? (
                      <span
                        className="size-1.5 rounded-full bg-brand"
                        aria-label={t(($) => $.sidebar.local_codex_unread)}
                      />
                    ) : undefined
                  }
                  className="min-h-7 px-2.5 text-caption"
                />
              );
            })}
          </ul>
        )}
        <LocalCodexThreadList
          threads={localCodexThreads}
          project={project}
          onGenerateKnowledge={onGenerateKnowledge}
        />
        <SidebarIssueList
          id={listId}
          wsId={wsId}
          source={source}
          params={params}
          paramsError={catalogDependency.error}
          onRetry={catalogDependency.retry}
          activeIssueId={activeIssueId}
          openIssueId={openIssueId}
          ownsOpen={(issue) => issue.project_id === project.id}
          onCollapse={() => {
            setExpanded(false);
            linkRef.current?.focus();
          }}
        />
      </PanelDisclosure>
      <RowActionsPointMenu
        menu={sessionMenu.menu}
        onOpenChange={(open) => {
          if (!open) {
            setSessionMenuId(null);
            sessionMenu.setMenu((current) => ({ ...current, open: false }));
          }
        }}
        groups={[sessionActions]}
        trailing={
          sessionMenuSource ? (
            <>
              <DropdownMenuSeparator />
              <ChatSessionProjectSubmenu
                icon={<FolderInput className="size-3.5" />}
                label={t(($) => $.panels.work.chat_session_move_to_project)}
                projects={targetProjects}
                currentProjectId={project.id}
                emptyLabel={t(($) => $.panels.work.chat_session_no_projects)}
                onSelect={(target) => void moveSessionToProject(sessionMenuSource, target)}
              />
              <ChatSessionProjectSubmenu
                icon={<Copy className="size-3.5" />}
                label={t(($) => $.panels.work.chat_session_copy_to_project)}
                projects={targetProjects}
                currentProjectId={project.id}
                emptyLabel={t(($) => $.panels.work.chat_session_no_projects)}
                onSelect={(target) => void copySessionToProject(sessionMenuSource, target)}
              />
            </>
          ) : null
        }
      />
    </li>
  );
}
