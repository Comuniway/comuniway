// SPDX-License-Identifier: MIT
// Copyright 2026 Alex Syrnikov <alex19srv@gmail.com>

package e2e

import (
	"context"
	"log"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gavv/httpexpect/v2"
	"github.com/testcontainers/testcontainers-go"
	"github.com/testcontainers/testcontainers-go/modules/postgres"

	"github.com/comuniway/comuniway/backend/internal/handler"
	"github.com/comuniway/comuniway/backend/internal/lib/config"
)

func postgresStart(ctx context.Context) (stop func()) {
	postgresContainer, err := postgres.Run(ctx,
		"postgres:18",
		postgres.WithOrderedInitScripts(
			"../../repository/sqlc/01_schema.sql",
			"../../repository/sqlc/02_initial-data.sql",
			"../../repository/migrations/admin/000001_forum_admin.up.sql",
			"../../repository/migrations/admin/000002_account_moderation.up.sql",
			"../../repository/migrations/admin/000003_content_moderation.up.sql",
			"../../repository/migrations/admin/000004_automoderation.up.sql",
			"../../repository/migrations/admin/000005_appeals.up.sql",
			"../../repository/migrations/admin/000006_media.up.sql",
			"../../repository/migrations/admin/000007_desk.up.sql",
			"../../repository/migrations/admin/000008_alerts.up.sql",
			"../../repository/migrations/admin/000009_staff.up.sql",
			"../../repository/migrations/admin/000010_escalations.up.sql",
			"../../repository/migrations/admin/000011_quality.up.sql",
			"../../repository/migrations/admin/000012_support_roles.up.sql",
			"../../repository/migrations/admin/000013_support.up.sql",
			"../../repository/migrations/admin/000014_support_extras.up.sql",
			"../../repository/migrations/admin/000015_site_settings.up.sql",
			"../../repository/migrations/admin/000016_site_documents.up.sql",
			"../../repository/migrations/admin/000017_site_announcements.up.sql",
			"../../repository/migrations/admin/000018_sessions.up.sql",
			"../../repository/migrations/admin/000019_content_activity.up.sql",
			"../../repository/migrations/admin/000020_server_metrics.up.sql",
			"../../repository/migrations/admin/000021_operations.up.sql",
			"../../repository/migrations/admin/000022_visit_rollups.up.sql",
			"../../repository/migrations/admin/000023_account_protection.up.sql",
			"../../repository/migrations/admin/000024_admin_assurance.up.sql",
			"../../repository/migrations/admin/000025_admin_defense.up.sql",
		),
		postgres.WithDatabase(globalConfig.DbName),
		postgres.WithUsername(globalConfig.DbUser),
		postgres.WithPassword(globalConfig.DbPassword),
		postgres.BasicWaitStrategies(),
	)
	if err != nil {
		log.Printf("failed to start container: %s", err)
		return
	}

	globalConfig.DbHost, err = postgresContainer.Host(ctx)
	if err != nil {
		log.Printf("failed to get host: %s", err)
		return
	}
	log.Printf("PostgreSQL container is running on host: %s", globalConfig.DbHost)
	port, err := postgresContainer.MappedPort(ctx, "5432")
	if err != nil {
		log.Printf("failed to get mapped port: %s", err)
		return
	}
	globalConfig.DbPort = int(port.Num())
	log.Printf("PostgreSQL container is mapped to port: %d", globalConfig.DbPort)

	return func() {
		if err := testcontainers.TerminateContainer(postgresContainer); err != nil {
			log.Printf("failed to terminate container: %s", err)
		}
	}
}
func testServerStart(uploadDir string) *httptest.Server {
	cmdConfig := config.CmdParse()
	cmdConfig.Config = &globalConfig.ConfigPath // fix config path for tests
	cmdConfig.DatabaseHost = &globalConfig.DbHost
	cmdConfig.DatabasePort = &globalConfig.DbPort
	cmdConfig.DatabaseName = &globalConfig.DbName
	cmdConfig.DatabaseUser = &globalConfig.DbUser
	cmdConfig.DatabasePassword = &globalConfig.DbPassword
	// HACK commandline config values will override config file values
	appConfig := config.MustReadAppConfig(cmdConfig)
	// The browser fixture proxies this test server on a WebAuthn-capable loopback origin.
	appConfig.Server.BaseURL = "http://localhost:18741"
	appConfig.Server.UploadDir = uploadDir
	// All suites use one loopback address. Default per-IP limits are covered
	// separately by the account middleware tests.
	appConfig.Server.RegistrationsPerMinute = 500
	appConfig.Server.LoginPerMinute = 500

	mux := http.NewServeMux()
	handler.RegisterOgenRoutes(mux, appConfig)

	return httptest.NewServer(mux)
}
func expectCreate(t *testing.T, serverBaseUrl string) *httpexpect.Expect {
	exp := httpexpect.WithConfig(httpexpect.Config{
		BaseURL:  serverBaseUrl,
		Reporter: httpexpect.NewAssertReporter(t),
	})

	return exp
}
