// SPDX-License-Identifier: MIT
// Copyright 2026 Alex Syrnikov <alex19srv@gmail.com>

package handler

import (
	"context"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/lib/buildinfo"
)

type VersionHandler struct {
}

func NewVersionHandler() *VersionHandler {
	return &VersionHandler{}
}
func (m *VersionHandler) VersionGet(ctx context.Context) (r api.VersionGetRes, _ error) {
	commitHash := buildinfo.Revision()
	if commitHash == "" {
		commitHash = "0000000000000000000000000000000000000000"
	}

	return &api.VersionResponse{
		Commit: commitHash,
	}, nil
}
