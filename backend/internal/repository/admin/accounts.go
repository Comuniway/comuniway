// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"errors"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/comuniway/comuniway/backend/internal/apperror"
	"github.com/comuniway/comuniway/backend/internal/repository/auth"
	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
)

type AccountPage struct {
	Items  []db.AdminAccountsSearchRow
	Total  int
	Online map[int32]bool
	Counts db.AdminAccountCountsRow
}

func (s *Store) Accounts(ctx context.Context, session Session, params db.AdminAccountsSearchParams, withCounts bool) (page AccountPage, err error) {
	err = s.authorized(ctx, session, read, func(q *db.Queries) error {
		params.Search = strings.TrimPrefix(strings.TrimSpace(params.Search), "@")
		if strings.ContainsRune(params.Search, 0) {
			return ErrInvalid
		}
		if withCounts || params.ScopeFilter == "online" {
			ids, e := q.AdminOnlineAccounts(ctx, 0)
			if e != nil {
				return e
			}
			page.Online = make(map[int32]bool, len(ids))
			for _, id := range ids {
				page.Online[id] = true
			}
			if actor := int32(session.UserID); !page.Online[actor] {
				ids = append(ids, actor)
				page.Online[actor] = true
			}
			if params.ScopeFilter == "online" {
				params.OnlineIds = ids
			}
		}
		if withCounts {
			counts, e := q.AdminAccountCounts(ctx)
			if e != nil {
				return e
			}
			page.Counts = counts
		}
		rows, e := q.AdminAccountsSearch(ctx, params)
		if e != nil {
			return e
		}
		page.Items = rows
		if len(rows) == 0 && params.PageOffset > 0 {
			// A filtered list can shrink while an administrator is paging.
			params.PageOffset, params.PageSize = 0, 1
			rows, e = q.AdminAccountsSearch(ctx, params)
			if e != nil {
				return e
			}
		}
		if len(rows) > 0 {
			page.Total = int(rows[0].Total)
		}
		return nil
	})
	return
}

type AccountProfile struct {
	db.AdminAccount
	Banner string
	Online bool
}

func (s *Store) Account(ctx context.Context, session Session, params db.AdminActionPageParams) (account AccountProfile, history []db.AdminActionPageRow, total int, err error) {
	err = s.authorized(ctx, session, read, func(q *db.Queries) error {
		var e error
		account.AdminAccount, e = q.AdminAccount(ctx, params.UserID)
		if errors.Is(e, pgx.ErrNoRows) {
			return ErrNoAccount
		}
		if e != nil {
			return e
		}
		account.Banner, e = q.AdminAccountBanner(ctx, params.UserID)
		if e != nil {
			return e
		}
		online, e := q.AdminOnlineAccounts(ctx, params.UserID)
		if e != nil {
			return e
		}
		account.Online = int(params.UserID) == session.UserID || len(online) > 0
		history, e = q.AdminActionPage(ctx, params)
		if e != nil {
			return e
		}
		if len(history) > 0 {
			total = int(history[0].Total)
		} else if params.PageOffset > 0 && account.Revision > 0 {
			params.PageOffset, params.PageSize = 0, 1
			first, e := q.AdminActionPage(ctx, params)
			if e != nil {
				return e
			}
			if len(first) > 0 {
				total = int(first[0].Total)
			}
		}
		return nil
	})
	return
}

type AccountAction struct {
	UserID          int32
	Action          string
	Reason          string
	ExpectedRole    string
	Revision        int32
	NewRole         string
	Permanent       bool
	DurationMinutes int32
	RestrictionID   int32
}

func (in AccountAction) valid() bool {
	if !validNote(in.Reason) || in.UserID <= 0 || in.Revision < 0 ||
		in.DurationMinutes < 0 || in.DurationMinutes > 5256000 ||
		(in.Permanent && in.Action != "ban") ||
		(in.DurationMinutes != 0 && in.Action != "mute" && in.Action != "ban") ||
		(in.RestrictionID != 0 && in.Action != "unmute" && in.Action != "unban") ||
		(in.NewRole != "" && in.Action != "role") {
		return false
	}
	switch in.Action {
	case "warn", "logout":
		return true
	case "mute":
		return in.DurationMinutes > 0
	case "ban":
		return in.Permanent != (in.DurationMinutes > 0)
	case "unban", "unmute":
		return in.RestrictionID > 0
	case "role":
		switch in.NewRole {
		case "member", "rude", "moderator":
			return in.NewRole != in.ExpectedRole
		}
	}
	return false
}

