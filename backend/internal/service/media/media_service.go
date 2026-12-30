package media

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"path"
	"strings"
	"time"

	"github.com/comuniway/comuniway/backend/internal/lib/lossless"
)

const MaxUploadBytes = 5 << 20

type MediaRepo interface {
	MediaUpload(ctx context.Context, reader io.Reader) (string, error)
	Open(name string) (io.ReadCloser, error)
}

type MediaService struct {
	mediaRepo    MediaRepo
	mediaBaseUrl string
	optimizeSlot chan struct{}
}

func NewMediaService(mediaBaseUrl string, mediaRepo MediaRepo) *MediaService {
	s := &MediaService{mediaRepo: mediaRepo, mediaBaseUrl: mediaBaseUrl}
	// Scope the trial to the configured dev instance, never the request Host.
	if strings.TrimSuffix(mediaBaseUrl, "/") == "https://dev.comuniway.com" {
		s.optimizeSlot = make(chan struct{}, 1)
	}
	return s
}

func (r *MediaService) MediaGet(name string) (io.ReadCloser, error) {
	return r.mediaRepo.Open(name)
}

func (r *MediaService) MediaUpload(ctx context.Context, reader io.Reader) (url.URL, error) {
	if r.optimizeSlot != nil {
		prepared, err := r.prepareUpload(ctx, reader)
		if err != nil {
			return url.URL{}, err
		}
		reader = prepared
	}
	fileHash, err := r.mediaRepo.MediaUpload(ctx, reader)
	if err != nil {
		return url.URL{}, fmt.Errorf("failed to upload media: %w", err)
	}
	fileURLstring, err := url.JoinPath(r.mediaBaseUrl, "storage/media", fileHash)
	if err != nil {
		return url.URL{}, fmt.Errorf("failed to construct media URL")
	}
	fileURL, err := url.Parse(fileURLstring)
	if err != nil {
		return url.URL{}, fmt.Errorf("failed to construct media URL")
	}
	return *fileURL, nil
}

// Serialize codec work, including the input buffer. During a burst, allow
// normal streaming uploads rather than building up a queue of decoded images.
func (s *MediaService) prepareUpload(ctx context.Context, src io.Reader) (io.Reader, error) {
	select {
	case s.optimizeSlot <- struct{}{}:
		defer func() { <-s.optimizeSlot }()
	case <-ctx.Done():
		return nil, ctx.Err()
	case <-time.After(2 * time.Second):
		return src, nil
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	data, err := io.ReadAll(io.LimitReader(src, MaxUploadBytes+1))
	if err != nil {
		return nil, err
	}
	if len(data) > MaxUploadBytes {
		return nil, &http.MaxBytesError{Limit: MaxUploadBytes}
	}
	result := lossless.Optimize(ctx, data)
	return bytes.NewReader(result), ctx.Err()
}

// Only accept images uploaded through our media endpoint. Never fetch a remote URL.
func (s *MediaService) IsProfileImage(raw string) bool {
	if raw == "" {
		return true
	}
	name := path.Base(raw)
	switch path.Ext(name) {
	case ".jpeg", ".jpg", ".png", ".gif", ".webp":
	default:
		return false
	}
	expected, err := url.JoinPath(s.mediaBaseUrl, "storage/media", name)
	if err != nil || raw != expected {
		return false
	}
	file, err := s.mediaRepo.Open(name)
	if err != nil {
		return false
	}
	return file.Close() == nil
}
