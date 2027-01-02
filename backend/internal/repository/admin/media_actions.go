// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/comuniway/comuniway/backend/internal/apperror"
	"github.com/comuniway/comuniway/backend/internal/repository/auth"
	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
)

type MediaSelection struct {
	Action string
	IDs    []int32
	LinkID int32
}
type MediaPlan struct {
	Token     [16]byte
	ExpiresAt time.Time
	Items     []MediaItem
}
type mediaVersion struct {
	ID, Revision int32
}
type mediaSnapshot struct {
	Selection MediaSelection
	Objects   []mediaVersion
	Links     []int32
}

func (in MediaSelection) valid() bool {
	if len(in.IDs) == 0 || len(in.IDs) > 50 {
		return false
	}
	slices.Sort(in.IDs)
	for i, id := range in.IDs {
		if id <= 0 || i > 0 && in.IDs[i-1] == id {
			return false
		}
	}
	if in.Action == "hide" {
		return len(in.IDs) == 1 && in.LinkID > 0
	}
	if in.LinkID != 0 {
		return false
	}
	switch in.Action {
	case "block", "purge":
		return len(in.IDs) == 1
	case "quarantine", "release":
		return true
	}
	return false
}

// A block is a set of independently reversible decisions. An appeal can
// restore exactly one placement without lifting sanctions or other hides.
func mediaSelection(ctx context.Context, q *db.Queries, in MediaSelection, lock bool) ([]MediaItem, mediaSnapshot, error) {
	snap := mediaSnapshot{Selection: in}
	if !in.valid() {
		return nil, snap, ErrInvalid
	}
	var items []MediaItem
	for _, id := range in.IDs {
		if lock {
			if _, err := q.MediaLock(ctx, id); err != nil {
				return nil, snap, mediaConflict(err)
			}
		}
		file, err := q.MediaByID(ctx, id)
		if err != nil {
			return nil, snap, mediaConflict(err)
		}
		switch in.Action {
		case "quarantine":
			if !file.CanQuarantine {
				return nil, snap, ErrConflict
			}
		case "purge":
			if !file.CanPurge {
				return nil, snap, ErrConflict
			}
		case "release":
			if !file.QuarantinedAt.Valid {
				return nil, snap, ErrConflict
			}
		case "hide", "block":
			if file.Format == "other" || file.QuarantinedAt.Valid {
				return nil, snap, ErrConflict
			}
		}
		snap.Objects = append(snap.Objects, mediaVersion{file.ID, file.Revision})
		items = append(items, MediaItem{File: file})
	}
	if err := fillMedia(ctx, q, items); err != nil {
		return nil, snap, err
	}
	if in.Action == "hide" || in.Action == "block" {
		for _, p := range items[0].Uses {
			if p.Detached || p.HideID > 0 || p.Kind == "comment" {
				continue
			}
			if in.Action == "hide" && (p.ID != in.LinkID || !p.Visible) {
				continue
			}
			snap.Links = append(snap.Links, p.ID)
		}
		if len(snap.Links) == 0 {
			return nil, snap, ErrConflict
		}
	}
	return items, snap, nil
}

func (s *Store) PreviewMedia(ctx context.Context, session Session, in MediaSelection) (out MediaPlan, err error) {
	err = s.authorized(ctx, session, writeReport, func(q *db.Queries) error {
		items, snap, e := mediaSelection(ctx, q, in, false)
		if e != nil {
			return e
		}
		data, e := json.Marshal(snap)
		if e != nil {
			return e
		}
		actor := int32(session.UserID)
		if e = q.MediaExpirePreviews(ctx, actor); e != nil {
			return e
		}
		x, e := q.MediaCreatePreview(ctx, db.MediaCreatePreviewParams{ActorID: actor, Snapshot: data})
		if e != nil {
			return e
		}
		out = MediaPlan{Token: x.Token.Bytes, ExpiresAt: x.ExpiresAt.Time, Items: items}
		return nil
	})
	return
}

func hideMediaLinks(ctx context.Context, q *db.Queries, actor int32, snap mediaSnapshot, note, reason string) error {
	if !validNote(reason) {
		return ErrInvalid
	}
	for _, link := range snap.Links {
		p, err := q.MediaLink(ctx, link)
		if err != nil {
			return mediaConflict(err)
		}
		if p.HideID.Valid || p.DetachedAt.Valid {
			return ErrConflict
		}
		id, err := q.MediaHide(ctx, db.MediaHideParams{MediaLinkID: pgtype.Int4{Int32: link, Valid: true}, ActorID: actor, Note: note, PublicReason: pgtype.Text{String: reason, Valid: true}})
		if err != nil {
			return err
		}
		if _, err = q.AdminArchiveReports(ctx, id); err != nil {
			return err
		}
		if err = applyMediaHide(ctx, q, p); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) ApplyMedia(ctx context.Context, session Session, token [16]byte, note, reason, password string) error {
	if err := s.Check(ctx, session); err != nil {
		return err
	}
	note, reason = strings.TrimSpace(note), strings.TrimSpace(reason)
	if !validNote(note) {
		return ErrInvalid
	}
	var verified string
	if password != "" {
		snapshot, err := auth.VerifyCurrent(ctx, db.New(s.pool), session.UserID, password)
		if errors.Is(err, apperror.IncorrectPasswordError) {
			return ErrPassword
		}
		if err != nil {
			return err
		}
		verified = snapshot
	}
	var finalize func(bool) error
	err := s.authorized(ctx, session, writeReport, func(q *db.Queries) error {
		actor := int32(session.UserID)
		raw, e := q.MediaUsePreview(ctx, db.MediaUsePreviewParams{ActorID: actor, Token: pgtype.UUID{Bytes: token, Valid: true}})
		if e != nil {
			return mediaConflict(e)
		}
		var old mediaSnapshot
		if e = json.Unmarshal(raw, &old); e != nil {
			return e
		}
		action := old.Selection.Action
		if action == "purge" {
			if verified == "" {
				return ErrPassword
			}
			current, e := q.AuthPassword(ctx, actor)
			if e != nil {
				return e
			}
			if current != verified {
				return ErrPassword
			}
		} else if password != "" {
			return ErrInvalid
		}
		items, current, e := mediaSelection(ctx, q, old.Selection, true)
		if e != nil {
			return e
		}
		if !slices.Equal(old.Objects, current.Objects) || !slices.Equal(old.Links, current.Links) {
			return ErrConflict
		}
		if action == "hide" || action == "block" {
			if e = hideMediaLinks(ctx, q, actor, current, note, reason); e != nil {
				return e
			}
			if action == "hide" {
				return nil
			}
		} else if reason != "" {
			return ErrInvalid
		}
		for _, item := range items {
			file := item.File
			if action != "block" {
				if e = changed(q.MediaSetState(ctx, db.MediaSetStateParams{AssetID: file.ID, Action: action})); e != nil {
					return e
				}
			}
			if e = q.MediaRecordEvent(ctx, db.MediaRecordEventParams{ActorID: actor, AssetID: file.ID, Action: action, Note: note}); e != nil {
				return e
			}
			if action == "purge" {
				// One file, a separate explicit confirmation and a fresh password.
				finalize, e = s.files.StageRemoval(file.FileName, file.SizeBytes)
				if e != nil {
					return e
				}
			}
		}
		return nil
	})
	if finalize != nil {
		if e := finalize(err == nil); e != nil {
			return errors.Join(err, fmt.Errorf("finalize manual file removal: %w", e))
		}
	}
	return err
}
