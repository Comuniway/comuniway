// SPDX-License-Identifier: MIT
// Copyright 2026 Alex Syrnikov <alex19srv@gmail.com>

package user

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/comuniway/comuniway/backend/internal/apperror"
	"github.com/comuniway/comuniway/backend/internal/repository"
	userDb "github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
	"github.com/comuniway/comuniway/backend/internal/service/model"
)

type UserRepo struct {
	queries *userDb.Queries
}

func NewUserRepo(dsn string) (*UserRepo, error) {
	pool, err := repository.PgPool(dsn)
	if err != nil {
		return nil, err
	}
	return &UserRepo{queries: userDb.New(pool)}, nil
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

func (r *UserRepo) Create(ctx context.Context, name, email string, birthDate time.Time, policy bool) (model.UserRepo, error) {
	row, err := r.queries.UserCreate(ctx, userDb.UserCreateParams{Name: name, Email: email, Policy: policy, BirthDate: pgtype.Date{Time: birthDate, Valid: !birthDate.IsZero()}})
	if err == nil {
		return userFromRow(row), nil
	}
	// some db error, probubly unique constraint violation on name or email,
	// will check what exactly not unique
	userCreateError := apperror.PgErrorToAppError(err)
	if !errors.Is(userCreateError, apperror.NotUniqueError) {
		return model.UserRepo{}, fmt.Errorf("UserRepo error creating user: %w", userCreateError)
	}
	// figure out what exactly not unique
	var nameNotUniqueError error
	var emailNotUniqueError error

	rows, err := r.queries.UserGetByNameOrEmail(ctx, userDb.UserGetByNameOrEmailParams{Name: name, Email: email})
	if err == nil {
		if len(rows) == 0 {
			// this should not happen, because we got unique constraint violation, but just in case
			return model.UserRepo{},
				fmt.Errorf("UserRepo error: unique constraint violation but no user found with given name %s or email %s",
					name, email)
		}
		for _, row := range rows {
			if row.Name == name {
				nameNotUniqueError = apperror.NewLoginNotUniqueError(name)
			}
			if row.Email == email {
				emailNotUniqueError = apperror.NewEmailNotUniqueError(email)
			}
		}
		if nameNotUniqueError != nil && emailNotUniqueError != nil {
			return model.UserRepo{}, fmt.Errorf("UserRepo error: %w %w %w",
				nameNotUniqueError, emailNotUniqueError, userCreateError)
		} else if nameNotUniqueError != nil {
			return model.UserRepo{}, fmt.Errorf("UserRepo error: %w %w", nameNotUniqueError, userCreateError)
		} else if emailNotUniqueError != nil {
			return model.UserRepo{}, fmt.Errorf("UserRepo error: %w %w", emailNotUniqueError, userCreateError)
		}
	} else {
		return model.UserRepo{},
			fmt.Errorf("UserRepo error: error checking unique constraints: %w %w", err, userCreateError)
	}

	return model.UserRepo{},
		fmt.Errorf("UserRepo error: unique constraint violation but failed to check what exactly not unique: %w",
			userCreateError)
}

func (r *UserRepo) Update(ctx context.Context, userId int, name, email string) (model.UserRepo, error) {
	row, err := r.queries.UserUpdate(ctx, userDb.UserUpdateParams{ID: int32(userId), Name: name, Email: email})
	if err != nil {
		return model.UserRepo{}, apperror.AppErrorFromPgError(err)
	}
	return userFromRow(row), nil
}
