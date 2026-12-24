package handler

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/multica-ai/multica/server/pkg/protocol"
	"github.com/redis/go-redis/v9"
)

const (
	codexProviderSwitchKeyPrefix     = "mul:" + runtimePendingRedisHashTag + ":codex_provider:req:"
	codexProviderSwitchPendingPrefix = "mul:" + runtimePendingRedisHashTag + ":codex_provider:pending:"
	codexProviderSwitchPopMaxRetries = 5
)

func codexProviderSwitchKey(id string) string { return codexProviderSwitchKeyPrefix + id }
func codexProviderSwitchPendingKey(runtimeID string) string {
	return codexProviderSwitchPendingPrefix + runtimeID
}

type RedisCodexProviderSwitchStore struct{ rdb redis.UniversalClient }

func NewRedisCodexProviderSwitchStore(rdb redis.UniversalClient) *RedisCodexProviderSwitchStore {
	return &RedisCodexProviderSwitchStore{rdb: rdb}
}

func (s *RedisCodexProviderSwitchStore) Create(ctx context.Context, runtimeID, providerID, initiatorUserID string) (*CodexProviderSwitchRequest, error) {
	now := time.Now()
	req := &CodexProviderSwitchRequest{
		ID: randomID(), RuntimeID: runtimeID, ProviderID: providerID,
		InitiatorUserID: initiatorUserID, Status: CodexProviderSwitchPending,
		CreatedAt: now, UpdatedAt: now,
	}
	data, err := json.Marshal(req)
	if err != nil {
		return nil, fmt.Errorf("marshal Codex provider switch: %w", err)
	}
	key := codexProviderSwitchKey(req.ID)
	pending := codexProviderSwitchPendingKey(runtimeID)
	// A single unfinished switch per runtime. The active marker is separate so
	// two web requests cannot queue conflicting changes on the same daemon.
	active := pending + ":active"
	created, err := createCodexProviderSwitchScript.Run(ctx, s.rdb,
		[]string{active, key, pending}, req.ID, data, int(codexProviderSwitchRetention.Seconds()), now.UnixNano()).Int64()
	if err != nil {
		return nil, fmt.Errorf("persist Codex provider switch: %w", err)
	}
	if created == 0 {
		return nil, errCodexProviderSwitchInProgress
	}
	return req, nil
}

var createCodexProviderSwitchScript = redis.NewScript(`
if not redis.call('SET', KEYS[1], ARGV[1], 'NX', 'EX', tonumber(ARGV[3])) then
    return 0
end
redis.call('SET', KEYS[2], ARGV[2], 'EX', tonumber(ARGV[3]))
redis.call('ZADD', KEYS[3], ARGV[4], ARGV[1])
redis.call('EXPIRE', KEYS[3], tonumber(ARGV[3]))
return 1
`)

func (s *RedisCodexProviderSwitchStore) Get(ctx context.Context, id string) (*CodexProviderSwitchRequest, error) {
	return s.load(ctx, id)
}

func (s *RedisCodexProviderSwitchStore) load(ctx context.Context, id string) (*CodexProviderSwitchRequest, error) {
	raw, err := s.rdb.Get(ctx, codexProviderSwitchKey(id)).Bytes()
	if errors.Is(err, redis.Nil) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("get Codex provider switch: %w", err)
	}
	var req CodexProviderSwitchRequest
	if err := json.Unmarshal(raw, &req); err != nil {
		return nil, fmt.Errorf("decode Codex provider switch: %w", err)
	}
	if applyCodexProviderSwitchTimeout(&req, time.Now()) {
		if err := s.persist(ctx, &req); err != nil {
			return nil, err
		}
		s.rdb.ZRem(ctx, codexProviderSwitchPendingKey(req.RuntimeID), req.ID)
		s.rdb.Del(ctx, codexProviderSwitchPendingKey(req.RuntimeID)+":active")
	}
	return &req, nil
}

func (s *RedisCodexProviderSwitchStore) persist(ctx context.Context, req *CodexProviderSwitchRequest) error {
	data, err := json.Marshal(req)
	if err != nil {
		return fmt.Errorf("marshal Codex provider switch: %w", err)
	}
	if err := s.rdb.Set(ctx, codexProviderSwitchKey(req.ID), data, codexProviderSwitchRetention).Err(); err != nil {
		return fmt.Errorf("persist Codex provider switch: %w", err)
	}
	return nil
}

func (s *RedisCodexProviderSwitchStore) HasPending(ctx context.Context, runtimeID string) (bool, error) {
	n, err := s.rdb.ZCard(ctx, codexProviderSwitchPendingKey(runtimeID)).Result()
	if err != nil {
		return false, fmt.Errorf("check Codex provider switch queue: %w", err)
	}
	return n > 0, nil
}

func (s *RedisCodexProviderSwitchStore) PopPending(ctx context.Context, runtimeID string) (*CodexProviderSwitchRequest, error) {
	pending := codexProviderSwitchPendingKey(runtimeID)
	for attempt := 0; attempt < codexProviderSwitchPopMaxRetries; attempt++ {
		ids, err := s.rdb.ZRange(ctx, pending, 0, 0).Result()
		if err != nil {
			return nil, fmt.Errorf("read Codex provider switch queue: %w", err)
		}
		if len(ids) == 0 {
			return nil, nil
		}
		id := ids[0]
		req, err := s.load(ctx, id)
		if err != nil {
			return nil, err
		}
		if req == nil || req.Status != CodexProviderSwitchPending {
			s.rdb.ZRem(ctx, pending, id)
			continue
		}
		now := time.Now()
		req.Status = CodexProviderSwitchRunning
		req.RunStartedAt = &now
		req.UpdatedAt = now
		data, err := json.Marshal(req)
		if err != nil {
			return nil, fmt.Errorf("marshal Codex provider switch: %w", err)
		}
		won, err := claimPendingScript.Run(ctx, s.rdb, []string{pending, codexProviderSwitchKey(id)}, id, data, int(codexProviderSwitchRetention.Seconds())).Int64()
		if err != nil {
			return nil, fmt.Errorf("claim Codex provider switch: %w", err)
		}
		if won == 1 {
			return req, nil
		}
	}
	return nil, nil
}

func (s *RedisCodexProviderSwitchStore) Complete(ctx context.Context, id, currentProvider string, providers []protocol.CodexModelProvider) error {
	req, err := s.load(ctx, id)
	if err != nil || req == nil {
		return err
	}
	req.Status = CodexProviderSwitchCompleted
	req.CurrentProvider = currentProvider
	req.Providers = providers
	req.UpdatedAt = time.Now()
	if err := s.persist(ctx, req); err != nil {
		return err
	}
	return s.releaseActive(ctx, req.RuntimeID)
}

func (s *RedisCodexProviderSwitchStore) Fail(ctx context.Context, id, errMsg string) error {
	req, err := s.load(ctx, id)
	if err != nil || req == nil {
		return err
	}
	req.Status = CodexProviderSwitchFailed
	req.Error = errMsg
	req.UpdatedAt = time.Now()
	if err := s.persist(ctx, req); err != nil {
		return err
	}
	return s.releaseActive(ctx, req.RuntimeID)
}

func (s *RedisCodexProviderSwitchStore) releaseActive(ctx context.Context, runtimeID string) error {
	return s.rdb.Del(ctx, codexProviderSwitchPendingKey(runtimeID)+":active").Err()
}
