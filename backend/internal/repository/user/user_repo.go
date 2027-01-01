// SPDX-License-Identifier: MIT
// Copyright 2026 Alex Syrnikov <alex19srv@gmail.com>

package user

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/comuniway/comuniway/backend/internal/apperror"
	"github.com/comuniway/comuniway/backend/internal/repository"
	"github.com/comuniway/comuniway/backend/internal/repository/auth"
	userDb "github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
	"github.com/comuniway/comuniway/backend/internal/service/model"
)

type UserRepo struct {
	pool    *pgxpool.Pool
	queries *userDb.Queries
}

func NewUserRepo(dsn string) (*UserRepo, error) {
	pool, err := repository.PgPool(dsn)
	if err != nil {
		return nil, err
	}
	return &UserRepo{pool: pool, queries: userDb.New(pool)}, nil
}

func userFromRow(row userDb.User) model.UserRepo {
	author := repository.Author(row.ID, row.Name, row.DisplayName, row.AvatarUrl.String, row.Role, row.Rank)
	return model.UserRepo{
		ID: author.ID, Name: author.Username, DisplayName: author.DisplayName, Email: row.Email,
		AvatarURL: author.AvatarUrl, Rank: author.Rank, Role: author.Role, CreatedAt: row.CreatedAt.Time, BirthDate: row.BirthDate.Time,
	}
}

func (r *UserRepo) Get(ctx context.Context, userId int) (model.UserRepo, error) {
	row, err := r.queries.UserGet(ctx, int32(userId))
	if err != nil {
		return model.UserRepo{}, fmt.Errorf("get user %d: %w", userId, apperror.AppErrorFromPgError(err))
	}
	return userFromRow(row), nil
}

func (r *UserRepo) Create(ctx context.Context, name, email, passwordHash string, birthDate time.Time, policy bool) (model.UserRepo, error) {
	var row userDb.User
	err := pgx.BeginFunc(ctx, r.pool, func(tx pgx.Tx) error {
		q := r.queries.WithTx(tx)
		var err error
		row, err = q.UserCreate(ctx, userDb.UserCreateParams{
			Name: name, Email: email, Policy: policy,
			BirthDate: pgtype.Date{Time: birthDate, Valid: !birthDate.IsZero()},
		})
		if err != nil {
			return err
		}
		return q.AuthCreate(ctx, userDb.AuthCreateParams{UserID: row.ID, Login: email, PasswordHash: passwordHash})
	})
	if err == nil {
		return userFromRow(row), nil
	}

	// Only check conflicts after rollback. The failed transaction is unusable.
	pgErr, ok := errors.AsType[*pgconn.PgError](err)
	if !ok || pgErr.Code != "23505" {
		return model.UserRepo{}, fmt.Errorf("create account: %w", err)
	}
	if pgErr.ConstraintName == "auth_passwords_login_key" {
		return model.UserRepo{}, apperror.NewEmailNotUniqueError(email)
	}
	rows, err := r.queries.UserGetByNameOrEmail(ctx, userDb.UserGetByNameOrEmailParams{Name: name, Email: email})
	if err != nil {
		return model.UserRepo{}, err
	}
	conflicts := []error{apperror.NotUniqueError}
	for _, existing := range rows {
		if existing.Name == name {
			conflicts = append(conflicts, apperror.NewLoginNotUniqueError(name))
		}
		if existing.Email == email {
			conflicts = append(conflicts, apperror.NewEmailNotUniqueError(email))
		}
	}
	return model.UserRepo{}, errors.Join(conflicts...)
}

func (r *UserRepo) Update(ctx context.Context, userID int, sessionID uuid.UUID, name, email, current string) (model.UserRepo, error) {
	verified, err := auth.VerifyCurrent(ctx, r.queries, userID, current)
	if err != nil {
		return model.UserRepo{}, err
	}

	var row userDb.User
	err = pgx.BeginFunc(ctx, r.pool, func(tx pgx.Tx) error {
		q := r.queries.WithTx(tx)
		if err := auth.LockVerifiedSession(ctx, q, userID, sessionID, verified); err != nil {
			return err
		}
		var err error
		if err := auth.ConfirmEmail(ctx, tx, userID, current, email); err != nil {
			return err
		}
		row, err = q.UserUpdate(ctx, userDb.UserUpdateParams{ID: int32(userID), Name: name, Email: email})
		if err != nil {
			return err
		}
		return q.AuthUpdateLogin(ctx, userDb.AuthUpdateLoginParams{UserID: int32(userID), Login: email})
	})
	if err != nil {
		if pgErr, ok := errors.AsType[*pgconn.PgError](err); ok && pgErr.Code == "23505" {
			return model.UserRepo{}, apperror.NotUniqueError
		}
		return model.UserRepo{}, err
	}
	return userFromRow(row), nil
}
