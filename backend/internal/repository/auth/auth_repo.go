// SPDX-License-Identifier: MIT
// Copyright 2026 Alex Syrnikov <alex19srv@gmail.com>

package auth

import (
	"context"
	"crypto/sha256"
	"errors"
	"strconv"
	"strings"
	"time"

	"github.com/comuniway/comuniway/backend/internal/apperror"
	"github.com/comuniway/comuniway/backend/internal/lib/password"
	"github.com/comuniway/comuniway/backend/internal/lib/ratelimit"
	"github.com/comuniway/comuniway/backend/internal/repository"
	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
	"github.com/comuniway/comuniway/backend/internal/service/model"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
)

type AuthRepo struct {
	pool     *pgxpool.Pool
	queries  *db.Queries
	attempts *ratelimit.Limiter
}

func NewAuthRepo(dsn string) (*AuthRepo, error) {
	pool, err := repository.PgPool(dsn)
	if err != nil {
		return nil, err
	}
	return &AuthRepo{pool: pool, queries: db.New(pool), attempts: ratelimit.New(5, time.Minute)}, nil
}

func sessionID(id uuid.UUID) pgtype.UUID {
	return pgtype.UUID{Bytes: id, Valid: true}
}

func session(row db.Session) model.Session {
	return model.Session{ID: row.SessionID.Bytes, UserID: int(row.UserID), ExpiresAt: row.ExpiresAt.Time, RememberMe: row.RememberMe}
}

func unauthorized() error {
	return apperror.NewAuthenticationError("auth", nil, "invalid credentials or session")
}

func (r *AuthRepo) Login(ctx context.Context, login, secret string, remember bool) (model.Session, error) {
	row, err := r.queries.AuthGetUserAndPasswordHash(ctx, login)
	if errors.Is(err, pgx.ErrNoRows) {
		// Keep unknown logins bounded and perform the same expensive work.
		digest := sha256.Sum256([]byte(strings.ToLower(strings.TrimSpace(login))))
		if err := r.attempts.Take("unknown:" + string(digest[:])); err != nil {
			return model.Session{}, err
		}
		if _, err := password.Hash(ctx, secret); err != nil {
			return model.Session{}, err
		}
		r.Attempt(ctx, 0, "failed")
		return model.Session{}, unauthorized()
	}
	if err != nil {
		return model.Session{}, err
	}

	// Username and email share a single attempt budget across client IPs.
	key := strconv.Itoa(int(row.UserID))
	if err := r.attempts.Take(key); err != nil {
		return model.Session{}, err
	}
	ok, err := password.Verify(ctx, row.PasswordHash, secret)
	if err != nil {
		return model.Session{}, err
	}
	if !ok {
		r.Attempt(ctx, int(row.UserID), "failed")
		return model.Session{}, unauthorized()
	}

	id, err := uuid.NewRandom()
	if err != nil {
		return model.Session{}, err
	}
	var created db.Session
	err = pgx.BeginFunc(ctx, r.pool, func(tx pgx.Tx) error {
		q := r.queries.WithTx(tx)
		// Serialize issuance with credential updates and logout-all. Never
		// issue a session based on a password that changed during Argon2.
		current, err := q.AuthLockCredentials(ctx, row.UserID)
		if err != nil {
			return err
		}
		if current.PasswordHash != row.PasswordHash ||
			(current.Login != login && (strings.Contains(login, "@") || current.Name != login)) {
			return unauthorized()
		}
		verified := false
		if c := CurrentClient(ctx); c != nil {
			seed, e := prove(ctx, tx, int(row.UserID), secret, c.Code)
			if e != nil {
				return e
			}
			verified = seed != ""
		}
		created, err = createSession(ctx, tx, q, row.UserID, id, remember, verified)
		return err
	})
	if err != nil {
		if errors.Is(err, ErrCode) {
			r.Attempt(ctx, int(row.UserID), "factor_failed")
		}
		return model.Session{}, err
	}
	r.attempts.Reset(key)
	return session(created), nil
}

