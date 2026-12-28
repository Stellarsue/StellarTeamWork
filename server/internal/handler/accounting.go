package handler

import (
	"encoding/json"
	"errors"
	"math/big"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
)

var accountingAmountPattern = regexp.MustCompile(`^\d+(?:\.\d{1,2})?$`)
var accountingDefaultCategories = []string{"餐饮", "交通", "购物", "居住", "娱乐", "医疗", "教育", "其他"}

type accountingEntryRequest struct {
	Amount        string  `json:"amount"`
	Currency      string  `json:"currency"`
	Note          string  `json:"note"`
	Category      *string `json:"category"`
	PaymentMethod *string `json:"payment_method"`
	SourceText    string  `json:"source_text"`
	OccurredAt    string  `json:"occurred_at"`
}

type updateAccountingEntryRequest struct {
	Amount   string  `json:"amount"`
	Note     string  `json:"note"`
	Category *string `json:"category"`
}

type accountingCategoryRequest struct {
	Name string `json:"name"`
}

func (h *Handler) ListAccountingCategories(w http.ResponseWriter, r *http.Request) {
	userID, ok := requireUserID(w, r)
	if !ok {
		return
	}
	workspaceID := ctxWorkspaceID(r.Context())
	if _, ok := parseUUIDOrBadRequest(w, workspaceID, "workspace id"); !ok {
		return
	}
	rows, err := h.DB.Query(r.Context(), `SELECT id::text, name, created_at
        FROM accounting_category
        WHERE workspace_id = $1::uuid AND user_id = $2::uuid
        ORDER BY created_at ASC, id ASC
        LIMIT 200`, workspaceID, userID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to list accounting categories")
		return
	}
	defer rows.Close()
	categories := make([]map[string]any, 0)
	for rows.Next() {
		var id, name string
		var createdAt time.Time
		if err := rows.Scan(&id, &name, &createdAt); err != nil {
			writeError(w, http.StatusInternalServerError, "failed to read accounting category")
			return
		}
		categories = append(categories, accountingCategoryJSON(id, name, createdAt))
	}
	if err := rows.Err(); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to list accounting categories")
		return
	}
	writeJSON(w, http.StatusOK, categories)
}

func (h *Handler) CreateAccountingCategory(w http.ResponseWriter, r *http.Request) {
	userID, ok := requireUserID(w, r)
	if !ok {
		return
	}
	workspaceID := ctxWorkspaceID(r.Context())
	if _, ok := parseUUIDOrBadRequest(w, workspaceID, "workspace id"); !ok {
		return
	}
	var req accountingCategoryRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" || len([]rune(name)) > 50 {
		writeError(w, http.StatusBadRequest, "category name is required and must be at most 50 characters")
		return
	}
	if isAccountingDefaultCategory(name) {
		writeError(w, http.StatusConflict, "category already exists")
		return
	}

	var id, savedName string
	var createdAt time.Time
	err := h.DB.QueryRow(r.Context(), `INSERT INTO accounting_category (workspace_id, user_id, name)
        VALUES ($1::uuid, $2::uuid, $3)
        ON CONFLICT DO NOTHING
        RETURNING id::text, name, created_at`, workspaceID, userID, name).
		Scan(&id, &savedName, &createdAt)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusConflict, "category already exists")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to save accounting category")
		return
	}
	writeJSON(w, http.StatusCreated, accountingCategoryJSON(id, savedName, createdAt))
}

func isAccountingDefaultCategory(name string) bool {
	for _, category := range accountingDefaultCategories {
		if strings.EqualFold(category, name) {
			return true
		}
	}
	return false
}

func (h *Handler) ListAccountingEntries(w http.ResponseWriter, r *http.Request) {
	userID, ok := requireUserID(w, r)
	if !ok {
		return
	}
	workspaceID := ctxWorkspaceID(r.Context())
	if _, ok := parseUUIDOrBadRequest(w, workspaceID, "workspace id"); !ok {
		return
	}
	from := r.URL.Query().Get("from")
	to := r.URL.Query().Get("to")
	query := `SELECT id::text, workspace_id::text, user_id::text, amount::text, currency, note,
        COALESCE(category, ''), COALESCE(payment_method, ''), source_text, occurred_at, created_at, updated_at
        FROM accounting_entry WHERE workspace_id = $1::uuid AND user_id = $2::uuid`
	args := []any{workspaceID, userID}
	if from != "" {
		fromTime, err := time.Parse(time.RFC3339, from)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid from")
			return
		}
		query += " AND occurred_at >= $3"
		args = append(args, fromTime)
	}
	if to != "" {
		toTime, err := time.Parse(time.RFC3339, to)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid to")
			return
		}
		query += " AND occurred_at < $" + itoa(len(args)+1)
		args = append(args, toTime)
	}
	query += " ORDER BY occurred_at DESC, id DESC LIMIT 1000"
	rows, err := h.DB.Query(r.Context(), query, args...)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to list accounting entries")
		return
	}
	defer rows.Close()
	entries := make([]map[string]any, 0)
	for rows.Next() {
		var id, ws, user, amount, currency, note, category, paymentMethod, sourceText string
		var occurredAt, createdAt, updatedAt time.Time
		if err := rows.Scan(&id, &ws, &user, &amount, &currency, &note, &category, &paymentMethod, &sourceText, &occurredAt, &createdAt, &updatedAt); err != nil {
			writeError(w, http.StatusInternalServerError, "failed to read accounting entry")
			return
		}
		entries = append(entries, accountingEntryJSON(id, ws, user, amount, currency, note, category, paymentMethod, sourceText, occurredAt, createdAt, updatedAt))
	}
	if err := rows.Err(); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to list accounting entries")
		return
	}
	writeJSON(w, http.StatusOK, entries)
}

