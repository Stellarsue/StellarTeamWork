"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BarChart3, Coins, Send, Tag } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@multica/ui/components/ui/select";
import { Textarea } from "@multica/ui/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@multica/ui/components/ui/dialog";
import { toast } from "sonner";
import { useWorkspaceId } from "@multica/core/hooks";
import { isImeComposing } from "@multica/core/utils";
import { accountingEntriesOptions, accountingSummaryOptions, sortAccountingEntries } from "@multica/core/accounting/queries";
import { useCreateAccountingEntry } from "@multica/core/accounting/mutations";
import { PageHeader } from "../layout/page-header";

const CURRENCY = "CNY";
const EXPENSE_CATEGORIES = ["餐饮", "交通", "购物", "居住", "娱乐", "医疗", "教育", "其他"] as const;
const EXPENSE_CATEGORY_ITEMS = EXPENSE_CATEGORIES.map((category) => ({ value: category, label: category }));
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

function formatMoney(value: string) {
  return new Intl.NumberFormat("zh-CN", { style: "currency", currency: CURRENCY }).format(Number(value));
}

function currentMonth() {
  return new Date().toISOString().slice(0, 7);
}

export function AccountingPage() {
  const workspaceId = useWorkspaceId();
  const month = currentMonth();
  const [draft, setDraft] = useState("");
  const [categoryOverride, setCategoryOverride] = useState("");
  const [summaryOpen, setSummaryOpen] = useState(false);
  const bounds = useMemo(() => monthBounds(month), [month]);
  const entriesQuery = useQuery(accountingEntriesOptions(workspaceId, bounds));
  const summaryQuery = useQuery(accountingSummaryOptions(workspaceId, month));
  const createEntry = useCreateAccountingEntry();
  const entries = useMemo(() => sortAccountingEntries(entriesQuery.data ?? []), [entriesQuery.data]);
  const parsed = useMemo(() => parseExpenseMessage(draft), [draft]);
  const summary = summaryQuery.data;
  const selectedCategory = categoryOverride || parsed?.category || "其他";
  const byCategory = summary?.by_category;
  const categorySummary = useMemo(
    () => Object.entries(byCategory ?? {}).sort(([, first], [, second]) => Number(second) - Number(first)),
    [byCategory],
  );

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
                  <Textarea id="accounting-draft" value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (isImeComposing(event)) return; if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void submit(); } }} placeholder="例如：午饭 35" className="min-h-16 max-h-32 resize-none rounded-card border-2 px-4 py-3 text-title-sm focus-visible:ring-4 focus-visible:ring-ring/40 sm:min-h-20" />
                </div>
                <div>
                  <label className="mb-1 block text-body-lg font-semibold sm:mb-1.5" htmlFor="accounting-category">消费类别</label>
                  <Select<string> items={EXPENSE_CATEGORY_ITEMS} value={selectedCategory} onValueChange={(value) => {
                    if (typeof value === "string") setCategoryOverride(value);
                  }}>
                    <SelectTrigger id="accounting-category" className="h-12 w-full rounded-card border-2 px-4 text-title-sm focus-visible:ring-4 focus-visible:ring-ring/40 [&_svg]:size-5" aria-label="消费类别">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {EXPENSE_CATEGORIES.map((category) => <SelectItem key={category} value={category}>{category}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <Button type="button" onClick={() => void submit()} disabled={createEntry.isPending || !draft.trim()} className="w-full rounded-card px-5 text-title-sm font-semibold sm:h-12 sm:min-w-28 sm:w-auto [&_svg]:size-5">
                  <Send className="size-5" />
                  记一笔
                </Button>
              </div>
              {parsed && <p className="mt-2 break-words text-caption leading-5 text-muted-foreground">识别为 {formatMoney(parsed.amount)} · {selectedCategory} · {parsed.payment_method || "支付方式待补充"} · {parsed.note}</p>}
            </div>

            <div className="rounded-2xl border bg-surface-raised">
              <div className="flex items-center justify-between border-b px-4 py-3 sm:px-5 sm:py-4">
                <div><h2 className="font-semibold">{month} 消费记录</h2><p className="mt-0.5 text-caption text-muted-foreground">按消费时间倒序</p></div>
              </div>
              {entries.length === 0 ? (
                <div className="px-4 py-12 text-center text-body text-muted-foreground sm:px-5">还没有记录，先发送一笔消费吧。</div>
              ) : (
                <ul className="divide-y">
                  {entries.map((entry) => (
                    <li key={entry.id} className="flex items-center gap-2 px-4 py-3 sm:gap-3 sm:px-5 sm:py-3.5">
                      <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground"><Tag className="size-4" /></div>
                      <div className="min-w-0 flex-1"><p className="truncate text-body font-medium">{entry.note}</p><p className="mt-0.5 text-caption text-muted-foreground">{entry.category || "其他"} · {new Date(entry.occurred_at).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })}</p></div>
                      <span className="shrink-0 text-body font-semibold tabular-nums">{formatMoney(entry.amount)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <p className="px-1 pb-2 text-caption leading-5 text-muted-foreground">记录会按工作区和账号隔离保存。建议补充分类、支付方式和消费地点，月底分析会更准确。</p>
          </div>
        </div>
      </section>
      <Dialog open={summaryOpen} onOpenChange={setSummaryOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{month} 消费类别统计</DialogTitle>
            <DialogDescription>按消费类别查看本月支出金额和占比。</DialogDescription>
          </DialogHeader>
          <div className="rounded-xl border bg-muted/30 p-4">
            <div className="flex items-end justify-between gap-3">
              <div>
                <p className="text-caption text-muted-foreground">本月总支出</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums">{formatMoney(summary?.total ?? "0")}</p>
              </div>
              <span className="text-body text-muted-foreground">共 {summary?.count ?? 0} 笔</span>
            </div>
          </div>
          {categorySummary.length === 0 ? (
            <div className="rounded-xl border border-dashed px-4 py-10 text-center text-body text-muted-foreground">记下一笔消费后，这里会显示类别统计。</div>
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
    </div>
  );
}
