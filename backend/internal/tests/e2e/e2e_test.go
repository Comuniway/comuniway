// SPDX-License-Identifier: MIT
// Copyright 2026 Alex Syrnikov <alex19srv@gmail.com>

package e2e

import (
	"context"
	"net/http"
	"os"
	"testing"

	"github.com/stretchr/testify/require"
)

type globalAppConfig struct {
	ConfigPath string

	URL string

	DbHost     string
	DbPort     int
	DbName     string
	DbUser     string
	DbPassword string
}

var (
	globalConfig = globalAppConfig{
		URL: "",
		// server params to override config file values
		ConfigPath: "../../../config/server-config.toml",

		DbHost:     "",
		DbPort:     0,
		DbName:     "test",
		DbUser:     "test",
		DbPassword: "password",
		// server params end
	}
)

const (
	userCreatePath   = "/api/user"
	userMePath       = "/api/user/me"
	userGetPath      = "/api/user/{id}"
	userUpdatePath   = "/api/user/{id}"
	authLoginPath    = "/api/auth/login"
	authLogoutPath   = "/api/auth/logout"
	categoriesList   = "/api/categories"
	postCreatePath   = "/api/posts"
	postCommentsPath = "/api/posts/{postId}/comments"
)

func TestMain(m *testing.M) { // for global setup and teardown
	stop := postgresStart(context.Background())
	defer stop()

	// Media moderation tests must never touch a developer's real uploads.
	uploads, err := os.MkdirTemp("", "forum-media-e2e-*")
	if err != nil {
		panic(err)
	}
	defer os.RemoveAll(uploads)
	server := testServerStart(uploads)
	defer server.Close()
	globalConfig.URL = server.URL

	m.Run()
}

func TestUserAndAuth(t *testing.T) {
	user := testUserCreateOk(t, globalConfig.URL)
	testUserCreateAgainFailure(t, globalConfig.URL, user)
	// userLogin
	sessionCookie1 := testAuthLoginOk(t, globalConfig.URL, user)
	// userMe
	userMe := testUserMeOk(t, globalConfig.URL, sessionCookie1)
	require.Equal(t, user.ID, userMe.ID)
	require.Equal(t, user.Name, userMe.Name)
	require.Equal(t, user.Email, userMe.Email)
	// userGet
	getByIdUser := testUserGetOk(t, globalConfig.URL, sessionCookie1, user.ID)
	require.Equal(t, user.ID, getByIdUser.ID)
	require.Equal(t, user.Name, getByIdUser.Name)
	require.Equal(t, user.Email, getByIdUser.Email)
	// userUpdate
	updatedUser := testUserUpdateOk(t, globalConfig.URL, sessionCookie1, user.ID, user.Password)
	require.Equal(t, user.ID, updatedUser.ID)
	require.NotEqual(t, user.Name, updatedUser.Name)
	require.NotEqual(t, user.Email, updatedUser.Email)
	// userLogout
	testAuthLogoutOk(t, globalConfig.URL, sessionCookie1)
	forumSession(t, sessionCookie1).GET(userMePath).Expect().Status(http.StatusUnauthorized)
	updatedUser.Password = user.Password
	testAuthLoginOk(t, globalConfig.URL, updatedUser)
	expectCreate(t, globalConfig.URL).POST(authLoginPath).WithJSON(map[string]string{
		"login": user.Email, "password": user.Password,
	}).Expect().Status(http.StatusUnauthorized)
}