// A password check can be expensive. Do it outside the write transaction,
// then re-check the session, role and password snapshot under the lock.
func (s *Store) Act(ctx context.Context, session Session, in AccountAction, password string) error {
	if err := s.Check(ctx, session); err != nil {
		return err
	}
	if int(in.UserID) == session.UserID {
		return ErrSelf
	}
	if in.ExpectedRole == "superAdmin" || in.NewRole == "superAdmin" {
		return ErrProtectedAccount
	}
	in.Reason = strings.TrimSpace(in.Reason)
	if !in.valid() || (password != "" && in.Action != "role" && !in.Permanent) {
		return ErrInvalid
	}
	var verified string
	if in.Action == "role" || in.Permanent {
		if password == "" {
			return ErrPassword
		}
		var err error
		verified, err = auth.VerifyCurrent(ctx, db.New(s.pool), session.UserID, password)
		if errors.Is(err, apperror.IncorrectPasswordError) {
			return ErrPassword
		}
		if err != nil {
			return err
		}
	}
	return s.authorized(ctx, session, writeAccounts, func(q *db.Queries) error {
		if in.Action == "role" || in.Permanent {
			current, err := q.AuthPassword(ctx, int32(session.UserID))
			if err != nil {
				return err
			}
			if current != verified {
				return ErrPassword
			}
		}
		_, err := applyAccountAction(ctx, q, session, in)
		return err
	})
}

// Account changes and report decisions can be committed together. The
// caller has already checked the administrator in this transaction.
func applyAccountAction(ctx context.Context, q *db.Queries, session Session, in AccountAction) (int32, error) {
	if int(in.UserID) == session.UserID {
		return 0, ErrSelf
	}
	if in.ExpectedRole == "superAdmin" || in.NewRole == "superAdmin" {
		return 0, ErrProtectedAccount
	}
	if !in.valid() {
		return 0, ErrInvalid
	}
	// Keep the lock order shared by login and credential changes. A
	// concurrent login either finishes first and is revoked, or sees the ban.
	if _, err := q.AuthLockCredentials(ctx, in.UserID); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return 0, ErrNoAccount
		}
		return 0, err
	}
	role, err := q.AdminLockTarget(ctx, in.UserID)
	// The SQL predicate checks the actual role, even for a forged or
	// stale expected role. Never lock a second administrator for update.
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, ErrProtectedAccount
	}
	if err != nil {
		return 0, err
	}
	if in.ExpectedRole != role {
		return 0, ErrConflict
	}
	account, err := q.AdminAccount(ctx, in.UserID)
	if err != nil {
		return 0, err
	}
	if account.Revision != in.Revision {
		return 0, ErrConflict
	}

	action := db.AdminActionCreateParams{
		UserID: in.UserID, ActorID: int32(session.UserID), Action: in.Action, Reason: in.Reason,
		DurationMinutes: pgtype.Int4{Int32: in.DurationMinutes, Valid: in.DurationMinutes > 0},
	}
	switch in.Action {
	case "mute":
		if account.MuteID.Valid || account.BanID.Valid {
			return 0, ErrConflict
		}
	case "ban":
		if account.BanID.Valid {
			return 0, ErrConflict
		}
	case "unmute", "unban":
		target := account.MuteID
		if in.Action == "unban" {
			target = account.BanID
		}
		if !target.Valid || target.Int32 != in.RestrictionID {
			return 0, ErrConflict
		}
		action.LiftedID = target
	case "role":
		if in.NewRole == "moderator" && (account.BanID.Valid || account.MuteID.Valid) {
			return 0, ErrRestrictedRole
		}
		action.PreviousRole = pgtype.Text{String: role, Valid: true}
		action.NewRole = pgtype.Text{String: in.NewRole, Valid: true}
		if err := q.AdminChangeRole(ctx, db.AdminChangeRoleParams{ID: in.UserID, Role: in.NewRole}); err != nil {
			return 0, err
		}
	}
	if in.Action == "ban" || in.Action == "logout" || in.Action == "role" {
		n, err := q.AdminRevokeSessions(ctx, in.UserID)
		if err != nil {
			return 0, err
		}
		if n == 0 && in.Action == "logout" {
			return 0, ErrConflict
		}
		action.EndedSessions = int32(n)
	}
	return q.AdminActionCreate(ctx, action)
}
