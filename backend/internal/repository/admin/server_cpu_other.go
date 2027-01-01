// SPDX-License-Identifier: MIT

//go:build !linux

package admin

import "time"

func processCPU() (time.Duration, bool) { return 0, false }
