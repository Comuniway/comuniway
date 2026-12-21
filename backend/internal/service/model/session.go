// SPDX-License-Identifier: MIT

package model

import (
	"time"

	"github.com/google/uuid"
)

type Session struct {
	ID         uuid.UUID
	UserID     int
	ExpiresAt  time.Time
	RememberMe bool
}

func SessionTTL(rememberMe bool) time.Duration {
	if rememberMe {
		return 30 * 24 * time.Hour
	}
	return 24 * time.Hour
}
