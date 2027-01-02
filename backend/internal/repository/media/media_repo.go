// SPDX-License-Identifier: MIT
// Copyright 2026 Alex Syrnikov <alex19srv@gmail.com>

package media

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"io"
	"os"
	"path"
	"regexp"

	"github.com/comuniway/comuniway/backend/internal/lib/filetype"
)

type MediaRepo struct {
	uploadDir string
	// On tracked instances the catalogue locks the object before publication.
	Publish func(ctx context.Context, name string, size int64, save func() error) error
}

// Only serve completed uploads (raw URL-safe SHA-256, with optional extension).
var uploadName = regexp.MustCompile(`^[A-Za-z0-9_-]{43}(\.[A-Za-z0-9]+)?$`)

func (r *MediaRepo) Open(name string) (io.ReadCloser, error) {
	if !uploadName.MatchString(name) {
		return nil, os.ErrNotExist
	}
	return os.OpenInRoot(r.uploadDir, name)
}

func NewMediaRepo(uploadDir string) (*MediaRepo, error) {
	// check uploadDir exists and is a directory
	info, err := os.Stat(uploadDir)
	if os.IsNotExist(err) {
		// Try to create the directory if it doesn't exist
		if err := os.MkdirAll(uploadDir, 0755); err != nil {
			return nil, fmt.Errorf("failed to create upload directory: %w", err)
		}
	} else if err != nil {
		return nil, fmt.Errorf("failed to stat upload directory: %w", err)
	} else if !info.IsDir() {
		return nil, fmt.Errorf("upload path exists but is not a directory")
	}
	return &MediaRepo{
		uploadDir: uploadDir,
	}, nil
}

type limitWriter struct {
	buf []byte
	off int
}

func (w *limitWriter) Write(p []byte) (n int, err error) {
	if w.off < len(w.buf) {
		n = copy(w.buf[w.off:], p)
		w.off += n
	}
	return len(p), nil
}

// NewBufferWriter returns an io.NewBufferWriter that writes to buf until it is full, then discards any further data.
func NewBufferWriter(buf []byte) io.Writer {
	return &limitWriter{buf: buf}
}

// MediaUpload saves the uploaded file and returns a unique identifier for it.
func (r *MediaRepo) MediaUpload(ctx context.Context, reader io.Reader) (string, error) {
	dstFile, err := os.CreateTemp(r.uploadDir, "tmp-*")
	if err != nil {
		if os.IsNotExist(err) {
			if err := os.MkdirAll(r.uploadDir, 0755); err != nil {
				return "", fmt.Errorf("upload dir not exists and can't be created: %w", err)
			}
		}
		return "", fmt.Errorf("failed to create temporary upload file: %w", err)
	}
	temporaryFileName := dstFile.Name()
	fileRenamed := false
	defer func() {
		if !fileRenamed {
			os.Remove(temporaryFileName)
		}
	}()

	hash := sha256.New()

	mimeBuffer := make([]byte, 512)
	mimeWriter := NewBufferWriter(mimeBuffer)

	multiWriter := io.MultiWriter(dstFile, hash, mimeWriter)
	size, copyErr := io.Copy(multiWriter, reader)
	// Windows won't rename an open file. Check for delayed write errors too.
	closeErr := dstFile.Close()
	if copyErr != nil {
		return "", fmt.Errorf("failed to copy file content: %w", copyErr)
	}
	if closeErr != nil {
		return "", fmt.Errorf("failed to close uploaded file: %w", closeErr)
	}

	hashValue := hash.Sum(nil)
	dst := make([]byte, base64.RawURLEncoding.EncodedLen(len(hashValue)))
	base64.RawURLEncoding.Encode(dst, hashValue)
	fileName := string(dst)

	fileExtention := filetype.GetFileExtension(mimeBuffer)
	fileName += fileExtention

	newFileName := path.Join(r.uploadDir, fileName)
	save := func() error {
		if err := os.Chmod(temporaryFileName, 0644); err != nil {
			return fmt.Errorf("failed to set file permissions: %w", err)
		}
		if err := os.Rename(temporaryFileName, newFileName); err != nil {
			return fmt.Errorf("failed to rename uploaded file: %w", err)
		}
		fileRenamed = true
		return nil
	}
	if r.Publish == nil {
		err = save()
	} else {
		err = r.Publish(ctx, fileName, size, save)
	}
	if err != nil {
		return "", err
	}

	return fileName, nil
}
