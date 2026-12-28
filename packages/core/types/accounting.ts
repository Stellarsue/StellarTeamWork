export interface AccountingEntry {
  id: string;
  workspace_id: string;
  user_id: string;
  amount: string;
  currency: string;
  note: string;
  category: string | null;
  payment_method: string | null;
  source_text: string;
  occurred_at: string;
  created_at: string;
  updated_at: string;
}

export interface AccountingCategory {
  id: string;
  name: string;
  created_at: string;
}

export interface CreateAccountingEntryRequest {
  amount: string;
  currency?: string;
  note: string;
  category?: string | null;
  payment_method?: string | null;
  source_text: string;
  occurred_at?: string;
}

export interface CreateAccountingCategoryRequest {
  name: string;
}

export interface UpdateAccountingEntryRequest {
  amount: string;
  note: string;
  category: string | null;
}

export interface AccountingSummary {
  month: string;
  total: string;
  count: number;
  by_category: Record<string, string>;
}
