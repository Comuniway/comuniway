// SPDX-License-Identifier: MIT
// Copyright 2026 Alex Syrnikov <alex19srv@gmail.com>

package handler

import (
	"context"
	"errors"
	"time"

	"github.com/comuniway/comuniway/backend/internal/apperror"
	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/service/model"
	userService "github.com/comuniway/comuniway/backend/internal/service/user"
)

type UserHandler struct {
	userService *userService.UserService
}

func NewUserHandler(userService *userService.UserService) *UserHandler {
	return &UserHandler{userService: userService}
}

func apiError(message string) *api.ErrorStringMessage {
	return &api.ErrorStringMessage{Code: api.ErrorStringMessageCodeErrorStringMessage, Message: message}
}

func account(user model.UserRepo) *api.UserCreateResponse {
	res := &api.UserCreateResponse{
		ID: user.ID, Name: user.Name, DisplayName: user.DisplayName, Email: user.Email,
		Rank: float64(user.Rank), Role: api.UserRole(user.Role),
	}
	if !user.BirthDate.IsZero() {
		res.BirthDate.SetTo(user.BirthDate.Format(time.DateOnly))
	}
	if !user.CreatedAt.IsZero() {
		res.CreatedAt.SetTo(user.CreatedAt)
	}
	if user.AvatarURL != nil {
		res.AvatarUrl.SetTo(*user.AvatarURL)
	}
	return res
}

func (u *UserHandler) UserGet(ctx context.Context, params api.UserGetParams) (api.UserGetRes, error) {
	userID, err := postViewer(ctx, true)
	if err != nil {
		return nil, err
	}
	if userID != params.UserId {
		return (*api.UserGetForbidden)(apiError("This account is private")), nil
	}
	return u.userGetById(ctx, userID)
}

func (u *UserHandler) userGetById(ctx context.Context, userID int) (*api.UserCreateResponse, error) {
	user, err := u.userService.Get(ctx, userID)
	if err != nil {
		return nil, err
	}
	return account(user), nil
}

func (u *UserHandler) UserMe(ctx context.Context) (api.UserMeRes, error) {
	userID, err := postViewer(ctx, true)
	if err != nil {
		return nil, err
	}
	return u.userGetById(ctx, userID)
}

func privateBirthDate(raw string) (time.Time, error) {
	if raw == "" {
		return time.Time{}, nil
	}
	date, err := time.Parse(time.DateOnly, raw)
	if err != nil || date.Year() < 1 || date.IsZero() || date.After(time.Now()) {
		return time.Time{}, apperror.IncorrectParametersError
	}
	return date, nil
}

func (u *UserHandler) UserCreate(ctx context.Context, req *api.UserCreateRequest) (api.UserCreateRes, error) {
	birthDate, err := privateBirthDate(req.BirthDate.Value)
	if err != nil {
		res := api.NewErrorStringMessageUserCreateBadRequest(*apiError("Invalid birth date"))
		return &res, nil
	}
	user, err := u.userService.Create(ctx, req.Name, req.Email, req.Password, birthDate, req.Policy.Value)
	if err == nil {
		return account(user), nil
	}
	var nonUniqueFields []string
	if _, ok := errors.AsType[*apperror.NameNotUniqueError](err); ok {
		nonUniqueFields = append(nonUniqueFields, "name")
	}
	if _, ok := errors.AsType[*apperror.EmailNotUniqueError](err); ok {
		nonUniqueFields = append(nonUniqueFields, "email")
	}
	if len(nonUniqueFields) > 0 {
		res := api.NewErrorNotUniqueUserCreateBadRequest(
			api.ErrorNotUnique{
				Code: api.ErrorNotUniqueCode(api.ErrorNotUniqueCodeErrorNotUnique),
				Data: nonUniqueFields,
			})
		return &res, nil
	}
	if errors.Is(err, apperror.IncorrectParametersError) {
		res := api.NewErrorStringMessageUserCreateBadRequest(*apiError("Invalid new password"))
		return &res, nil
	}
	return nil, err
}

func (u *UserHandler) UserUpdate(ctx context.Context, req *api.UserUpdateRequest, params api.UserUpdateParams) (api.UserUpdateRes, error) {
	userID, err := postViewer(ctx, true)
	if err != nil {
		return nil, err
	}
	if userID != params.UserId {
		return (*api.UserUpdateForbidden)(apiError("Can only update your own account")), nil
	}
	user, err := u.userService.Update(ctx, userID, GlobalContextFromContext(ctx).SessionID, req.Name, req.Email, req.Password)
	if errors.Is(err, apperror.IncorrectPasswordError) {
		return (*api.UserUpdateForbidden)(apiError("Incorrect current password")), nil
	}
	if errors.Is(err, apperror.NotUniqueError) {
		return (*api.UserUpdateBadRequest)(apiError("Name or email unavailable")), nil
	}
	if err != nil {
		return nil, err
	}
	return account(user), nil
}
