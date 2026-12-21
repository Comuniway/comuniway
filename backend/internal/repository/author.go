// SPDX-License-Identifier: MIT

package repository

import (
	"net/url"

	"github.com/comuniway/comuniway/backend/internal/service/model"
)

func Author(id int32, name, displayName, avatar, role string, rank int32) model.MessageAuthor {
	author := model.MessageAuthor{ID: int(id), Username: name, DisplayName: displayName, Role: role, Rank: int(rank)}
	if avatar != "" {
		if u, err := url.Parse(avatar); err == nil && (u.Scheme == "http" || u.Scheme == "https") && u.Host != "" && u.User == nil {
			author.AvatarUrl = u
		}
	}
	return author
}
