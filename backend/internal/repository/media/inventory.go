// SPDX-License-Identifier: MIT

package media

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"os"
	"time"

	"github.com/google/uuid"
)

type FileInfo struct {
	Name string
	Size int64
	Date time.Time
}

// Index in batches without opening image contents. Ignore temporary uploads,
// symlinks, directories and files not named by the upload service.
func (r *MediaRepo) Inventory(ctx context.Context, visit func([]FileInfo) error) error {
	dir, err := os.Open(r.uploadDir)
	if err != nil {
		return err
	}
	defer dir.Close()
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		entries, err := dir.ReadDir(256)
		if err != nil && !errors.Is(err, io.EOF) {
			return err
		}
		batch := make([]FileInfo, 0, len(entries))
		for _, e := range entries {
			if !uploadName.MatchString(e.Name()) || !e.Type().IsRegular() {
				continue
			}
			info, err := e.Info()
			if errors.Is(err, fs.ErrNotExist) {
				continue
			}
			if err != nil {
				return err
			}
			if info.Mode().IsRegular() {
				batch = append(batch, FileInfo{e.Name(), info.Size(), info.ModTime()})
			}
		}
		if len(batch) > 0 {
			if e := visit(batch); e != nil {
				return e
			}
		}
		if errors.Is(err, io.EOF) {
			return nil
		}
	}
}

// StageRemoval is used ONLY after an explicit, password-confirmed purge.
// Keep a recoverable file until the database commits. Its random staging
// name cannot be requested through the public media endpoint.
func (r *MediaRepo) StageRemoval(name string, size int64) (func(bool) error, error) {
	if !uploadName.MatchString(name) {
		return nil, fs.ErrInvalid
	}
	root, err := os.OpenRoot(r.uploadDir)
	if err != nil {
		return nil, err
	}
	info, err := root.Lstat(name)
	if err != nil || !info.Mode().IsRegular() || info.Size() != size {
		root.Close()
		return nil, fs.ErrInvalid
	}
	tmp := "purge-" + uuid.NewString()
	if err = root.Rename(name, tmp); err != nil {
		root.Close()
		return nil, err
	}
	return func(commit bool) error {
		defer root.Close()
		if commit {
			return root.Remove(tmp)
		}
		if _, err := root.Lstat(name); !errors.Is(err, fs.ErrNotExist) {
			return fs.ErrExist
		}
		return root.Rename(tmp, name)
	}, nil
}