func (h *Handler) CreateAccountingEntry(w http.ResponseWriter, r *http.Request) {
	userID, ok := requireUserID(w, r)
	if !ok {
		return
	}
	workspaceID := ctxWorkspaceID(r.Context())
	if _, ok := parseUUIDOrBadRequest(w, workspaceID, "workspace id"); !ok {
		return
	}
	var req accountingEntryRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	req.Amount = strings.TrimSpace(req.Amount)
	rat, validAmount := new(big.Rat).SetString(req.Amount)
	if !accountingAmountPattern.MatchString(req.Amount) || !validAmount || rat.Sign() <= 0 {
		writeError(w, http.StatusBadRequest, "amount must be a positive number with up to two decimals")
		return
	}
	req.Note = strings.TrimSpace(req.Note)
	req.SourceText = strings.TrimSpace(req.SourceText)
	if req.Note == "" || len([]rune(req.Note)) > 500 || req.SourceText == "" || len([]rune(req.SourceText)) > 1000 {
		writeError(w, http.StatusBadRequest, "note and source_text are required and must be short")
		return
	}
	if req.Currency == "" {
		req.Currency = "CNY"
	}
	if len(req.Currency) > 3 || len(req.Note) > 500 {
		writeError(w, http.StatusBadRequest, "invalid currency or note")
		return
	}
	occurredAt := time.Now().UTC()
	if req.OccurredAt != "" {
		parsedOccurredAt, err := time.Parse(time.RFC3339, req.OccurredAt)
		if err != nil {
			writeError(w, http.StatusBadRequest, "invalid occurred_at")
			return
		}
		occurredAt = parsedOccurredAt
	}
	var id, ws, user, amount, currency, note, category, paymentMethod, sourceText string
	var createdAt, updatedAt time.Time
	err := h.DB.QueryRow(r.Context(), `INSERT INTO accounting_entry
        (workspace_id, user_id, amount, currency, note, category, payment_method, source_text, occurred_at)
        VALUES ($1::uuid, $2::uuid, $3::numeric, $4, $5, $6, $7, $8, $9)
        RETURNING id::text, workspace_id::text, user_id::text, amount::text, currency, note,
          COALESCE(category, ''), COALESCE(payment_method, ''), source_text, occurred_at, created_at, updated_at`,
		workspaceID, userID, req.Amount, req.Currency, req.Note, req.Category, req.PaymentMethod, req.SourceText, occurredAt).
		Scan(&id, &ws, &user, &amount, &currency, &note, &category, &paymentMethod, &sourceText, &occurredAt, &createdAt, &updatedAt)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to save accounting entry")
		return
	}
	writeJSON(w, http.StatusCreated, accountingEntryJSON(id, ws, user, amount, currency, note, category, paymentMethod, sourceText, occurredAt, createdAt, updatedAt))
}

