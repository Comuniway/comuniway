// SPDX-License-Identifier: MIT

package buildinfo

import (
	"encoding/hex"
	"runtime/debug"
	"strings"
)

// Unknown revisions (for example a local source archive) cannot certify a match.
func Revision() string {
	if info, ok := debug.ReadBuildInfo(); ok {
		for _, setting := range info.Settings {
			if setting.Key == "vcs.revision" && len(setting.Value) == 40 {
				if _, err := hex.DecodeString(setting.Value); err == nil {
					return strings.ToLower(setting.Value)
				}
			}
		}
	}
	return ""
}
