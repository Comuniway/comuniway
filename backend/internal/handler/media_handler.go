// SPDX-License-Identifier: MIT
// Copyright 2026 Alex Syrnikov <alex19srv@gmail.com>

package handler

import (
	"context"
	"errors"
	"io/fs"

	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	mediaService "github.com/comuniway/comuniway/backend/internal/service/media"
)

const maxMediaSize = mediaService.MaxUploadBytes

type MediaHandler struct {
	mediaService *mediaService.MediaService
}

func NewMediaHandler(mediaService *mediaService.MediaService) *MediaHandler {
	return &MediaHandler{mediaService: mediaService}
}

func (m *MediaHandler) MediaGet(ctx context.Context, params api.MediaGetParams) (api.MediaGetRes, error) {
	file, err := m.mediaService.MediaGet(params.FileName)
	if errors.Is(err, fs.ErrNotExist) {
		return &api.MediaGetNotFound{
			Code: api.ErrorStringMessageCodeErrorStringMessage, Message: "File not found",
		}, nil
	}
	if err != nil {
		return nil, err
	}
	headers := GlobalContextFromContext(ctx).ResponseWriter.Header()
	headers.Set("X-Content-Type-Options", "nosniff")
	if headers.Get("Cache-Control") == "" {
		headers.Set("Cache-Control", "public, max-age=31536000, immutable")
	}
	// The generated application/octet-stream encoder closes the file.
	return &api.MediaGetOK{Data: file}, nil
}

func (m *MediaHandler) MediaUpload(
	ctx context.Context, req *api.MediaUploadRequestMultipart) (r api.MediaUploadRes, _ error) {

	if req.Content.Size > siteUploadLimit(ctx) {
		return &api.MediaUploadRequestEntityTooLarge{
			Code: api.ErrorStringMessageCodeErrorStringMessage, Message: "File exceeds upload limit",
		}, nil
	}
	if gc := GlobalContextFromContext(ctx); gc != nil {
		gc.UploadBytes = req.Content.Size
	}
	file := req.Content.File
	fileURL, err := m.mediaService.MediaUpload(ctx, file)
	if err != nil {
		return &api.MediaUploadResponse{}, err
	}
	return &api.MediaUploadResponse{
		FileName: req.Content.Name,
		URL:      fileURL}, nil
}
