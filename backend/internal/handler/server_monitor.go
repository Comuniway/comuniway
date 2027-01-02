// SPDX-License-Identifier: MIT

package handler

import (
	"log"
	"net/http"
	"net/url"
	"os"

	"github.com/comuniway/comuniway/backend/internal/lib/config"
	"github.com/comuniway/comuniway/backend/internal/repository"
	"github.com/comuniway/comuniway/backend/internal/repository/admin"
)

// Use the same trusted URL gate and shared pool as the dashboard.
func MonitorServer(next http.Handler, cfg *config.AppConfig) (http.Handler, func()) {
	if !adminEnabled(cfg.Server.BaseURL) {
		return next, func() {}
	}
	pool, err := repository.PgPool(cfg.Database.DSN())
	if err != nil {
		log.Printf("server monitoring disabled (%T)", err)
		return next, func() {}
	}
	handler, stop := admin.MonitorServer(pool, next)
	base, _ := url.Parse(cfg.Server.BaseURL)
	if base.Hostname() != "dev.comuniway.com" {
		return handler, stop
	}
	stopJournal := admin.StartJournal(pool, os.Stdout)
	return handler, func() { stopJournal(); stop() }
}
