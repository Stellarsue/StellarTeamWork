"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BarChart3, CalendarDays, ChevronDown, Coins, Pencil, Plus, Send, Settings2, Tag } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@multica/ui/components/ui/collapsible";
import { Input } from "@multica/ui/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@multica/ui/components/ui/select";
import { Textarea } from "@multica/ui/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@multica/ui/components/ui/dialog";
import { SegmentedToggle } from "../common/segmented-toggle";
import { toast } from "sonner";
import { useWorkspaceId } from "@multica/core/hooks";
import { isImeComposing } from "@multica/core/utils";
import type { AccountingCategory, AccountingEntry } from "@multica/core/types";
import { accountingCategoriesOptions, accountingEntriesOptions, accountingSummaryOptions, sortAccountingEntries } from "@multica/core/accounting/queries";
import { useCreateAccountingCategory, useCreateAccountingEntry, useUpdateAccountingEntry } from "@multica/core/accounting/mutations";
import { PageHeader } from "../layout/page-header";

const CURRENCY = "CNY";
const EXPENSE_CATEGORIES = ["餐饮", "交通", "购物", "居住", "娱乐", "医疗", "教育", "其他"] as const;
const EMPTY_ACCOUNTING_CATEGORIES: AccountingCategory[] = [];
const CATEGORY_RULES = [
  { label: "餐饮", pattern: /餐|饭|咖啡|奶茶|外卖|吃/ },
  { label: "交通", pattern: /打车|地铁|公交|交通|油费|停车/ },
  { label: "居住", pattern: /房租|水电|燃气|物业/ },
  { label: "娱乐", pattern: /电影|游戏|娱乐|旅游/ },
  { label: "医疗", pattern: /药|医院|看病|医疗|牙|痔疮/ },
  { label: "购物", pattern: /买|购物|衣服|鞋|日用品|商场|淘宝|京东/ },
  { label: "教育", pattern: /学费|课程|培训|教育|书籍/ },
] as const;

function monthBounds(month: string) {
  const [yearText, monthText] = month.split("-");
  const year = Number(yearText);
  const monthNumber = Number(monthText);
  const from = new Date(Date.UTC(year, monthNumber - 1, 1)).toISOString();
  const to = new Date(Date.UTC(year, monthNumber, 1)).toISOString();
  return { from, to };
}

function parseExpenseMessage(value: string) {
  const amountMatch = value.match(/(?:^|\s)(\d+(?:[.,]\d{1,2})?)(?=\s|$|元|块|¥|￥)/);
  const fallbackMatch = value.match(/\d+(?:[.,]\d{1,2})?/);
  const match = amountMatch ?? fallbackMatch;
  if (!match) return null;
  const amount = (match[1] ?? match[0]).replace(",", ".");
  const note = value
    .replace(match[0], " ")
    .replace(/[¥￥元块]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const category = CATEGORY_RULES.find(({ pattern }) => pattern.test(note))?.label ?? "其他";
  const payment_method = /微信/.test(note)
    ? "微信"
    : /支付宝/.test(note)
      ? "支付宝"
      : /现金/.test(note)
        ? "现金"
        : /信用卡|刷卡/.test(note)
          ? "银行卡"
          : null;
  return { amount, note: note || "未填写说明", category, payment_method };
}

function formatMoney(value: string | number) {
  return new Intl.NumberFormat("zh-CN", { style: "currency", currency: CURRENCY }).format(Number(value));
}

function currentMonth() {
  return new Date().toISOString().slice(0, 7);
}

function monthDates(month: string) {
  const [yearText, monthText] = month.split("-");
  const year = Number(yearText);
  const monthNumber = Number(monthText);
  const daysInMonth = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  return Array.from({ length: daysInMonth }, (_, index) => {
    const day = String(index + 1).padStart(2, "0");
    return `${month}-${day}`;
  });
}

function formatChartDate(date: string) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    timeZone: "UTC",
  });
}

const CHART_WIDTH = 560;
const CHART_HEIGHT = 230;
const CHART_PADDING = { top: 16, right: 16, bottom: 34, left: 58 };

