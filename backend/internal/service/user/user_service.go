// SPDX-License-Identifier: MIT
// Copyright 2026 Alex Syrnikov <alex19srv@gmail.com>

package user

import (
	"context"
	"net/url"
	"strings"
	"time"
	"unicode"

	"github.com/comuniway/comuniway/backend/internal/apperror"
	"github.com/comuniway/comuniway/backend/internal/service/model"
)

type UserRepo interface {
	Draft(ctx context.Context, userID int) (int, []byte, error)
	SaveDraft(ctx context.Context, userID, revision int, draft []byte) (int, error)
	Member(ctx context.Context, userID int) (model.MemberProfile, error)
	Members(ctx context.Context, search string, active bool, offset, limit int) (model.Page[model.MemberProfile], error)
	UpdateProfile(ctx context.Context, userID int, fields model.ProfileFields) error
	MyComments(ctx context.Context, userID, offset, limit int) (model.Page[model.MyComment], error)
	Notifications(ctx context.Context, userID, offset, limit int) (model.NotificationPage, error)
	Unread(ctx context.Context, userID int) (int, error)
	ReadNotifications(ctx context.Context, userID, id int, through bool) error
	Get(ctx context.Context, userId int) (model.UserRepo, error)
	Create(ctx context.Context, name, email string, birthDate time.Time, policy bool) (model.UserRepo, error)
	Update(ctx context.Context, userId int, name, email string) (model.UserRepo, error)
}

type AuthRepo interface {
	AuthCreate(ctx context.Context, user_id int64, login, password string) error
	AuthUpdatePassword(ctx context.Context, user_id int64, password string) error
}

type ProfileMedia interface {
	IsProfileImage(raw string) bool
}

type UserService struct {
	media    ProfileMedia
	userRepo UserRepo
	authRepo AuthRepo
}

func NewUserService(userRepo UserRepo, authRepo AuthRepo, media ProfileMedia) *UserService {
	return &UserService{userRepo: userRepo, authRepo: authRepo, media: media}
}

func (r *UserService) Get(ctx context.Context, userId int) (model.UserRepo, error) {
	user, err := r.userRepo.Get(ctx, userId)
	if err != nil {
		return model.UserRepo{}, err
	}

	return user, nil
}
func (r *UserService) Create(ctx context.Context, name, email, password string, birthDate time.Time, policy bool) (model.UserRepo, error) {
	user, err := r.userRepo.Create(ctx, name, email, birthDate, policy)
	if err != nil {
		return model.UserRepo{}, err
	}
	err = r.authRepo.AuthCreate(ctx, int64(user.ID), email, password)
	if err != nil {
		return model.UserRepo{}, err
	}

	return user, nil
}
func (r *UserService) Update(ctx context.Context, userId int, name, email string) (model.UserRepo, error) {
	user, err := r.userRepo.Update(ctx, userId, name, email)
	if err != nil {
		return model.UserRepo{}, err
	}

	return user, nil
}

func (s *UserService) Member(ctx context.Context, userID int) (model.MemberProfile, error) {
	return s.userRepo.Member(ctx, userID)
}

func (s *UserService) Members(ctx context.Context, search string, active bool, page, limit int) (model.Page[model.MemberProfile], error) {
	return s.userRepo.Members(ctx, strings.TrimSpace(search), active, (page-1)*limit, limit)
}

func validWebsite(raw string) bool {
	if raw == "" {
		return true
	}
	u, err := url.Parse(raw)
	return err == nil && (u.Scheme == "http" || u.Scheme == "https") && u.Hostname() != "" && u.User == nil && !strings.ContainsAny(raw, "\\ \t\r\n")
}

func (s *UserService) UpdateProfile(ctx context.Context, userID int, f model.ProfileFields) (model.MemberProfile, error) {
	f.DisplayName = strings.TrimSpace(f.DisplayName)
	f.Description = strings.TrimSpace(f.Description)
	f.City = strings.TrimSpace(f.City)
	f.Country = strings.TrimSpace(f.Country)
	f.Website = strings.TrimSpace(f.Website)
	for _, field := range []string{f.DisplayName, f.City, f.Country, f.Website} {
		if strings.IndexFunc(field, unicode.IsControl) >= 0 {
			return model.MemberProfile{}, apperror.IncorrectParametersError
		}
	}
	if f.DisplayName == "" || strings.ContainsRune(f.Description, 0) || !validWebsite(f.Website) ||
		!s.media.IsProfileImage(f.AvatarURL) || !s.media.IsProfileImage(f.BannerURL) {
		return model.MemberProfile{}, apperror.IncorrectParametersError
	}
	if err := s.userRepo.UpdateProfile(ctx, userID, f); err != nil {
		return model.MemberProfile{}, err
	}
	return s.Member(ctx, userID)
}

func (s *UserService) MyComments(ctx context.Context, userID, page, limit int) (model.Page[model.MyComment], error) {
	return s.userRepo.MyComments(ctx, userID, (page-1)*limit, limit)
}

func (s *UserService) Notifications(ctx context.Context, userID, page, limit int) (model.NotificationPage, error) {
	return s.userRepo.Notifications(ctx, userID, (page-1)*limit, limit)
}

func (s *UserService) Unread(ctx context.Context, userID int) (int, error) {
	return s.userRepo.Unread(ctx, userID)
}

func (s *UserService) ReadNotifications(ctx context.Context, userID, id int, through bool) error {
	return s.userRepo.ReadNotifications(ctx, userID, id, through)
}

func (s *UserService) Draft(ctx context.Context, userID int) (int, []byte, error) {
	return s.userRepo.Draft(ctx, userID)
}

func (s *UserService) SaveDraft(ctx context.Context, userID, revision int, draft []byte) (int, error) {
	return s.userRepo.SaveDraft(ctx, userID, revision, draft)
}
