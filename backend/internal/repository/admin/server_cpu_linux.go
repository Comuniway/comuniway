// SPDX-License-Identifier: MIT

package admin

import (
	"time"

	"golang.org/x/sys/unix"
)

func processCPU() (time.Duration, bool) {
	var ru unix.Rusage
	if unix.Getrusage(unix.RUSAGE_SELF, &ru) != nil {
		return 0, false
	}
	return time.Duration(ru.Utime.Nano() + ru.Stime.Nano()), true
}
