"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BarChart3, CalendarDays, Coins, Send, Sparkles, Tag } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Textarea } from "@multica/ui/components/ui/textarea";
import { Input } from "@multica/ui/components/ui/input";
import { toast } from "sonner";
import { useWorkspaceId } from "@multica/core/hooks";
import { accountingEntriesOptions, accountingSummaryOptions, sortAccountingEntries } from "@multica/core/accounting/queries";
import { useCreateAccountingEntry } from "@multica/core/accounting/mutations";
import { useStartChatWithDraft } from "../chat/use-start-chat-with-draft";
import { PageHeader } from "../layout/page-header";
import { PanelHeader } from "../layout/panel-nav";
import { ListColumn } from "../layout/list-column";
import { useListColumnCollapsed } from "../layout/app-shell-context";

const CURRENCY = "CNY";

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
  const category = /餐|饭|咖啡|奶茶|外卖|吃/.test(note)
    ? "餐饮"
    : /打车|地铁|公交|交通|油费|停车/.test(note)
      ? "交通"
      : /房租|水电|燃气|物业/.test(note)
        ? "居住"
        : /电影|游戏|娱乐|旅游/.test(note)
          ? "娱乐"
          : "其他";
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
  const listCollapsed = useListColumnCollapsed();
  const [month, setMonth] = useState(currentMonth);
  const [draft, setDraft] = useState("");
  const bounds = useMemo(() => monthBounds(month), [month]);
  const entriesQuery = useQuery(accountingEntriesOptions(workspaceId, bounds));
  const summaryQuery = useQuery(accountingSummaryOptions(workspaceId, month));
  const createEntry = useCreateAccountingEntry();
  const startChatWithDraft = useStartChatWithDraft();
  const entries = useMemo(() => sortAccountingEntries(entriesQuery.data ?? []), [entriesQuery.data]);
  const parsed = useMemo(() => parseExpenseMessage(draft), [draft]);
  const summary = summaryQuery.data;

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
        category: parsed.category,
        payment_method: parsed.payment_method,
        source_text: draft.trim(),
        occurred_at: new Date().toISOString(),
      });
      setDraft("");
      toast.success("已记账");
    } catch {
      toast.error("记账失败，请稍后重试");
    }
  };

  const analyze = () => {
    if (!summary || entries.length === 0) {
      toast.error("本月还没有可分析的消费记录");
      return;
    }
    const categoryText = Object.entries(summary.by_category)
      .map(([category, amount]) => `${category} ${formatMoney(amount)}`)
      .join("，");
    const prompt = [
      `请分析我 ${month} 的消费记录。`,
      `总支出 ${formatMoney(summary.total)}，共 ${summary.count} 笔。`,
      `分类汇总：${categoryText || "暂无分类"}。`,
      "请给出消费结构、异常或值得关注的支出、下月三条可执行的节省建议。只基于这些记录，不要编造数据。",
    ].join("\n");
    if (!startChatWithDraft) {
      toast.error("当前工作区没有可用的智能体");
      return;
    }
    startChatWithDraft(prompt);
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
      <ListColumn collapsed={listCollapsed}>
        <PanelHeader title="记账" meta={summary ? <span className="text-xs text-muted-foreground">{summary.count} 笔</span> : null} />
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pb-5">
          <label className="flex items-center gap-2 rounded-lg border bg-surface-raised px-3 py-2 text-sm">
            <CalendarDays className="size-4 text-muted-foreground" />
            <span className="sr-only">选择月份</span>
            <Input type="month" value={month} onChange={(event) => setMonth(event.target.value)} className="h-7 border-0 bg-transparent p-0 shadow-none focus-visible:ring-0" />
          </label>
          <div className="rounded-xl border bg-surface-raised p-4">
            <p className="text-xs text-muted-foreground">{month} 总支出</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{formatMoney(summary?.total ?? "0")}</p>
            <Button type="button" variant="secondary" size="sm" className="mt-3 w-full" onClick={analyze} disabled={!summary || summary.count === 0}>
              <Sparkles className="size-4" />
              让智能体分析本月
            </Button>
          </div>
          <div className="rounded-xl border bg-surface-raised p-4 text-sm text-muted-foreground">
            <p className="font-medium text-foreground">怎么记</p>
            <p className="mt-1">直接发送“午饭 35”或“打车 18.5”，金额会自动识别，发送时间会作为消费时间保存。</p>
          </div>
        </div>
      </ListColumn>

      <section className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <PageHeader><h1 className="text-title-sm font-semibold">记账对话</h1></PageHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-6 md:px-8">
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
            <div className="rounded-2xl border bg-surface-raised p-5 shadow-sm">
              <div className="flex items-start gap-3">
                <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand/10 text-brand"><Coins className="size-5" /></div>
                <div>
                  <h1 className="text-lg font-semibold">记下这一笔消费</h1>
                  <p className="mt-1 text-sm text-muted-foreground">输入消费说明和金额，系统会保存原文、金额、分类和发送时间。</p>
                </div>
              </div>
              <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-end">
                <div className="min-w-0 flex-1">
                  <label htmlFor="accounting-draft" className="mb-1.5 block text-sm font-medium">消费内容</label>
                  <Textarea id="accounting-draft" value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void submit(); } }} placeholder="例如：午饭 35" className="min-h-12 resize-none" />
                </div>
                <Button type="button" onClick={() => void submit()} disabled={createEntry.isPending || !draft.trim()} className="sm:h-12">
                  <Send className="size-4" />
                  记一笔
                </Button>
              </div>
              {parsed && <p className="mt-2 text-xs text-muted-foreground">识别为 {formatMoney(parsed.amount)} · {parsed.category} · {parsed.payment_method || "支付方式待补充"} · {parsed.note}</p>}
            </div>

            <div className="rounded-2xl border bg-surface-raised">
              <div className="flex items-center justify-between border-b px-5 py-4">
                <div><h2 className="font-semibold">{month} 消费记录</h2><p className="mt-0.5 text-xs text-muted-foreground">按消费时间倒序</p></div>
                <BarChart3 className="size-5 text-muted-foreground" />
              </div>
              {entries.length === 0 ? (
                <div className="px-5 py-12 text-center text-sm text-muted-foreground">还没有记录，先发送一笔消费吧。</div>
              ) : (
                <ul className="divide-y">
                  {entries.map((entry) => (
                    <li key={entry.id} className="flex items-center gap-3 px-5 py-3.5">
                      <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground"><Tag className="size-4" /></div>
                      <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{entry.note}</p><p className="mt-0.5 text-xs text-muted-foreground">{entry.category || "其他"} · {new Date(entry.occurred_at).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })}</p></div>
                      <span className="shrink-0 text-sm font-semibold tabular-nums">{formatMoney(entry.amount)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <p className="px-1 text-xs text-muted-foreground">记录会按工作区和账号隔离保存。建议补充分类、支付方式和消费地点，月底分析会更准确。</p>
          </div>
        </div>
      </section>
    </div>
  );
}
