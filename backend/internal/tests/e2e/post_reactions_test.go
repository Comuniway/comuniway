// SPDX-License-Identifier: MIT

package e2e

import (
	"net/http"
	"testing"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/repository"
	"github.com/gavv/httpexpect/v2"
	"github.com/stretchr/testify/require"
)

const reactionPath = "/api/posts/{id}/reactions/{kind}"

func forumMember(t *testing.T) *httpexpect.Expect {
	t.Helper()
	cookie := testAuthLoginOk(t, globalConfig.URL, testUserCreateOk(t, globalConfig.URL))
	return forumSession(t, cookie)
}

func forumSession(t *testing.T, cookie *http.Cookie) *httpexpect.Expect {
	t.Helper()
	return expectCreate(t, globalConfig.URL).Builder(func(r *httpexpect.Request) {
		r.WithCookie(cookie.Name, cookie.Value)
	})
}

func taggedPost(author *httpexpect.Expect, category string, tags ...string) int {
	result := author.POST(postCreatePath).WithJSON(map[string]any{
		"category": category, "title": "Подборка материалов", "type": "Обсуждение",
		"contentMd": "Ссылки на материалы", "tags": tags,
	}).Expect().Status(http.StatusCreated).JSON().Object()
	return int(result.Value("id").Number().Raw())
}

func setReaction(member *httpexpect.Expect, id int, kind string, active bool) api.PostStats {
	var stats api.PostStats
	member.PUT(reactionPath, id, kind).WithJSON(map[string]bool{"active": active}).
		Expect().Status(http.StatusOK).JSON().Object().Decode(&stats)
	return stats
}

func TestPostReactions(t *testing.T) {
	guest := expectCreate(t, globalConfig.URL)
	author, reader := forumMember(t), forumMember(t)
	id := taggedPost(author, "default", "private-saved")
	detail := func(client *httpexpect.Expect) api.PostStats {
		var stats api.PostStats
		res := client.GET("/api/posts/{id}", id).Expect().Status(http.StatusOK)
		res.Header("Cache-Control").Contains("no-store")
		res.JSON().Object().Value("postStats").Object().Decode(&stats)
		return stats
	}
	totals := func(client *httpexpect.Expect) api.MyPostStatsResponse {
		var stats api.MyPostStatsResponse
		client.GET("/api/user/me/post-stats").Expect().Status(http.StatusOK).JSON().Object().Decode(&stats)
		return stats
	}
	for _, kind := range []string{"like", "favorite"} {
		guest.PUT(reactionPath, id, kind).WithJSON(map[string]bool{"active": true}).Expect().Status(http.StatusUnauthorized)
		reader.PUT(reactionPath, 2147483647, kind).WithJSON(map[string]bool{"active": true}).Expect().Status(http.StatusNotFound)
	}
	for _, path := range []string{postCreatePath, "/api/tags"} {
		guest.GET(path).WithQuery("favorites", true).Expect().Status(http.StatusUnauthorized)
	}
	guest.GET("/api/user/me/post-stats").Expect().Status(http.StatusUnauthorized)
	reader.PUT(reactionPath, id, "like").WithJSON(map[string]any{}).Expect().Status(http.StatusBadRequest)
	reader.PUT(reactionPath, id, "like").WithJSON(map[string]any{"active": "false"}).Expect().Status(http.StatusBadRequest)
	require.Equal(t, api.PostStats{}, detail(guest))

	reader.POST(postCommentsPath, id).WithJSON(map[string]string{"contentMd": "Ответ читателя"}).
		Expect().Status(http.StatusCreated)
	for range 2 {
		stats := setReaction(reader, id, "like", true)
		require.Equal(t, 1, stats.LikesCount)
		require.True(t, stats.Liked)
		require.Equal(t, 1, stats.CommentsCount)
	}
	for range 2 {
		stats := setReaction(reader, id, "favorite", true)
		require.True(t, stats.Liked && stats.Favorited)
		require.Equal(t, 1, stats.LikesCount)
	}
	require.Equal(t, api.PostStats{LikesCount: 1, CommentsCount: 1, Liked: true, Favorited: true}, detail(reader))
	require.Equal(t, api.PostStats{LikesCount: 1, CommentsCount: 1}, detail(guest))
	require.Equal(t, detail(guest), detail(author))
	require.Equal(t, api.MyPostStatsResponse{LikesGiven: 1, FavoritesCount: 1}, totals(reader))
	require.Equal(t, api.MyPostStatsResponse{PostsCount: 1, LikesReceived: 1}, totals(author))
	author.GET(postCreatePath).WithQuery("favorites", true).Expect().Status(http.StatusOK).
		JSON().Object().Value("posts").Array().IsEmpty()
	author.GET("/api/tags").WithQuery("favorites", true).Expect().Status(http.StatusOK).JSON().Array().IsEmpty()
	reader.GET("/api/tags").WithQuery("favorites", true).Expect().Status(http.StatusOK).
		JSON().Array().ContainsOnly(map[string]any{"name": "private-saved", "postCount": 1})
	require.Equal(t, 2, setReaction(author, id, "like", true).LikesCount)
	for range 2 {
		stats := setReaction(reader, id, "like", false)
		require.Equal(t, api.PostStats{LikesCount: 1, CommentsCount: 1, Favorited: true}, stats)
	}
	for range 2 {
		require.False(t, setReaction(reader, id, "favorite", false).Favorited)
	}
	require.Equal(t, api.MyPostStatsResponse{}, totals(reader))
	require.True(t, detail(author).Liked)
	require.Equal(t, 0, setReaction(author, id, "like", false).LikesCount)
}

