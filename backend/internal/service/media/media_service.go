package media

import (
	"context"
	"fmt"
	"io"
	"net/url"
	"path"
)

type MediaRepo interface {
	MediaUpload(ctx context.Context, reader io.Reader) (string, error)
	Open(name string) (io.ReadCloser, error)
}

type MediaService struct {
	mediaRepo    MediaRepo
	mediaBaseUrl string
}

func NewMediaService(mediaBaseUrl string, mediaRepo MediaRepo) *MediaService {
	return &MediaService{mediaRepo: mediaRepo, mediaBaseUrl: mediaBaseUrl}
}

func (r *MediaService) MediaGet(name string) (io.ReadCloser, error) {
	return r.mediaRepo.Open(name)
}

func (r *MediaService) MediaUpload(ctx context.Context, reader io.Reader) (url.URL, error) {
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
