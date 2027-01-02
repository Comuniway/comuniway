// SPDX-License-Identifier: MIT

// Package migrations identifies the two schema versions shipped by this build.
// The deployment runs the same numbered SQL files with golang-migrate.
package migrations

import (
	"embed"
	"encoding/json"
	"strconv"
	"strings"
)

//go:embed *.up.sql admin/*.up.sql
var files embed.FS

func latest(dir string) int64 {
	entries, err := files.ReadDir(dir)
	if err != nil {
		return 0
	}
	var version int64
	for _, e := range entries {
		prefix, _, ok := strings.Cut(e.Name(), "_")
		if ok && strings.HasSuffix(e.Name(), ".up.sql") {
			if n, err := strconv.ParseInt(prefix, 10, 64); err == nil {
				version = max(version, n)
			}
		}
	}
	return version
}

// The same policy ships in the migration directory for the external dev guard.
//
//go:embed dev-policy.json
var policy []byte

func Protection() int {
	var p struct {
		Generation int `json:"generation"`
	}
	if json.Unmarshal(policy, &p) != nil {
		return 0
	}
	return p.Generation
}

var Core, Admin = latest("."), latest("admin")