func TestConcurrentPostReactions(t *testing.T) {
	id := taggedPost(forumMember(t), "default", "concurrent-reactions")
	readers := make([]*http.Cookie, 3)
	for i := range readers {
		readers[i] = testAuthLoginOk(t, globalConfig.URL, testUserCreateOk(t, globalConfig.URL))
	}

	// Each batch finishes all concurrent retries before we check the stored state.
	runBatch := func(name string, active bool, wantLikes int) {
		t.Run(name, func(t *testing.T) {
			for _, cookie := range readers {
				for range 3 {
					for _, kind := range []string{"like", "favorite"} {
						t.Run(kind, func(t *testing.T) {
							t.Parallel()
							stats := setReaction(forumSession(t, cookie), id, kind, active)
							if kind == "like" {
								require.Equal(t, active, stats.Liked)
							} else {
								require.Equal(t, active, stats.Favorited)
							}
						})
					}
				}
			}
		})
		for _, cookie := range readers {
			var stats api.PostStats
			forumSession(t, cookie).GET("/api/posts/{id}", id).Expect().Status(http.StatusOK).
				JSON().Object().Value("postStats").Object().Decode(&stats)
			require.Equal(t, api.PostStats{LikesCount: wantLikes, Liked: active, Favorited: active}, stats)
		}
	}
	runBatch("add", true, len(readers))
	runBatch("remove", false, 0)
}