// Both login methods hold AuthLockCredentials until the session commits.
func createSession(ctx context.Context, tx pgx.Tx, q *db.Queries, uid int32, id uuid.UUID, remember, verified bool) (db.Session, error) {
	// Revocation and bans use this same credential lock.
	if err := repository.CheckRestriction(ctx, q, uid, false); err != nil {
		return db.Session{}, err
	}
	created, err := q.AuthCreateSession(ctx, db.AuthCreateSessionParams{
		UserID: uid, SessionID: sessionID(id), RememberMe: remember,
		TtlSeconds: int32(model.SessionTTL(remember) / time.Second),
	})
	if err != nil {
		return db.Session{}, err
	}
	if err := recordLogin(ctx, tx, int(uid), id, verified); err != nil {
		return db.Session{}, err
	}
	if err := q.RecordLogin(ctx, uid); err != nil {
		return db.Session{}, err
	}
	_, err = q.AuthCleanupExpired(ctx)
	return created, err
}

func (r *AuthRepo) GetUserIDBySessionID(ctx context.Context, id uuid.UUID) (int, error) {
	if c := CurrentClient(ctx); c != nil {
		return r.securityOwner(ctx, id, c)
	}
	userID, err := r.queries.AuthGetUserIDBySessionID(ctx, sessionID(id))
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, unauthorized()
	}
	return int(userID), err
}

func (r *AuthRepo) Logout(ctx context.Context, id uuid.UUID) error {
	return r.queries.AuthDeleteSession(ctx, sessionID(id))
}

func (r *AuthRepo) LogoutAll(ctx context.Context, userID int, id uuid.UUID) error {
	return pgx.BeginFunc(ctx, r.pool, func(tx pgx.Tx) error {
		q := r.queries.WithTx(tx)
		if _, err := q.AuthLockCredentials(ctx, int32(userID)); err != nil {
			return err
		}
		if err := requireSession(ctx, q, userID, id); err != nil {
			return err
		}
		if err := audit(ctx, tx, userID, "logout_all"); err != nil {
			return err
		}
		return q.AuthDeleteAllUserSessions(ctx, int32(userID))
	})
}

func requireSession(ctx context.Context, q *db.Queries, userID int, id uuid.UUID) error {
	owner, err := q.AuthGetUserIDBySessionID(ctx, sessionID(id))
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && int(owner) != userID) {
		return unauthorized()
	}
	return err
}

// VerifyCurrent returns a snapshot for LockVerifiedSession. Password work
// happens before opening a transaction or acquiring a database row lock.
func VerifyCurrent(ctx context.Context, q *db.Queries, userID int, current string) (string, error) {
	hash, err := q.AuthPassword(ctx, int32(userID))
	if err != nil {
		return "", err
	}
	ok, err := password.Verify(ctx, hash, current)
	if err != nil {
		return "", err
	}
	if !ok {
		return "", apperror.IncorrectPasswordError
	}
	return hash, nil
}

func LockVerifiedSession(ctx context.Context, q *db.Queries, userID int, id uuid.UUID, verifiedHash string) error {
	current, err := q.AuthLockCredentials(ctx, int32(userID))
	if err != nil {
		return err
	}
	if current.PasswordHash != verifiedHash {
		return unauthorized()
	}
	return requireSession(ctx, q, userID, id)
}

func (r *AuthRepo) ChangePassword(ctx context.Context, userID int, id uuid.UUID, current, next string) (model.Session, error) {
	verified, err := VerifyCurrent(ctx, r.queries, userID, current)
	if err != nil {
		return model.Session{}, err
	}
	hash, err := password.Hash(ctx, next)
	if err != nil {
		return model.Session{}, err
	}
	newID, err := uuid.NewRandom()
	if err != nil {
		return model.Session{}, err
	}

	var rotated db.Session
	err = pgx.BeginFunc(ctx, r.pool, func(tx pgx.Tx) error {
		q := r.queries.WithTx(tx)
		if err := LockVerifiedSession(ctx, q, userID, id, verified); err != nil {
			return err
		}
		if err := changeFactorPassword(ctx, tx, userID, current, next); err != nil {
			return err
		}
		rotated, err = q.AuthRotateSession(ctx, db.AuthRotateSessionParams{
			OldID: sessionID(id), NewID: sessionID(newID), UserID: int32(userID),
		})
		if errors.Is(err, pgx.ErrNoRows) {
			return unauthorized()
		}
		if err != nil {
			return err
		}
		if err := q.AuthUpdatePassword(ctx, db.AuthUpdatePasswordParams{UserID: int32(userID), PasswordHash: hash}); err != nil {
			return err
		}
		return q.AuthDeleteOtherSessions(ctx, db.AuthDeleteOtherSessionsParams{UserID: int32(userID), SessionID: rotated.SessionID})
	})
	if err != nil {
		return model.Session{}, err
	}
	r.attempts.Reset(strconv.Itoa(userID))
	return session(rotated), nil
}