func (h *Handler) UpdateAccountingEntry(w http.ResponseWriter, r *http.Request) {
	userID, ok := requireUserID(w, r)
	if !ok {
		return
	}
	workspaceID := ctxWorkspaceID(r.Context())
	if _, ok := parseUUIDOrBadRequest(w, workspaceID, "workspace id"); !ok {
		return
	}
	entryID := chi.URLParam(r, "entryId")
	if _, ok := parseUUIDOrBadRequest(w, entryID, "entry id"); !ok {
		return
	}
	var req updateAccountingEntryRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	req.Amount = strings.TrimSpace(req.Amount)
	rat, validAmount := new(big.Rat).SetString(req.Amount)
	if !accountingAmountPattern.MatchString(req.Amount) || !validAmount || rat.Sign() <= 0 {
		writeError(w, http.StatusBadRequest, "amount must be a positive number with up to two decimals")
		return
	}
	req.Note = strings.TrimSpace(req.Note)
	if req.Note == "" || len([]rune(req.Note)) > 500 {
		writeError(w, http.StatusBadRequest, "note is required and must be at most 500 characters")
		return
	}
	if req.Category != nil {
		category := strings.TrimSpace(*req.Category)
		if len([]rune(category)) > 100 {
			writeError(w, http.StatusBadRequest, "category is too long")
			return
		}
		if category == "" {
			req.Category = nil
		} else {
			req.Category = &category
		}
	}

	var id, ws, user, amount, currency, note, category, paymentMethod, sourceText string
	var occurredAt, createdAt, updatedAt time.Time
	err := h.DB.QueryRow(r.Context(), `UPDATE accounting_entry
		SET amount = $4::numeric, note = $5, category = $6, updated_at = now()
        WHERE id = $1::uuid AND workspace_id = $2::uuid AND user_id = $3::uuid
        RETURNING id::text, workspace_id::text, user_id::text, amount::text, currency, note,
          COALESCE(category, ''), COALESCE(payment_method, ''), source_text, occurred_at, created_at, updated_at`,
		entryID, workspaceID, userID, req.Amount, req.Note, req.Category).
		Scan(&id, &ws, &user, &amount, &currency, &note, &category, &paymentMethod, &sourceText, &occurredAt, &createdAt, &updatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "accounting entry not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to update accounting entry")
		return
	}
	writeJSON(w, http.StatusOK, accountingEntryJSON(id, ws, user, amount, currency, note, category, paymentMethod, sourceText, occurredAt, createdAt, updatedAt))
}

func (h *Handler) GetAccountingSummary(w http.ResponseWriter, r *http.Request) {
	userID, ok := requireUserID(w, r)
	if !ok {
		return
	}
	workspaceID := ctxWorkspaceID(r.Context())
	if _, ok := parseUUIDOrBadRequest(w, workspaceID, "workspace id"); !ok {
		return
	}
	month := r.URL.Query().Get("month")
	monthStart, err := time.Parse("2006-01", month)
	if err != nil {
		writeError(w, http.StatusBadRequest, "month must use YYYY-MM")
		return
	}
	monthEnd := monthStart.AddDate(0, 1, 0)
	var total string
	var count int
	if err := h.DB.QueryRow(r.Context(), `SELECT COALESCE(SUM(amount), 0)::text, COUNT(*)
        FROM accounting_entry WHERE workspace_id = $1::uuid AND user_id = $2::uuid
          AND occurred_at >= $3 AND occurred_at < $4`, workspaceID, userID, monthStart, monthEnd).Scan(&total, &count); err != nil {
		writeError(w, http.StatusInternalServerError, "failed to summarize accounting entries")
		return
	}
	rows, err := h.DB.Query(r.Context(), `SELECT COALESCE(category, '其他'), COALESCE(SUM(amount), 0)::text
        FROM accounting_entry WHERE workspace_id = $1::uuid AND user_id = $2::uuid
          AND occurred_at >= $3 AND occurred_at < $4 GROUP BY 1 ORDER BY SUM(amount) DESC`, workspaceID, userID, monthStart, monthEnd)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to group accounting entries")
		return
	}
	defer rows.Close()
	byCategory := map[string]string{}
	for rows.Next() {
		var category, amount string
		if err := rows.Scan(&category, &amount); err != nil {
			writeError(w, http.StatusInternalServerError, "failed to read accounting summary")
			return
		}
		byCategory[category] = amount
	}
	writeJSON(w, http.StatusOK, map[string]any{"month": month, "total": total, "count": count, "by_category": byCategory})
}

func accountingEntryJSON(id, workspaceID, userID, amount, currency, note, category, paymentMethod, sourceText string, occurredAt, createdAt, updatedAt time.Time) map[string]any {
	return map[string]any{"id": id, "workspace_id": workspaceID, "user_id": userID, "amount": amount, "currency": currency, "note": note, "category": nullableString(category), "payment_method": nullableString(paymentMethod), "source_text": sourceText, "occurred_at": occurredAt.UTC().Format(time.RFC3339Nano), "created_at": createdAt.UTC().Format(time.RFC3339Nano), "updated_at": updatedAt.UTC().Format(time.RFC3339Nano)}
}

func accountingCategoryJSON(id, name string, createdAt time.Time) map[string]any {
	return map[string]any{"id": id, "name": name, "created_at": createdAt.UTC().Format(time.RFC3339Nano)}
}

func nullableString(value string) any {
	if value == "" {
		return nil
	}
	return value
}

func itoa(value int) string {
	return strconv.Itoa(value)
}