function AccountingTimeChart({ data }: { data: Array<{ date: string; amount: number }> }) {
  const plotWidth = CHART_WIDTH - CHART_PADDING.left - CHART_PADDING.right;
  const plotHeight = CHART_HEIGHT - CHART_PADDING.top - CHART_PADDING.bottom;
  const maxAmount = Math.max(...data.map((point) => point.amount), 1);
  const points = data.map((point, index) => {
    const x = data.length === 1
      ? CHART_PADDING.left + plotWidth / 2
      : CHART_PADDING.left + (index / (data.length - 1)) * plotWidth;
    const y = CHART_PADDING.top + plotHeight - (point.amount / maxAmount) * plotHeight;
    return { ...point, x, y };
  });
  const line = points.map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(" ");
  const labelIndexes = [...new Set([0, Math.floor((data.length - 1) / 2), data.length - 1])];
  const yTicks = [0, maxAmount / 2, maxAmount];

  return (
    <figure className="space-y-1" aria-label="按时间查看每日支出折线图">
      <svg
        viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
        className="h-56 w-full overflow-visible"
        role="img"
      >
        {yTicks.map((value) => {
          const y = CHART_PADDING.top + plotHeight - (value / maxAmount) * plotHeight;
          return (
            <g key={value}>
              <line
                x1={CHART_PADDING.left}
                y1={y}
                x2={CHART_WIDTH - CHART_PADDING.right}
                y2={y}
                stroke="var(--border)"
                strokeDasharray="3 3"
                vectorEffect="non-scaling-stroke"
              />
              <text x={CHART_PADDING.left - 8} y={y + 4} textAnchor="end" fill="var(--muted-foreground)" fontSize="11">
                {formatMoney(value)}
              </text>
            </g>
          );
        })}
        <polyline
          points={line}
          fill="none"
          stroke="var(--brand)"
          strokeWidth={2.5}
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
        {points.map((point) => (
          <circle key={point.date} cx={point.x} cy={point.y} r={2.5} fill="var(--brand)">
            <title>{`${formatChartDate(point.date)} ${formatMoney(point.amount)}`}</title>
          </circle>
        ))}
        {labelIndexes.map((index) => {
          const point = points[index]!;
          return (
            <text key={point.date} x={point.x} y={CHART_HEIGHT - 8} textAnchor="middle" fill="var(--muted-foreground)" fontSize="11">
              {formatChartDate(point.date)}
            </text>
          );
        })}
      </svg>
    </figure>
  );
}

