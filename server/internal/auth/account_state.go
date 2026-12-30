package auth

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/redis/go-redis/v9"
)

const (
	// AccountDeletedError is the client-facing message for a credential whose
	// account has been deleted (MUL-10578).
	AccountDeletedError = "account deleted"
	// AccountDeletedCode is the machine-readable `code` sent with it. The
	// response is a 401, so clients end the session.
	AccountDeletedCode = "account_deleted"
	// AccountDeletedBody is the JSON error body carrying both.
	AccountDeletedBody = `{"error":"` + AccountDeletedError + `","code":"` + AccountDeletedCode + `"}`
)

var ErrAccountDeleted = errors.New(AccountDeletedError)

// AccountDeletedLoader reports whether the account has been deleted. An
// account that does not exist is not an error and reads as live, like every
// other credential check that resolves a user id.
type AccountDeletedLoader func(ctx context.Context, userID string) (bool, error)

// AccountDisabledLoader reports whether the account has been disabled by a
// workspace owner or admin. A disabled account keeps its data but cannot
// authenticate or use an existing session.
type AccountDisabledLoader func(ctx context.Context, userID string) (bool, error)

const (
	accountStateKeyPrefix = "mul:auth:account_deleted:v1:"
	accountStateLive      = "live"
	accountStateDeleted   = "deleted"
	accountStateDisabled  = "disabled"

	// accountLiveTTL bounds how long a "live" answer is reused before the
	// database is asked again. A deletion overwrites the shared entry at
	// once, so this only matters when that write fails.
	accountLiveTTL = time.Minute
	// accountDeletedTTL keeps the shared "deleted" entry for as long as any
	// session token minted before the deletion can still be presented. When
	// it expires the database answers the same.
	accountDeletedTTL = 31 * 24 * time.Hour
)

// AccountStates answers "has this account been deleted?" for every
// authenticated request, so a session token or any other credential minted
// before a deletion stops working everywhere at once.
//
// Deletion is final, so a "deleted" answer is kept in process for good. With
// Redis, "live" answers are shared there: a miss fills the entry with SETNX
// and a deletion overwrites it with SET, so a request that read the database
// just before the deletion committed can never write its stale answer over
// the new one. Without Redis (a single-node install) "live" answers are kept
// in process for accountLiveTTL and a deletion on this process replaces them.
//
// A nil *AccountStates treats every account as live.
type AccountStates struct {
	rdb          redis.UniversalClient
	load         AccountDeletedLoader
	loadDisabled AccountDisabledLoader
	now          func() time.Time

	deleted      sync.Map // userID -> struct{}
	live         sync.Map // userID -> time.Time (expiry), only without Redis
	disabled     sync.Map // userID -> struct{}
	disabledLive sync.Map // userID -> time.Time (expiry), only without Redis
}

func NewAccountStates(rdb redis.UniversalClient, load AccountDeletedLoader) *AccountStates {
	return NewAccountStatesWithDisabled(rdb, load, nil)
}

// NewAccountStatesWithDisabled installs deleted and disabled account lookups.
// The separate constructor keeps existing callers and tests that only need
// deletion state source-compatible.
func NewAccountStatesWithDisabled(rdb redis.UniversalClient, load AccountDeletedLoader, loadDisabled AccountDisabledLoader) *AccountStates {
	if load == nil {
		if loadDisabled == nil {
			return nil
		}
	}
	return &AccountStates{rdb: rdb, load: load, loadDisabled: loadDisabled, now: time.Now}
}

func accountStateKey(userID string) string { return accountStateKeyPrefix + userID }

const accountDisabledStateKeyPrefix = "mul:auth:account_disabled:v1:"

func accountDisabledStateKey(userID string) string { return accountDisabledStateKeyPrefix + userID }

func normalizeAccountUserID(userID string) string {
	return strings.ToLower(strings.TrimSpace(userID))
}

// IsDeleted reports whether the account has been deleted. An error means the
// answer is unknown and the caller must refuse the request rather than guess.
func (a *AccountStates) IsDeleted(ctx context.Context, userID string) (bool, error) {
	userID = normalizeAccountUserID(userID)
	if a == nil || a.load == nil || userID == "" {
		return false, nil
	}
	if _, ok := a.deleted.Load(userID); ok {
		return true, nil
	}
	if a.rdb == nil {
		if expiry, ok := a.live.Load(userID); ok && a.now().Before(expiry.(time.Time)) {
			return false, nil
		}
	} else {
		v, err := a.rdb.Get(ctx, accountStateKey(userID)).Result()
		switch {
		case err == nil && v == accountStateDeleted:
			a.deleted.Store(userID, struct{}{})
			return true, nil
		case err == nil && v == accountStateLive:
			return false, nil
		case err != nil && !errors.Is(err, redis.Nil):
			slog.Warn("account_state: get failed; falling back to DB", "error", err)
		}
	}

	deleted, err := a.load(ctx, userID)
	if err != nil {
		return false, err
	}
	if deleted {
		a.deleted.Store(userID, struct{}{})
		if a.rdb != nil {
			if err := a.rdb.Set(ctx, accountStateKey(userID), accountStateDeleted, accountDeletedTTL).Err(); err != nil {
				slog.Warn("account_state: set deleted failed", "error", err)
			}
		}
		return true, nil
	}
	if a.rdb == nil {
		a.live.Store(userID, a.now().Add(accountLiveTTL))
	} else if err := a.rdb.SetNX(ctx, accountStateKey(userID), accountStateLive, accountLiveTTL).Err(); err != nil {
		slog.Warn("account_state: fill failed", "error", err)
	}
	return false, nil
}

