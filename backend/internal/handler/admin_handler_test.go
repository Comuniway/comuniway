// SPDX-License-Identifier: MIT

package handler

import "testing"

func TestAdminPreviewEnvironment(t *testing.T) {
	for _, base := range []string{
		"https://dev.comuniway.com",
		"https://dev.comuniway.com/",
		"http://localhost:8080",
		"http://127.0.0.1:8080",
		"http://[::1]:8080",
	} {
		if !adminEnabled(base) {
			t.Errorf("expected preview enabled at %q", base)
		}
	}
	for _, base := range []string{
		"",
		"dev.comuniway.com",
		"http://dev.comuniway.com",
		"https://www.comuniway.com",
		"https://comuniway.com",
		"https://test1.comuniway.com",
		"https://dev.comuniway.com.example.com",
		"https://dev.comuniway.com@example.org",
		"https://comuniway.com@dev.comuniway.com",
	} {
		if adminEnabled(base) {
			t.Errorf("unexpected preview enabled at %q", base)
		}
	}
}
