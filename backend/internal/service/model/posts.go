// SPDX-License-Identifier: MIT
// Copyright 2026 Alex Syrnikov <alex19srv@gmail.com>

package model

import (
	"net/url"
	"time"
	"uuid"

	"github.com/samber/mo"
)

type PostWithComments struct {
	Pinned, Locked bool
	ID             int
	UUID           uuid.UUID
	Category       string
	Type           string
	Author         MessageAuthor
	Title          string
	Content        string
	Files          mo.Option[[]url.URL]
	Tags           []string
	PostStats      PostStats
	SeoMeta        SeoMeta
	CreatedAt      time.Time
	UpdatedAt      time.Time
	Comments       []CommentListItem
}
type PostCreateService struct {
	CategoryID mo.Option[int]
	Category   string
	Type       string
	Title      string
	Content    string
	Files      mo.Option[[]url.URL]
	UserID     int
	Tags       []string
}
type PostCreateRepo struct {
	CategoryID mo.Option[int]
	UUID       uuid.UUID
	Category   string
	Type       string
	Title      string
	Content    string
	Files      mo.Option[[]url.URL]
	UserID     int
	Tags       []string
}
type PostRepoInfo struct {
	Pinned, Locked bool
	ID             int
	UUID           uuid.UUID
	Category       string
	Type           string
	Title          string
	Content        string
	Files          mo.Option[[]url.URL]
	UserID         int
	Tags           []string
	PostStats      PostStats
	SeoMeta        SeoMeta
	CreatedAt      time.Time
	UpdatedAt      time.Time
}
type PostListParams struct {
	AuthorID        int
	Search          string
	SortBy          string
	PeriodDays      int
	WithoutComments bool
	ViewerID        int
	Favorites       bool
	Tags            []string
	Category        string
	Type            string
	Page            int
	Limit           int
	Before          int
	After           int
}
type PostInfoResponse struct {
	Pinned, Locked bool
	ID             int
	UUID           uuid.UUID
	Category       string
	Type           string
	Title          string
	Files          mo.Option[[]url.URL]
	Author         MessageAuthor
	Tags           []string
	PostStats      PostStats
	SeoMeta        SeoMeta
	CreatedAt      time.Time
	UpdatedAt      time.Time
}

type PostListResponse struct {
	Posts []PostInfoResponse

	TotalCountEstimated int
	HavePrev            bool
	HaveNext            bool
}

type PostInfo struct {
	ID        int
	UUID      uuid.UUID
	Category  string
	Type      string
	Title     string
	Content   string
	Files     mo.Option[[]url.URL]
	Author    MessageAuthor
	Tags      []string
	PostStats PostStats
	SeoMeta   SeoMeta
	CreatedAt time.Time
	UpdatedAt time.Time
}

type PostStats struct {
	Liked         bool
	Favorited     bool
	CommentsCount int
	LikesCount    int
	ViewsCount    int
}

func (stats *PostStats) IsEmpty() bool {
	return !stats.Liked && !stats.Favorited && stats.CommentsCount == 0 && stats.LikesCount == 0 && stats.ViewsCount == 0
}

type PostReaction string

const (
	PostLike     PostReaction = "like"
	PostFavorite PostReaction = "favorite"
)

type PostTagCount struct {
	Name      string
	PostCount int
}

type MyPostStats struct {
	PostsCount     int
	LikesGiven     int
	LikesReceived  int
	FavoritesCount int
}

type SeoMeta struct {
	Description string
	OgImageUrl  *url.URL
	Keywords    []string
}

func (sm *SeoMeta) IsEmpty() bool {
	return len(sm.Description) == 0 && sm.OgImageUrl == nil && len(sm.Keywords) == 0
}
