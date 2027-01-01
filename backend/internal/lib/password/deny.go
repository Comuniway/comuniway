// SPDX-License-Identifier: MIT

package password

import (
	_ "embed"
	"strings"
)

// Small offline, curated list. No passwords or password prefixes leave the
// service. Compare the whole normalized input, not words within a passphrase.
//
//go:embed denied.txt
var knownWeak string

var denied = func() map[string]bool {
	entries := make(map[string]bool)
	for _, line := range strings.Split(knownWeak, "\n") {
		if term := strings.ToLower(strings.TrimSpace(line)); term != "" {
			entries[term] = true
		}
	}
	return entries
}()