// IsDisabled reports whether the account has been administratively disabled.
// Disabled state is cached separately from deletion so re-enabling an account
// can invalidate it without disturbing the permanent deletion tombstone.
func (a *AccountStates) IsDisabled(ctx context.Context, userID string) (bool, error) {
	userID = normalizeAccountUserID(userID)
	if a == nil || a.loadDisabled == nil || userID == "" {
		return false, nil
	}
	if _, ok := a.disabled.Load(userID); ok {
		return true, nil
	}
	if a.rdb == nil {
		if expiry, ok := a.disabledLive.Load(userID); ok && a.now().Before(expiry.(time.Time)) {
			return false, nil
		}
	} else {
		v, err := a.rdb.Get(ctx, accountDisabledStateKey(userID)).Result()
		switch {
		case err == nil && v == accountStateDisabled:
			a.disabled.Store(userID, struct{}{})
			return true, nil
		case err == nil && v == accountStateLive:
			return false, nil
		case err != nil && !errors.Is(err, redis.Nil):
			slog.Warn("account_state: disabled get failed; falling back to DB", "error", err)
		}
	}

	disabled, err := a.loadDisabled(ctx, userID)
	if err != nil {
		return false, err
	}
	if disabled {
		a.disabled.Store(userID, struct{}{})
		if a.rdb != nil {
			if err := a.rdb.Set(ctx, accountDisabledStateKey(userID), accountStateDisabled, accountDeletedTTL).Err(); err != nil {
				slog.Warn("account_state: set disabled failed", "error", err)
			}
		}
		return true, nil
	}
	if a.rdb == nil {
		a.disabledLive.Store(userID, a.now().Add(accountLiveTTL))
	} else if err := a.rdb.SetNX(ctx, accountDisabledStateKey(userID), accountStateLive, accountLiveTTL).Err(); err != nil {
		slog.Warn("account_state: disabled fill failed", "error", err)
	}
	return false, nil
}

// MarkDeleted records a deletion that has just committed, so every node
// refuses the account on its next request. Call it after the commit.
func (a *AccountStates) MarkDeleted(ctx context.Context, userID string) {
	userID = normalizeAccountUserID(userID)
	if a == nil || userID == "" {
		return
	}
	a.deleted.Store(userID, struct{}{})
	a.live.Delete(userID)
	if a.rdb == nil {
		return
	}
	if err := a.rdb.Set(ctx, accountStateKey(userID), accountStateDeleted, accountDeletedTTL).Err(); err != nil {
		// The entry may still say "live"; drop it so other nodes go to the
		// database, and let its short TTL cover a failed delete too.
		slog.Warn("account_state: mark deleted failed; deleting", "error", err)
		_ = a.rdb.Del(ctx, accountStateKey(userID)).Err()
	}
}

// MarkDisabled updates the shared disabled cache immediately after an admin
// changes the account state. Clearing disabled state allows the next request
// to proceed without waiting for the live-entry TTL.
func (a *AccountStates) MarkDisabled(ctx context.Context, userID string, disabled bool) {
	userID = normalizeAccountUserID(userID)
	if a == nil || a.loadDisabled == nil || userID == "" {
		return
	}
	if !disabled {
		a.disabled.Delete(userID)
		a.disabledLive.Delete(userID)
		if a.rdb != nil {
			if err := a.rdb.Set(ctx, accountDisabledStateKey(userID), accountStateLive, accountLiveTTL).Err(); err != nil {
				slog.Warn("account_state: clear disabled failed", "error", err)
			}
		}
		return
	}
	a.disabled.Store(userID, struct{}{})
	a.disabledLive.Delete(userID)
	if a.rdb != nil {
		if err := a.rdb.Set(ctx, accountDisabledStateKey(userID), accountStateDisabled, accountDeletedTTL).Err(); err != nil {
			slog.Warn("account_state: mark disabled failed", "error", err)
			_ = a.rdb.Del(ctx, accountDisabledStateKey(userID)).Err()
		}
	}
}

var activeAccountStates atomic.Pointer[AccountStates]

// SetAccountStates installs the process-wide account state check. Passing nil
// disables it (every account reads as live).
func SetAccountStates(a *AccountStates) {
	activeAccountStates.Store(a)
}

// ActiveAccountStates returns the installed account state check, or nil.
func ActiveAccountStates() *AccountStates {
	return activeAccountStates.Load()
}

// CheckAccountNotDeleted returns ErrAccountDeleted for a deleted account, a
// lookup error when the state is unknown, or nil.
func CheckAccountNotDeleted(ctx context.Context, userID string) error {
	states := activeAccountStates.Load()
	if states == nil {
		return nil
	}
	deleted, err := states.IsDeleted(ctx, userID)
	if err != nil {
		return err
	}
	if deleted {
		return ErrAccountDeleted
	}
	return nil
}

// CheckAccountNotDisabled returns the same stable error used by the existing
// emergency denylist when a persisted account suspension is active.
func CheckAccountNotDisabled(ctx context.Context, userID string) error {
	states := activeAccountStates.Load()
	if states == nil {
		return nil
	}
	disabled, err := states.IsDisabled(ctx, userID)
	if err != nil {
		return err
	}
	if disabled {
		return ErrTemporarilyDisabledUser
	}
	return nil
}