export function AccountingPage() {
  const workspaceId = useWorkspaceId();
  const month = currentMonth();
  const [draft, setDraft] = useState("");
  const [categoryOverride, setCategoryOverride] = useState("");
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [summaryView, setSummaryView] = useState<"category" | "time">("category");
  const [entriesOpen, setEntriesOpen] = useState(false);
  const [categorySettingsOpen, setCategorySettingsOpen] = useState(false);
  const [newCategory, setNewCategory] = useState("");
  const [editingEntry, setEditingEntry] = useState<AccountingEntry | null>(null);
  const [editNote, setEditNote] = useState("");
  const [editAmount, setEditAmount] = useState("");
  const [editCategory, setEditCategory] = useState("其他");
  const bounds = useMemo(() => monthBounds(month), [month]);
  const categoriesQuery = useQuery(accountingCategoriesOptions(workspaceId));
  const entriesQuery = useQuery(accountingEntriesOptions(workspaceId, bounds));
  const summaryQuery = useQuery(accountingSummaryOptions(workspaceId, month));
  const createEntry = useCreateAccountingEntry();
  const createCategory = useCreateAccountingCategory();
  const updateEntry = useUpdateAccountingEntry();
  const customCategories = categoriesQuery.data ?? EMPTY_ACCOUNTING_CATEGORIES;
  const expenseCategories = useMemo(() => {
    const names: string[] = [...EXPENSE_CATEGORIES];
    const seen = new Set(names.map((category) => category.toLocaleLowerCase()));
    for (const category of customCategories) {
      const name = category.name.trim();
      const normalized = name.toLocaleLowerCase();
      if (name && !seen.has(normalized)) {
        names.push(name);
        seen.add(normalized);
      }
    }
    return names;
  }, [customCategories]);
  const expenseCategoryItems = useMemo(
    () => expenseCategories.map((category) => ({ value: category, label: category })),
    [expenseCategories],
  );
  const entries = useMemo(() => sortAccountingEntries(entriesQuery.data ?? []), [entriesQuery.data]);
  const parsed = useMemo(() => parseExpenseMessage(draft), [draft]);
  const summary = summaryQuery.data;
  const selectedCategory = categoryOverride || parsed?.category || "其他";
  const byCategory = summary?.by_category;
  const categorySummary = useMemo(
    () => Object.entries(byCategory ?? {}).sort(([, first], [, second]) => Number(second) - Number(first)),
    [byCategory],
  );
  const dailySummary = useMemo(() => {
    const totals = new Map<string, number>();
    for (const entry of entries) {
      const date = new Date(entry.occurred_at).toISOString().slice(0, 10);
      totals.set(date, (totals.get(date) ?? 0) + Number(entry.amount));
    }
    return monthDates(month).map((date) => ({ date, amount: totals.get(date) ?? 0 }));
  }, [entries, month]);

  const submit = async () => {
    if (!parsed) {
      toast.error("请输入金额，例如“午饭 35”或“打车 18.5”");
      return;
    }
    try {
      await createEntry.mutateAsync({
        amount: parsed.amount,
        currency: CURRENCY,
        note: parsed.note,
        category: selectedCategory,
        payment_method: parsed.payment_method,
        source_text: draft.trim(),
        occurred_at: new Date().toISOString(),
      });
      setDraft("");
      setCategoryOverride("");
      toast.success("已记账");
    } catch {
      toast.error("记账失败，请稍后重试");
    }
  };

  const openEdit = (entry: AccountingEntry) => {
    setEditingEntry(entry);
    setEditNote(entry.note);
    setEditAmount(entry.amount);
    setEditCategory(entry.category || "其他");
  };

  const saveEdit = async () => {
    if (!editingEntry) return;
    const note = editNote.trim();
    if (!note) {
      toast.error("请输入消费记录备注");
      return;
    }
    if (Array.from(note).length > 500) {
      toast.error("消费记录备注不能超过 500 个字符");
      return;
    }
    const amount = editAmount.trim().replace(",", ".");
    if (!/^\d+(?:\.\d{1,2})?$/.test(amount) || Number(amount) <= 0) {
      toast.error("请输入大于 0 的金额，最多两位小数");
      return;
    }
    try {
      await updateEntry.mutateAsync({
        id: editingEntry.id,
        amount,
        note,
        category: editCategory || null,
      });
      setEditingEntry(null);
      toast.success("消费记录已更新");
    } catch {
      toast.error("更新失败，请稍后重试");
    }
  };

  const addCategory = async () => {
    const name = newCategory.trim();
    if (!name) {
      toast.error("请输入消费类别名称");
      return;
    }
    if (name.length > 50) {
      toast.error("消费类别名称不能超过 50 个字符");
      return;
    }
    if (expenseCategories.some((category) => category.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      toast.error("这个消费类别已经存在");
      return;
    }
    try {
      await createCategory.mutateAsync({ name });
      setNewCategory("");
      toast.success("消费类别已添加");
    } catch {
      toast.error("添加消费类别失败，请稍后重试");
    }
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
      <section className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <PageHeader>
          <h1 className="min-w-0 flex-1 truncate text-title-sm font-semibold">记账对话</h1>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setSummaryOpen(true)}
            aria-label="查看消费类别统计"
            className="max-sm:h-8 max-sm:w-8 max-sm:gap-0 max-sm:px-0"
          >
            <BarChart3 className="size-4" />
            <span className="hidden sm:inline">消费统计</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setCategorySettingsOpen(true)}
            aria-label="管理消费类别"
            className="max-sm:h-8 max-sm:w-8 max-sm:gap-0 max-sm:px-0"
          >
            <Settings2 className="size-4" />
            <span className="hidden sm:inline">消费设置</span>
          </Button>
        </PageHeader>
        <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-3 py-4 max-md:pb-chat-launcher sm:px-5 sm:py-6 md:px-8">
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 sm:gap-5">
            <div className="rounded-2xl border bg-surface-raised p-4 shadow-surface sm:p-5">
              <div className="flex items-start gap-2 sm:gap-3">
                <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-brand/10 text-brand sm:size-9"><Coins className="size-5" /></div>
                <div>
                  <h1 className="text-title-sm leading-6 font-semibold sm:text-title">记下这一笔消费</h1>
                  <p className="mt-1 text-body leading-5 text-muted-foreground sm:leading-normal">输入消费说明和金额，系统会保存原文、金额、分类和发送时间。</p>
                </div>
              </div>
              <div className="mt-4 grid gap-3 sm:mt-5 sm:grid-cols-[minmax(0,1fr)_11rem_auto] sm:items-end">
                <div className="min-w-0">
                  <label htmlFor="accounting-draft" className="mb-1 block text-body-lg font-semibold sm:mb-1.5">消费内容</label>
                  <Textarea id="accounting-draft" value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (isImeComposing(event)) return; if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void submit(); } }} placeholder="例如：午饭 35" className="h-12 min-h-12 max-h-12 resize-none overflow-y-auto rounded-card border-2 px-4 py-2.5 text-title-sm focus-visible:ring-4 focus-visible:ring-ring/40" />
                </div>
                <div>
                  <label className="mb-1 block text-body-lg font-semibold sm:mb-1.5" htmlFor="accounting-category">消费类别</label>
                  <Select<string> items={expenseCategoryItems} value={selectedCategory} onValueChange={(value) => {
                    if (typeof value === "string") setCategoryOverride(value);
                  }}>
                    <SelectTrigger id="accounting-category" className="data-[size=default]:h-12 w-full rounded-card border-2 px-4 text-title-sm focus-visible:ring-4 focus-visible:ring-ring/40 [&_svg]:size-5" aria-label="消费类别">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {expenseCategories.map((category) => <SelectItem key={category} value={category}>{category}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <Button type="button" onClick={() => void submit()} disabled={createEntry.isPending || !draft.trim()} className="h-12 w-full rounded-card px-5 text-title-sm font-semibold sm:min-w-28 sm:w-auto [&_svg]:size-5">
                  <Send className="size-5" />
                  记一笔
                </Button>
              </div>
              {parsed && <p className="mt-2 break-words text-caption leading-5 text-muted-foreground">识别为 {formatMoney(parsed.amount)} · {selectedCategory} · {parsed.payment_method || "支付方式待补充"} · {parsed.note}</p>}
            </div>

            <Collapsible open={entriesOpen} onOpenChange={setEntriesOpen} className="rounded-2xl border bg-surface-raised">
              <CollapsibleTrigger className="group flex w-full items-center justify-between gap-3 px-4 py-3 text-left sm:px-5 sm:py-4">
                <div className="min-w-0">
                  <h2 className="font-semibold">{month} 消费记录</h2>
                  <p className="mt-0.5 text-caption text-muted-foreground">按消费时间倒序 · {entries.length} 笔</p>
                </div>
                <ChevronDown aria-hidden="true" className={`size-4 shrink-0 text-muted-foreground transition-transform duration-[180ms] ease-ui-out motion-reduce:transition-none ${entriesOpen ? "rotate-180" : ""}`} />
              </CollapsibleTrigger>
              <CollapsibleContent className="border-t">
                {entries.length === 0 ? (
                  <div className="px-4 py-12 text-center text-body text-muted-foreground sm:px-5">还没有记录，先发送一笔消费吧。</div>
                ) : (
                  <ul className="divide-y">
                    {entries.map((entry) => (
                      <li key={entry.id} className="flex items-center gap-2 px-4 py-3 sm:gap-3 sm:px-5 sm:py-3.5">
                        <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground"><Tag className="size-4" /></div>
                        <div className="min-w-0 flex-1"><p className="truncate text-body font-medium">{entry.note}</p><p className="mt-0.5 text-caption text-muted-foreground">{entry.category || "其他"} · {new Date(entry.occurred_at).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })}</p></div>
                        <span className="shrink-0 text-body font-semibold tabular-nums">{formatMoney(entry.amount)}</span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          className="shrink-0"
                          aria-label={`编辑消费记录：${entry.note}`}
                          onClick={() => openEdit(entry)}
                        >
                          <Pencil className="size-4" />
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </CollapsibleContent>
            </Collapsible>
            <p className="px-1 pb-2 text-caption leading-5 text-muted-foreground">记录会按工作区和账号隔离保存。建议补充分类、支付方式和消费地点，月底分析会更准确。</p>
          </div>
        </div>
      </section>
      <Dialog open={summaryOpen} onOpenChange={setSummaryOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{month} 消费统计分析</DialogTitle>
            <DialogDescription>{summaryView === "category" ? "按消费类别查看本月支出金额和占比。" : "按日期查看本月每日支出变化。"}</DialogDescription>
          </DialogHeader>
          <SegmentedToggle
            value={summaryView}
            onChange={setSummaryView}
            options={[
              ["category", <><BarChart3 className="size-3.5" />按类别</>],
              ["time", <><CalendarDays className="size-3.5" />按时间</>],
            ]}
            buttonClassName="px-3 py-1.5 text-caption"
          />
          <div className="rounded-xl border bg-muted/30 p-4">
            <div className="flex items-end justify-between gap-3">
              <div>
                <p className="text-caption text-muted-foreground">本月总支出</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums">{formatMoney(summary?.total ?? "0")}</p>
              </div>
              <span className="text-body text-muted-foreground">共 {summary?.count ?? 0} 笔</span>
            </div>
          </div>
          {entries.length === 0 ? (
            <div className="rounded-xl border border-dashed px-4 py-10 text-center text-body text-muted-foreground">记下一笔消费后，这里会显示统计分析。</div>
          ) : summaryView === "time" ? (
            <AccountingTimeChart data={dailySummary} />
          ) : (
            <div className="space-y-4">
              {categorySummary.map(([category, amount]) => {
                const percentage = Number(summary?.total) > 0 ? (Number(amount) / Number(summary?.total)) * 100 : 0;
                return (
                  <div key={category} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-3 text-body">
                      <span className="truncate">{category || "其他"}</span>
                      <span className="shrink-0 tabular-nums text-muted-foreground">{formatMoney(amount)} · {percentage.toFixed(0)}%</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={`${category || "其他"}占比 ${percentage.toFixed(0)}%`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percentage}>
                      <div className="h-full rounded-full bg-brand" style={{ width: `${percentage}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={categorySettingsOpen} onOpenChange={setCategorySettingsOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>消费设置</DialogTitle>
            <DialogDescription>添加后会出现在记账和编辑记录的消费类别下拉框中。</DialogDescription>
          </DialogHeader>
          <form
            className="flex items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void addCategory();
            }}
          >
            <div className="min-w-0 flex-1">
              <label htmlFor="accounting-new-category" className="mb-1.5 block text-body font-medium">新消费类别</label>
              <Input
                id="accounting-new-category"
                value={newCategory}
                onChange={(event) => setNewCategory(event.target.value)}
                maxLength={50}
                placeholder="例如：宠物"
              />
            </div>
            <Button type="submit" disabled={createCategory.isPending || !newCategory.trim()}>
              <Plus className="size-4" />
              添加
            </Button>
          </form>
          <div className="space-y-2">
            <h3 className="text-body font-medium">已添加的消费类别</h3>
            {categoriesQuery.isLoading ? (
              <p className="text-caption text-muted-foreground">正在加载...</p>
            ) : customCategories.length === 0 ? (
              <p className="text-caption text-muted-foreground">还没有自定义类别。</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {customCategories.map((category) => (
                  <span key={category.id} className="rounded-full bg-muted px-3 py-1 text-body">
                    {category.name}
                  </span>
                ))}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
      <Dialog
        open={editingEntry !== null}
        onOpenChange={(open) => {
          if (!open && !updateEntry.isPending) setEditingEntry(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>编辑消费记录</DialogTitle>
            <DialogDescription>修改这笔记录的备注、金额和消费类别。</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <div className="grid gap-1.5">
              <label htmlFor="accounting-edit-note" className="text-body font-medium">备注</label>
              <Textarea
                id="accounting-edit-note"
                value={editNote}
                onChange={(event) => setEditNote(event.target.value)}
                maxLength={500}
                placeholder="例如：和同事午餐"
                className="min-h-20 resize-none"
                aria-describedby="accounting-edit-note-hint"
              />
              <p id="accounting-edit-note-hint" className="text-caption text-muted-foreground">最多 500 个字符。</p>
            </div>
            <div className="grid gap-1.5">
              <label htmlFor="accounting-edit-amount" className="text-body font-medium">金额</label>
              <Input
                id="accounting-edit-amount"
                type="text"
                inputMode="decimal"
                value={editAmount}
                onChange={(event) => setEditAmount(event.target.value)}
                autoFocus
                aria-describedby="accounting-edit-amount-hint"
              />
              <p id="accounting-edit-amount-hint" className="text-caption text-muted-foreground">支持最多两位小数。</p>
            </div>
            <div className="grid gap-1.5">
              <label htmlFor="accounting-edit-category" className="text-body font-medium">消费类别</label>
              <Select<string>
                items={expenseCategoryItems}
                value={editCategory}
                onValueChange={(value) => {
                  if (typeof value === "string") setEditCategory(value);
                }}
              >
                <SelectTrigger id="accounting-edit-category" className="w-full" aria-label="消费类别">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {expenseCategories.map((category) => <SelectItem key={category} value={category}>{category}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setEditingEntry(null)} disabled={updateEntry.isPending}>取消</Button>
            <Button type="button" onClick={() => void saveEdit()} disabled={updateEntry.isPending || !editNote.trim() || !editAmount.trim()}>保存</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
