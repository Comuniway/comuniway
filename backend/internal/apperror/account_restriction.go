// SPDX-License-Identifier: MIT

package apperror

import "time"

// AccountRestriction is returned only to an authenticated owner, including
// during login after password verification. Do not log the private reason.
type AccountRestriction struct {
	Kind      string
	Reason    string
	ExpiresAt time.Time
}

func (e *AccountRestriction) Error() string { return "account restricted" }
