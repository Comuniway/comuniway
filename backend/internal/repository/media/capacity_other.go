// SPDX-License-Identifier: MIT

//go:build !linux && !windows

package media

import "errors"

func (r *MediaRepo) Capacity() (int64, int64, error) {
	return 0, 0, errors.ErrUnsupported
}