func TestPostTagFiltersAndFavorites(t *testing.T) {
	author, reader := forumMember(t), forumMember(t)
	older := taggedPost(author, "default", "Фильтр-Тест", "C++", "C#", "c++")
	newer := taggedPost(author, "default", "фильтр-тест", "c++")
	other := taggedPost(reader, "Программирование", "фильтр-тест", "c++")
	taggedPost(reader, "default", "фильтр-тест", "c#")

	page := func(req *httpexpect.Request) api.PostListResponse {
		var data api.PostListResponse
		req.Expect().Status(http.StatusOK).JSON().Object().Decode(&data)
		return data
	}
	filtered := func() *httpexpect.Request {
		return reader.GET(postCreatePath).WithQuery("category", "default").WithQuery("type", "Обсуждение").
			WithQuery("tags", "  ФИЛЬТР-тест ").WithQuery("tags", "c++").WithQuery("tags", "C++").WithQuery("limit", 1)
	}
	first := page(filtered())
	require.Equal(t, 2, first.TotalCountEstimated)
	require.Len(t, first.Posts, 1)
	require.Equal(t, newer, first.Posts[0].ID)
	require.True(t, first.HaveNext && !first.HavePrev)
	for _, result := range []api.PostListResponse{page(filtered().WithQuery("page", 2)), page(filtered().WithQuery("before", newer))} {
		require.Equal(t, 2, result.TotalCountEstimated)
		require.Len(t, result.Posts, 1)
		require.Equal(t, older, result.Posts[0].ID)
		require.True(t, !result.HaveNext && result.HavePrev)
	}
	require.Equal(t, first, page(filtered().WithQuery("after", older)))
	require.Equal(t, 1, page(filtered().WithQuery("tags", "c#")).TotalCountEstimated)
	require.Empty(t, page(filtered().WithQuery("tags", "missing-tag")).Posts)
	reader.GET("/api/tags").WithQuery("category", "default").Expect().Status(http.StatusOK).JSON().Array().
		Contains(map[string]any{"name": "фильтр-тест", "postCount": 3})

	// Reverse publication order. A duplicate save must not move the bookmark.
	for _, id := range []int{other, newer, older, other} {
		setReaction(reader, id, "favorite", true)
	}
	fav := func() *httpexpect.Request {
		return reader.GET(postCreatePath).WithQuery("favorites", true)
	}
	result := page(fav().WithQuery("limit", 1))
	require.Equal(t, 3, result.TotalCountEstimated)
	require.Len(t, result.Posts, 1)
	require.Equal(t, older, result.Posts[0].ID)
	require.True(t, result.Posts[0].PostStats.Favorited)
	require.True(t, result.HaveNext && !result.HavePrev)
	last := page(fav().WithQuery("page", 3).WithQuery("limit", 1))
	require.Len(t, last.Posts, 1)
	require.Equal(t, other, last.Posts[0].ID)
	require.True(t, last.HavePrev && !last.HaveNext)
	require.Equal(t, 2, page(filtered().WithQuery("favorites", true)).TotalCountEstimated)
	fav().WithQuery("before", other).Expect().Status(http.StatusBadRequest)
	setReaction(reader, older, "favorite", false)
	require.Empty(t, page(fav().WithQuery("tags", "c#")).Posts)
}

func TestRankedTaggedPosts(t *testing.T) {
	author, reader := forumMember(t), forumMember(t)
	const tag = "ranked-articles"
	old := taggedPost(author, "default", tag)
	recent := taggedPost(author, "default", tag)
	outside := taggedPost(reader, "Программирование", tag)
	setReaction(reader, old, "like", true)
	setReaction(reader, outside, "like", true)
	setReaction(author, outside, "like", true)
	pool, err := repository.PgPool(getTestDSN())
	require.NoError(t, err)
	_, err = pool.Exec(t.Context(), "UPDATE posts SET created_at = NOW() - INTERVAL '10 days' WHERE id = $1", old)
	require.NoError(t, err)
	reader.POST(postCommentsPath, old).WithJSON(map[string]string{"contentMd": "Новый комментарий"}).
		Expect().Status(http.StatusCreated)
	page := func(order, period string, unreviewed bool, number int) api.PostListResponse {
		var data api.PostListResponse
		reader.GET(postCreatePath).WithQuery("tags", tag).WithQuery("category", "default").
			WithQuery("sortBy", order).WithQuery("period", period).WithQuery("withoutComments", unreviewed).
			WithQuery("limit", 1).WithQuery("page", number).
			Expect().Status(http.StatusOK).JSON().Object().Decode(&data)
		require.Len(t, data.Posts, 1)
		return data
	}
	for _, sort := range []string{"likes", "oldest", "popular", "last_activity"} {
		first := page(sort, "month", false, 1)
		require.Equal(t, old, first.Posts[0].ID, sort)
		require.Equal(t, 2, first.TotalCountEstimated)
		require.True(t, first.HaveNext && !first.HavePrev)
		last := page(sort, "month", false, 2)
		require.Equal(t, recent, last.Posts[0].ID)
		require.True(t, !last.HaveNext && last.HavePrev)
	}
	require.Equal(t, recent, page("newest", "all", false, 1).Posts[0].ID)
	for _, result := range []api.PostListResponse{page("likes", "week", false, 1), page("likes", "all", true, 1)} {
		require.Equal(t, recent, result.Posts[0].ID)
		require.Equal(t, 1, result.TotalCountEstimated)
		require.False(t, result.HaveNext || result.HavePrev)
	}
	reader.GET(postCreatePath).WithQuery("sortBy", "likes").WithQuery("before", old).
		Expect().Status(http.StatusBadRequest)
}
