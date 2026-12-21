// SPDX-License-Identifier: MIT
// Copyright 2026 Alex Syrnikov <alex19srv@gmail.com>

package auth

import (
	"context"

	"github.com/comuniway/comuniway/backend/internal/apperror"
	"github.com/comuniway/comuniway/backend/internal/lib/password"
	"github.com/comuniway/comuniway/backend/internal/service/model"
	"github.com/google/uuid"
)

type AuthRepo interface {
	Login(ctx context.Context, login, secret string, remember bool) (model.Session, error)
	Logout(ctx context.Context, id uuid.UUID) error
	LogoutAll(ctx context.Context, userID int, id uuid.UUID) error
	ChangePassword(ctx context.Context, userID int, id uuid.UUID, current, next string) (model.Session, error)
}
type UserRepo interface {
	Get(ctx context.Context, userId int) (model.UserRepo, error)
}

type AuthService struct {
	authRepo AuthRepo
	userRepo UserRepo
}

func NewAuthService(authRepo AuthRepo, userRepo UserRepo) *AuthService {
	return &AuthService{authRepo: authRepo, userRepo: userRepo}
}

func (s *AuthService) Login(ctx context.Context, login, secret string, remember bool) (model.UserRepo, model.Session, error) {
	session, err := s.authRepo.Login(ctx, login, secret, remember)
	if err != nil {
		return model.UserRepo{}, model.Session{}, err
	}
	user, err := s.userRepo.Get(ctx, session.UserID)
	if err != nil {
		_ = s.authRepo.Logout(ctx, session.ID)
		return model.UserRepo{}, model.Session{}, err
	}
	return user, session, nil
}

func (s *AuthService) Logout(ctx context.Context, id uuid.UUID) error {
	return s.authRepo.Logout(ctx, id)
}

func (s *AuthService) LogoutAll(ctx context.Context, userID int, id uuid.UUID) error {
	return s.authRepo.LogoutAll(ctx, userID, id)
}

func (s *AuthService) ChangePassword(ctx context.Context, userID int, id uuid.UUID, current, next string) (model.Session, error) {
	if !password.ValidNew(next) || current == next {
		return model.Session{}, apperror.IncorrectParametersError
	}
	return s.authRepo.ChangePassword(ctx, userID, id, current, next)
}
