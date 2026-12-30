// SPDX-License-Identifier: MIT
// Copyright 2026 Alex Syrnikov <alex19srv@gmail.com>

package posts_repo

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"uuid"

	"github.com/comuniway/comuniway/backend/internal/apperror"
	"github.com/comuniway/comuniway/backend/internal/repository"
	postdDb "github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
	"github.com/comuniway/comuniway/backend/internal/service/model"

	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/samber/mo"
)

type PostsRepo struct {
	dbpool  *pgxpool.Pool
	queries *postdDb.Queries
}

func NewPostsRepo(dsn string) (*PostsRepo, error) {
	pool, err := repository.PgPool(dsn)
	if err != nil {
		return nil, err
	}
	return &PostsRepo{dbpool: pool, queries: postdDb.New(pool)}, nil
}

func optionUrlsToJsonbArray(optUrls mo.Option[[]url.URL]) ([]byte, error) {
	if !optUrls.IsPresent() {
		return nil, nil
	}
	urls, _ := optUrls.Get()
	if len(urls) == 0 {
		return nil, nil
	}
	values := make([]string, len(urls))
	for i := range urls {
		values[i] = urls[i].String()
	}
	return json.Marshal(values)
}

// create post
func (r *PostsRepo) Create(ctx context.Context, post model.PostCreateRepo) (model.PostRepoInfo, error) {
	params := postdDb.PostCreateParams{
		Uuid:     pgtype.UUID{Bytes: [16]byte(post.UUID), Valid: true},
		Category: post.Category,
		Type:     post.Type,
		Title:    post.Title,
		Content:  post.Content,
		UserID:   int32(post.UserID),
	}
	if id, ok := post.CategoryID.Get(); ok {
		params.ExpectedCategoryID = pgtype.Int4{Int32: int32(id), Valid: true}
	}
	jsonArray, err := optionUrlsToJsonbArray(post.Files)
	if err != nil {
		return model.PostRepoInfo{}, err
	}
	params.Files = jsonArray
	row, err := repository.Publish(ctx, r.dbpool, params.UserID, func(q *postdDb.Queries) (postdDb.PostCreateRow, error) {
		return q.PostCreate(ctx, params)
	})
	if err != nil {
		return model.PostRepoInfo{}, err
	}
	postRepo := model.PostRepoInfo{
		ID:        int(row.ID),
		UUID:      uuid.UUID(row.Uuid.Bytes),
		Category:  post.Category,
		Type:      row.Type,
		UserID:    int(row.UserID),
		Title:     row.Title,
		Content:   row.Content,
		SeoMeta:   extractSeoMeta(row.SeoMeta),
		CreatedAt: row.CreatedAt.Time,
	}
	postRepo.Files = post.Files
	if row.UpdatedAt.Valid {
		postRepo.UpdatedAt = row.UpdatedAt.Time
	}
	// post stats is empty - post just creted, so all values are zero (by default)
	return postRepo, err
}
func (r *PostsRepo) Delete(ctx context.Context, postId int) error {
	err := r.queries.PostDeleteById(ctx, int32(postId))
	if err != nil {
		return apperror.PgErrorToAppError(err)
	}
	return nil
}

func normalizeTags(tags []string) []string {
	seen := make(map[string]bool, len(tags))
	var result []string
	for _, raw := range tags {
		for _, part := range strings.Split(raw, ",") {
			tag := strings.ToLower(strings.TrimSpace(part))
			if tag != "" && !seen[tag] {
				seen[tag] = true
				result = append(result, tag)
			}
		}
	}
	return result
}

func (r *PostsRepo) InsertPostTags(ctx context.Context, postID int, tags []string) ([]string, error) {
	saved := normalizeTags(tags)
	for _, tag := range saved {
		if err := r.queries.PostTagInsert(ctx, postdDb.PostTagInsertParams{
			PostID: int32(postID), Tag: tag,
		}); err != nil {
			return nil, err
		}
	}
	return saved, nil
}

