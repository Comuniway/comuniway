package e2e

import (
	"net/http"
	"net/url"
	"os"
	"slices"
	"strings"
	"testing"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/repository"
	"github.com/stretchr/testify/require"
)

func TestPublishForumPost(t *testing.T) {
	exp := expectCreate(t, globalConfig.URL)
	overview := func() api.ForumOverview {
		var data api.ForumOverview
		res := exp.GET("/api/forum/overview").Expect().Status(http.StatusOK).JSON().Object()
		res.Decode(&data)
		res.Value("newUsers").Array().Length().Le(5)
		res.Value("activeUsers").Array().Length().Le(4)
		return data
	}
	before := overview()
	user := testUserCreateOk(t, globalConfig.URL)
	cookie := testAuthLoginOk(t, globalConfig.URL, user)

	upload := exp.POST("/api/media").WithCookie(cookie.Name, cookie.Value).
		WithMultipart().WithFile("content", "./img/cat_and_snake.png").
		Expect().Status(http.StatusOK).JSON().Object()
	fileURL := upload.Value("url").String().Raw()
	require.NotEmpty(t, fileURL)
	file, err := url.Parse(fileURL)
	require.NoError(t, err)
	content, err := os.ReadFile("./img/cat_and_snake.png")
	require.NoError(t, err)
	exp.GET(file.Path).Expect().Status(http.StatusOK).Body().IsEqual(string(content))
	exp.GET("/storage/media/missing.png").Expect().Status(http.StatusNotFound)

	body := map[string]any{
		"category": "Программирование", "title": "Как написать первый тест",
		"type": "Гайд", "contentMd": "Текст с **Markdown**",
		"tags": []string{"Go", " go ", "test"}, "files": []string{fileURL},
	}
	exp.POST(postCreatePath).WithJSON(body).Expect().Status(http.StatusUnauthorized)
	created := exp.POST(postCreatePath).WithCookie(cookie.Name, cookie.Value).
		WithJSON(body).Expect().Status(http.StatusCreated).JSON().Object()
	created.Value("tags").Array().ContainsOnly("go", "test")
	created.Value("files").Array().ContainsOnly(fileURL)
	id := int(created.Value("id").Number().Raw())
	require.Positive(t, id)
	testPostCommentCreateOk(t, globalConfig.URL, cookie, id)
	exp.GET("/api/posts/{id}", id).Expect().Status(http.StatusOK).
		JSON().Object().Value("files").Array().ContainsOnly(fileURL)

	// A newer post in another section must not displace the guide before LIMIT.
	newer := exp.POST(postCreatePath).WithCookie(cookie.Name, cookie.Value).WithJSON(map[string]any{
		"category": "default", "title": "Общий вопрос", "type": "Вопрос", "contentMd": "Вопрос к форуму",
	}).Expect().Status(http.StatusCreated).JSON().Object()
	newerID := int(newer.Value("id").Number().Raw())
	page := exp.GET(postCreatePath).WithQuery("category", "Программирование").WithQuery("type", "Гайд").
		WithQuery("limit", 1).Expect().Status(http.StatusOK).JSON().Object()
	first := page.Value("posts").Array().Value(0).Object()
	first.Value("id").Number().IsEqual(id)
	first.Value("postStats").Object().Value("commentsCount").Number().IsEqual(1)
	first.Value("author").Object().Value("id").Number().IsEqual(user.ID)
	first.Value("files").Array().ContainsOnly(fileURL)
	first.Value("tags").Array().ContainsOnly("go", "test")
	exp.GET(postCreatePath).WithQuery("category", "default").WithQuery("type", "Гайд").
		Expect().Status(http.StatusOK).JSON().Object().Value("posts").Array().IsEmpty()

	after := overview()
	require.Equal(t, before.UserCount+1, after.UserCount)
	require.Equal(t, before.PostCount+2, after.PostCount)
	require.Equal(t, before.PostsLastWeek+2, after.PostsLastWeek)
	require.Equal(t, before.CommentCount+1, after.CommentCount)
	require.NotEmpty(t, after.NewUsers)
	require.Equal(t, user.ID, after.NewUsers[0].ID)
	member := slices.IndexFunc(after.ActiveUsers, func(m api.ForumMember) bool { return m.ID == user.ID })
	require.GreaterOrEqual(t, member, 0)
	require.Equal(t, 3, after.ActiveUsers[member].Contributions.Value)
	category := slices.IndexFunc(after.Categories, func(c api.ForumCategory) bool { return c.Name == "Программирование" })
	require.GreaterOrEqual(t, category, 0)
	require.Positive(t, after.Categories[category].CommentCount)

	newest := testPostCreateOk(t, globalConfig.URL, cookie)
	for _, cursor := range []struct {
		key   string
		value int
	}{
		{"page", 2}, {"after", id}, {"before", newest.ID},
	} {
		result := exp.GET(postCreatePath).WithQuery(cursor.key, cursor.value).WithQuery("limit", 1).
			Expect().Status(http.StatusOK).JSON().Object()
		result.Value("posts").Array().Value(0).Object().Value("id").Number().IsEqual(newerID)
		result.Value("havePrev").Boolean().IsTrue()
		result.Value("haveNext").Boolean().IsTrue()
		result.Value("totalCountEstimated").Number().IsEqual(after.PostCount + 1)
	}
}

