// SPDX-License-Identifier: MIT

package handler

import (
	"bytes"
	"context"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"net/http"

	_ "golang.org/x/image/webp"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/lib/lossless"
	"github.com/comuniway/comuniway/backend/internal/repository/admin"
)

// Keep decoded image memory bounded even for small, highly compressed files.
var attachmentCodec = make(chan struct{}, 1)

func (h *OgenHandler) SupportImageUpload(ctx context.Context, req *api.MediaUploadRequestMultipart) (api.SupportImageUploadRes, error) {
	if h.admin == nil {
		return nil, admin.ErrForbidden
	}
	limit := siteUploadLimit(ctx)
	if req.Content.Size > limit {
		return nil, &http.MaxBytesError{Limit: limit}
	}
	select {
	case attachmentCodec <- struct{}{}:
		defer func() { <-attachmentCodec }()
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	data, err := io.ReadAll(io.LimitReader(req.Content.File, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > limit {
		return nil, &http.MaxBytesError{Limit: limit}
	}
	cfg, kind, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || cfg.Width < 1 || cfg.Height < 1 || cfg.Width > 8192 || cfg.Height > 8192 || cfg.Width*cfg.Height > 16000000 {
		return nil, admin.ErrInvalid
	}
	switch kind {
	case "png", "jpeg", "gif", "webp":
	default:
		return nil, admin.ErrInvalid
	}
	if _, _, err = image.Decode(bytes.NewReader(data)); err != nil {
		return nil, admin.ErrInvalid
	}
	id, err := h.admin.SaveSupportImage(ctx, adminSession(ctx), lossless.Optimize(ctx, data))
	if err != nil {
		return nil, err
	}
	return &api.SupportImageId{ID: id}, nil
}

func (h *OgenHandler) SupportImageGet(ctx context.Context, p api.SupportImageGetParams) (api.SupportImageGetRes, error) {
	file, err := h.admin.SupportImage(ctx, adminSession(ctx), p.ImageId)
	if err != nil {
		return nil, err
	}
	headers := GlobalContextFromContext(ctx).ResponseWriter.Header()
	headers.Set("X-Content-Type-Options", "nosniff")
	headers.Set("Content-Security-Policy", "default-src 'none'; sandbox")
	headers.Set("Cross-Origin-Resource-Policy", "same-origin")
	headers.Set("Content-Disposition", "attachment")
	return &api.SupportImageGetOK{Data: file}, nil
}
