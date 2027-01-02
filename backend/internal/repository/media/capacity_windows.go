// SPDX-License-Identifier: MIT

package media

import (
	"path/filepath"

	"golang.org/x/sys/windows"
)

func (r *MediaRepo) Capacity() (int64, int64, error) {
	full, err := filepath.Abs(r.uploadDir)
	if err != nil {
		return 0, 0, err
	}
	path, err := windows.UTF16PtrFromString(full + string(filepath.Separator))
	if err != nil {
		return 0, 0, err
	}
	var free, total uint64
	err = windows.GetDiskFreeSpaceEx(path, &free, &total, nil)
	return int64(total), int64(free), err
}