func TestPostValidation(t *testing.T) {
	exp := expectCreate(t, globalConfig.URL)
	user := testUserCreateOk(t, globalConfig.URL)
	cookie := testAuthLoginOk(t, globalConfig.URL, user)
	for key, invalid := range map[string]string{
		"category":  "Несуществующая категория",
		"title":     "     ",
		"contentMd": strings.Repeat("ж", 5001),
		"type":      "неизвестный тип",
	} {
		post := map[string]string{
			"category": "default", "title": "Вопрос о публикации",
			"type": "Вопрос", "contentMd": "Текст вопроса",
		}
		post[key] = invalid
		exp.POST(postCreatePath).WithCookie(cookie.Name, cookie.Value).
			WithJSON(post).Expect().Status(http.StatusBadRequest)
	}
	exp.POST("/api/media").WithCookie(cookie.Name, cookie.Value).WithMultipart().
		WithFileBytes("content", "big.png", make([]byte, (5<<20)+1)).
		Expect().Status(http.StatusRequestEntityTooLarge)
	exp.GET(postCreatePath).WithQuery("limit", 0).Expect().Status(http.StatusBadRequest)
	exp.GET(postCreatePath).WithQuery("before", -1).Expect().Status(http.StatusBadRequest)
	exp.GET(postCreatePath).WithQuery("before", 2).WithQuery("after", 1).Expect().Status(http.StatusBadRequest)
}

func TestPublishInNewCategory(t *testing.T) {
	exp := expectCreate(t, globalConfig.URL)
	user := testUserCreateOk(t, globalConfig.URL)
	cookie := testAuthLoginOk(t, globalConfig.URL, user)
	pool, err := repository.PgPool(getTestDSN())
	require.NoError(t, err)
	const name = "Новый раздел"
	var categoryID int
	err = pool.QueryRow(t.Context(), "INSERT INTO categories (name) VALUES ($1) RETURNING id", name).Scan(&categoryID)
	require.NoError(t, err)
	exp.GET(categoriesList).Expect().Status(http.StatusOK).JSON().Array().
		Contains(map[string]any{"id": categoryID, "name": name})

	body := map[string]string{
		"category": name, "title": "Проверка нового раздела",
		"type": "Обсуждение", "contentMd": "Текст обсуждения",
	}
	result := exp.POST(postCreatePath).WithCookie(cookie.Name, cookie.Value).
		WithJSON(body).Expect().Status(http.StatusCreated).JSON().Object()
	id := int(result.Value("id").Number().Raw())
	require.Positive(t, id)
	const renamed = "Обновлённый раздел"
	_, err = pool.Exec(t.Context(), "UPDATE categories SET name = $1 WHERE id = $2", renamed, categoryID)
	require.NoError(t, err)
	// A stale draft must not create another post under a missing name.
	exp.POST(postCreatePath).WithCookie(cookie.Name, cookie.Value).
		WithJSON(body).Expect().Status(http.StatusBadRequest)
	exp.GET("/api/posts/{id}", id).Expect().Status(http.StatusOK).
		JSON().Object().Value("category").String().IsEqual(renamed)
	exp.GET(postCreatePath).WithQuery("category", renamed).Expect().Status(http.StatusOK).
		JSON().Object().Value("totalCountEstimated").Number().IsEqual(1)
}

func TestForumActivityWindows(t *testing.T) {
	exp := expectCreate(t, globalConfig.URL)
	user := testUserCreateOk(t, globalConfig.URL)
	pool, err := repository.PgPool(getTestDSN())
	require.NoError(t, err)
	var before, after api.ForumOverview
	overview := func(data *api.ForumOverview) {
		exp.GET("/api/forum/overview").Expect().Status(http.StatusOK).JSON().Object().Decode(data)
	}
	overview(&before)
	// Only the first post belongs to the weekly total. The first two posts
	// and one recent comment belong to the rolling 30-day ranking.
	_, err = pool.Exec(t.Context(), `
		INSERT INTO posts (user_id, category_id, title, content, created_at)
		SELECT $1, 0, 'Обсуждение', 'Архив или новая тема', CURRENT_TIMESTAMP - age
		FROM unnest(ARRAY[INTERVAL '1 day', INTERVAL '8 days', INTERVAL '31 days']) AS days(age)`, user.ID)
	require.NoError(t, err)
	_, err = pool.Exec(t.Context(), `
		INSERT INTO comments (post_id, user_id, content, created_at)
		SELECT (SELECT MIN(id) FROM posts WHERE user_id = $1), $1, 'Ответ', CURRENT_TIMESTAMP - age
		FROM unnest(ARRAY[INTERVAL '2 days', INTERVAL '32 days']) AS days(age)`, user.ID)
	require.NoError(t, err)
	overview(&after)
	require.Equal(t, before.PostCount+3, after.PostCount)
	require.Equal(t, before.PostsLastWeek+1, after.PostsLastWeek)
	require.Equal(t, before.CommentCount+2, after.CommentCount)
	member := slices.IndexFunc(after.ActiveUsers, func(m api.ForumMember) bool { return m.ID == user.ID })
	require.GreaterOrEqual(t, member, 0)
	require.Equal(t, 3, after.ActiveUsers[member].Contributions.Value)
}
