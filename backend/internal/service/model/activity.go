// SPDX-License-Identifier: MIT

package model

import "time"

type Page[T any] struct {
	Items []T
	Total int
}

type ProfileFields struct {
	BirthDate       time.Time
	ChangeBirthDate bool
	DisplayName     string
	Description     string
	City            string
	Country         string
	Website         string
	AvatarURL       string
	BannerURL       string
}

type MemberProfile struct {
	Author        MessageAuthor
	Description   string
	City          string
	Country       string
	Website       string
	BannerURL     string
	CreatedAt     time.Time
	UpdatedAt     time.Time
	LastActivity  time.Time
	PostsCount    int
	CommentsCount int
	LikesReceived int
	Contributions int
}

type Achievement struct {
	ID          string
	Name        string
	Description string
	Earned      bool
}

// These badges reflect current, public activity only. No private bookmarks or visit history.
func (m MemberProfile) Achievements() []Achievement {
	return []Achievement{
		{"author", "Автор", "Опубликовать пост", m.PostsCount > 0},
		{"commenter", "Собеседник", "Оставить комментарий", m.CommentsCount > 0},
		{"liked", "Отклик", "Получить лайк за пост", m.LikesReceived > 0},
	}
}

type MyComment struct {
	ID            int
	PostID        int
	Title         string
	Category      string
	Content       string
	CreatedAt     time.Time
	ViewsCount    int
	CommentsCount int
}

type Notification struct {
	ExpiresAt time.Time
	ID        int
	Kind      string
	CreatedAt time.Time
	Read      bool
	Actor     MessageAuthor
	PostID    int
	Title     string
	CommentID int
	Excerpt   string
}

type NotificationPage struct {
	Page[Notification]
	Unread int
}