// Both the numbered feed and cursor requests apply filters before pagination.
// Fetch authors, counters and tags with the page instead of querying per card.
func (r *PostsRepo) List(ctx context.Context, params model.PostListParams) (model.PostListResponse, error) {
	var result model.PostListResponse
	if params.Page < 1 || params.Limit < 1 {
		return result, apperror.IncorrectParametersError
	}
	tags := normalizeTags(params.Tags)
	pins := !params.Favorites && params.AuthorID == 0 && (params.SortBy == "" || params.SortBy == "newest")
	totals, err := r.queries.PostPageTotals(ctx, postdDb.PostPageTotalsParams{
		Pins:       pins,
		PeriodDays: int32(params.PeriodDays), WithoutComments: params.WithoutComments,
		Category: params.Category, PostType: params.Type, Tags: tags,
		AuthorID: int32(params.AuthorID), Search: strings.TrimSpace(params.Search),
		ViewerID: int32(params.ViewerID), Favorites: params.Favorites,
	})
	if err != nil {
		return result, err
	}
	result.TotalCountEstimated = int(totals.Total)
	if totals.Total == 0 {
		return result, nil
	}
	var offset int32
	if params.Before == 0 && params.After == 0 {
		if params.Page-1 > (result.TotalCountEstimated-1)/params.Limit {
			result.HavePrev = true
			return result, nil
		}
		offset = int32((params.Page - 1) * params.Limit)
	}
	rows, err := r.queries.PostPage(ctx, postdDb.PostPageParams{
		Pins:       pins,
		PeriodDays: int32(params.PeriodDays), WithoutComments: params.WithoutComments, SortBy: params.SortBy,
		Category: params.Category, PostType: params.Type, Tags: tags,
		AuthorID: int32(params.AuthorID), Search: strings.TrimSpace(params.Search),
		ViewerID: int32(params.ViewerID), Favorites: params.Favorites,
		PageSize: int32(params.Limit), PageOffset: offset,
		BeforeID: int32(params.Before), AfterID: int32(params.After),
	})
	if err != nil {
		return result, err
	}
	if params.After > 0 {
		slices.Reverse(rows)
	}
	for _, row := range rows {
		post := model.PostInfoResponse{
			Pinned: row.Pinned, Locked: row.Locked,
			ID: int(row.ID), UUID: uuid.UUID(row.Uuid.Bytes),
			Category: row.Category, Type: row.Type, Title: row.Title,
			SeoMeta: extractSeoMeta(row.SeoMeta), Tags: row.Tags,
			CreatedAt: row.CreatedAt.Time, UpdatedAt: row.UpdatedAt.Time,
			Author: repository.Author(row.UserID, row.Username, row.DisplayName, row.AvatarUrl.String, row.Role, row.Rank),
			PostStats: model.PostStats{
				Liked: row.Liked, Favorited: row.Favorited,
				CommentsCount: int(row.CommentsCount), LikesCount: int(row.LikesCount), ViewsCount: int(row.ViewsCount),
			},
		}
		if files, err := jsonbToUrls(row.Files); err == nil && len(files) > 0 {
			post.Files = mo.Some(files)
		}
		result.Posts = append(result.Posts, post)
	}
	if params.Before == 0 && params.After == 0 {
		// Numbered feeds may be ordered by a metric other than the post ID.
		result.HavePrev = offset > 0
		result.HaveNext = int(offset)+len(rows) < result.TotalCountEstimated
	} else if len(rows) > 0 {
		result.HaveNext = rows[len(rows)-1].ID != totals.Oldest
		result.HavePrev = rows[0].ID != totals.Newest
	} else {
		result.HavePrev = params.Before > 0
		result.HaveNext = params.After > 0
	}
	return result, nil
}

type SeoMeta struct {
	Description string   `json:"description"`
	OgImageUrl  string   `json:"ogImageUrl"`
	Keywords    []string `json:"keywords"`
}

func (r *PostsRepo) Get(ctx context.Context, postId, viewerID int) (model.PostRepoInfo, error) {
	op := "PostRepo.Get(), postId " + strconv.Itoa(postId)
	postRow, err := r.queries.PostGetById(ctx, int32(postId))
	if err != nil {
		return model.PostRepoInfo{},
			fmt.Errorf("error in %s, query PostGetById returned %w", op, apperror.AppErrorFromPgError(err))
	}

	post := model.PostRepoInfo{
		Pinned: postRow.Pinned, Locked: postRow.Locked,
		ID:        int(postRow.ID),
		UUID:      uuid.UUID(postRow.Uuid.Bytes),
		UserID:    int(postRow.UserID),
		Category:  postRow.Category,
		Type:      postRow.Type,
		Title:     postRow.Title,
		Content:   postRow.Content,
		SeoMeta:   extractSeoMeta(postRow.SeoMeta),
		CreatedAt: postRow.CreatedAt.Time,
	}
	if filesUrls, err := jsonbToUrls(postRow.Files); err == nil {
		post.Files = mo.Some(filesUrls)
	}
	if postRow.UpdatedAt.Valid {
		post.UpdatedAt = postRow.UpdatedAt.Time
	}
	post.PostStats, err = readPostStats(ctx, r.queries, post.ID, viewerID)
	if err != nil {
		return model.PostRepoInfo{}, err
	}
	post.Tags, err = r.queries.PostTags(ctx, postRow.ID)
	return post, err
}

func jsonbToUrls(jsonb []byte) ([]url.URL, error) {
	if jsonb == nil {
		return nil, nil
	}
	urlStrings := make([]string, 0)
	if err := json.Unmarshal(jsonb, &urlStrings); err != nil {
		// Older releases stored the fields of url.URL rather than URL strings.
		var legacy []url.URL
		if legacyErr := json.Unmarshal(jsonb, &legacy); legacyErr != nil {
			return nil, err
		}
		return legacy, nil
	}
	urls := make([]url.URL, 0, len(urlStrings))
	for _, s := range urlStrings {
		parsedUrl, err := url.Parse(s)
		if err == nil {
			urls = append(urls, *parsedUrl)
		}
	}
	return urls, nil
}

func extractSeoMeta(seoJsonb []byte) model.SeoMeta {
	if len(seoJsonb) == 0 {
		return model.SeoMeta{}
	}
	var seoMeta SeoMeta
	if err := json.Unmarshal(seoJsonb, &seoMeta); err == nil {
		res := model.SeoMeta{
			Description: seoMeta.Description,
			Keywords:    seoMeta.Keywords,
		}
		ogImageUrl, err := url.Parse(seoMeta.OgImageUrl)
		if err == nil {
			res.OgImageUrl = ogImageUrl
		}
		return res
	}
	return model.SeoMeta{}
}

func readPostStats(ctx context.Context, q *postdDb.Queries, postID, viewerID int) (model.PostStats, error) {
	row, err := q.PostStats(ctx, postdDb.PostStatsParams{PostID: int32(postID), ViewerID: int32(viewerID)})
	if err != nil {
		return model.PostStats{}, apperror.AppErrorFromPgError(err)
	}
	return model.PostStats{
		CommentsCount: int(row.CommentsCount), LikesCount: int(row.LikesCount), ViewsCount: int(row.ViewsCount),
		Liked: row.Liked, Favorited: row.Favorited,
	}, nil
}
