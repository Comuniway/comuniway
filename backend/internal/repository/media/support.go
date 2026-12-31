// SPDX-License-Identifier: MIT

package media

import (
	"errors"
	"io"
	"os"
	"path/filepath"

	"github.com/google/uuid"
)

// Private attachments never enter the public media namespace or inventory.
// Only a random database key can select a file, never a client file name.
func (r *MediaRepo) WriteSupport(key uuid.UUID, data []byte) error {
	root, err := os.OpenRoot(r.uploadDir)
	if err != nil {
		return err
	}
	defer root.Close()
	if err = root.Mkdir("support-private", 0700); err != nil && !errors.Is(err, os.ErrExist) {
		return err
	}
	f, err := root.OpenFile(filepath.Join("support-private", key.String()), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	_, writeErr := f.Write(data)
	return errors.Join(writeErr, f.Close())
}

func (r *MediaRepo) ReadSupport(key uuid.UUID) (io.ReadCloser, error) {
	return os.OpenInRoot(r.uploadDir, filepath.Join("support-private", key.String()))
}
