package handler

import (
	"context"
	"sync"
	"time"

	"github.com/multica-ai/multica/server/pkg/protocol"
)

type CodexProviderSwitchStatus string

const (
	CodexProviderSwitchPending   CodexProviderSwitchStatus = "pending"
	CodexProviderSwitchRunning   CodexProviderSwitchStatus = "running"
	CodexProviderSwitchCompleted CodexProviderSwitchStatus = "completed"
	CodexProviderSwitchFailed    CodexProviderSwitchStatus = "failed"
	CodexProviderSwitchTimeout   CodexProviderSwitchStatus = "timeout"
)

type CodexProviderSwitchRequest struct {
	ID              string                        `json:"id"`
	RuntimeID       string                        `json:"runtime_id"`
	ProviderID      string                        `json:"provider_id"`
	InitiatorUserID string                        `json:"-"`
	Status          CodexProviderSwitchStatus     `json:"status"`
	CurrentProvider string                        `json:"current_provider,omitempty"`
	Providers       []protocol.CodexModelProvider `json:"providers,omitempty"`
	Error           string                        `json:"error,omitempty"`
	CreatedAt       time.Time                     `json:"created_at"`
	UpdatedAt       time.Time                     `json:"updated_at"`
	RunStartedAt    *time.Time                    `json:"-"`
}

const (
	codexProviderSwitchPendingTimeout = 30 * time.Second
	codexProviderSwitchRunningTimeout = 60 * time.Second
	codexProviderSwitchRetention      = 2 * time.Minute
)

var errCodexProviderSwitchInProgress = &codexProviderSwitchError{"a provider switch is already pending"}

type codexProviderSwitchError struct{ message string }

func (e *codexProviderSwitchError) Error() string { return e.message }

func applyCodexProviderSwitchTimeout(req *CodexProviderSwitchRequest, now time.Time) bool {
	switch req.Status {
	case CodexProviderSwitchPending:
		if now.Sub(req.CreatedAt) > codexProviderSwitchPendingTimeout {
			req.Status = CodexProviderSwitchTimeout
			req.Error = "daemon did not respond within 30 seconds"
			req.UpdatedAt = now
			return true
		}
	case CodexProviderSwitchRunning:
		if req.RunStartedAt != nil && now.Sub(*req.RunStartedAt) > codexProviderSwitchRunningTimeout {
			req.Status = CodexProviderSwitchTimeout
			req.Error = "daemon did not finish within 60 seconds"
			req.UpdatedAt = now
			return true
		}
	}
	return false
}

func codexProviderSwitchTerminal(status CodexProviderSwitchStatus) bool {
	return status == CodexProviderSwitchCompleted || status == CodexProviderSwitchFailed || status == CodexProviderSwitchTimeout
}

type CodexProviderSwitchStore interface {
	Create(ctx context.Context, runtimeID, providerID, initiatorUserID string) (*CodexProviderSwitchRequest, error)
	Get(ctx context.Context, id string) (*CodexProviderSwitchRequest, error)
	HasPending(ctx context.Context, runtimeID string) (bool, error)
	PopPending(ctx context.Context, runtimeID string) (*CodexProviderSwitchRequest, error)
	Complete(ctx context.Context, id, currentProvider string, providers []protocol.CodexModelProvider) error
	Fail(ctx context.Context, id, errMsg string) error
}

type InMemoryCodexProviderSwitchStore struct {
	mu       sync.Mutex
	requests map[string]*CodexProviderSwitchRequest
}

func NewInMemoryCodexProviderSwitchStore() *InMemoryCodexProviderSwitchStore {
	return &InMemoryCodexProviderSwitchStore{requests: make(map[string]*CodexProviderSwitchRequest)}
}

func (s *InMemoryCodexProviderSwitchStore) Create(_ context.Context, runtimeID, providerID, initiatorUserID string) (*CodexProviderSwitchRequest, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now()
	for id, req := range s.requests {
		applyCodexProviderSwitchTimeout(req, now)
		if codexProviderSwitchTerminal(req.Status) {
			if now.Sub(req.UpdatedAt) > codexProviderSwitchRetention {
				delete(s.requests, id)
			}
			continue
		}
		if req.RuntimeID == runtimeID {
			return nil, errCodexProviderSwitchInProgress
		}
	}
	req := &CodexProviderSwitchRequest{
		ID:              randomID(),
		RuntimeID:       runtimeID,
		ProviderID:      providerID,
		InitiatorUserID: initiatorUserID,
		Status:          CodexProviderSwitchPending,
		CreatedAt:       now,
		UpdatedAt:       now,
	}
	s.requests[req.ID] = req
	return cloneCodexProviderSwitchRequest(req), nil
}

func (s *InMemoryCodexProviderSwitchStore) Get(_ context.Context, id string) (*CodexProviderSwitchRequest, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	req := s.requests[id]
	if req == nil {
		return nil, nil
	}
	applyCodexProviderSwitchTimeout(req, time.Now())
	return cloneCodexProviderSwitchRequest(req), nil
}

func (s *InMemoryCodexProviderSwitchStore) HasPending(_ context.Context, runtimeID string) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now()
	for _, req := range s.requests {
		applyCodexProviderSwitchTimeout(req, now)
		if req.RuntimeID == runtimeID && req.Status == CodexProviderSwitchPending {
			return true, nil
		}
	}
	return false, nil
}

func (s *InMemoryCodexProviderSwitchStore) PopPending(_ context.Context, runtimeID string) (*CodexProviderSwitchRequest, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now()
	var oldest *CodexProviderSwitchRequest
	for _, req := range s.requests {
		applyCodexProviderSwitchTimeout(req, now)
		if req.RuntimeID == runtimeID && req.Status == CodexProviderSwitchPending && (oldest == nil || req.CreatedAt.Before(oldest.CreatedAt)) {
			oldest = req
		}
	}
	if oldest == nil {
		return nil, nil
	}
	oldest.Status = CodexProviderSwitchRunning
	oldest.RunStartedAt = &now
	oldest.UpdatedAt = now
	return cloneCodexProviderSwitchRequest(oldest), nil
}

func (s *InMemoryCodexProviderSwitchStore) Complete(_ context.Context, id, currentProvider string, providers []protocol.CodexModelProvider) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if req := s.requests[id]; req != nil {
		req.Status = CodexProviderSwitchCompleted
		req.CurrentProvider = currentProvider
		req.Providers = providers
		req.UpdatedAt = time.Now()
	}
	return nil
}

func (s *InMemoryCodexProviderSwitchStore) Fail(_ context.Context, id, errMsg string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if req := s.requests[id]; req != nil {
		req.Status = CodexProviderSwitchFailed
		req.Error = errMsg
		req.UpdatedAt = time.Now()
	}
	return nil
}

func cloneCodexProviderSwitchRequest(req *CodexProviderSwitchRequest) *CodexProviderSwitchRequest {
	copy := *req
	copy.Providers = append([]protocol.CodexModelProvider(nil), req.Providers...)
	return &copy
}
