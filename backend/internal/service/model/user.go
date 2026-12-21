// SPDX-License-Identifier: MIT
// Copyright 2026 Alex Syrnikov <alex19srv@gmail.com>

package model

import (
	"net/url"
	"time"
)

type UserRepo struct {
	BirthDate   time.Time
	ID          int
	Name        string
	DisplayName string
	Email       string
	AvatarURL   *url.URL
	Rank        int
	Role        string
	CreatedAt   time.Time
}

type MessageAuthor struct {
	ID          int
	Username    string
	DisplayName string
	AvatarUrl   *url.URL
	Rank        int
	Role        string
}

func (u UserRepo) Author() MessageAuthor {
	return MessageAuthor{ID: u.ID, Username: u.Name, DisplayName: u.DisplayName, AvatarUrl: u.AvatarURL, Rank: u.Rank, Role: u.Role}
}
