// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/comuniway/comuniway/backend/internal/repository/media"
	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
)

func (s *Store) IndexMedia(ctx context.Context, files *media.MediaRepo) error {
	s.files = files
	q := db.New(s.pool)
	return files.Inventory(ctx, func(batch []media.FileInfo) error {
		var in db.MediaImportParams
		for _, f := range batch {
			in.Names = append(in.Names, f.Name)
			in.Sizes = append(in.Sizes, f.Size)
			in.Dates = append(in.Dates, pgtype.Timestamptz{Time: f.Date, Valid: true})
		}
		return q.MediaImport(ctx, in)
	})
}

func (s *Store) MediaAvailable(ctx context.Context, name string) (bool, error) {
	if len(name) > 80 || strings.ContainsRune(name, 0) {
		return false, nil
	}
	return db.New(s.pool).MediaAvailable(ctx, name)
}

// The temporary file is already complete and compressed. Hold the database
// lock only for publication, never during the transfer or codec work.
func (s *Store) RegisterMedia(ctx context.Context, session Session, name string, original, size int64, save func() error) error {
	return s.withSession(ctx, session, writeReport, false, func(q *db.Queries) error {
		id, err := q.MediaRegister(ctx, db.MediaRegisterParams{FileName: name, SizeBytes: size})
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrConflict
		}
		if err != nil {
			return err
		}
		ok, err := q.MediaAvailable(ctx, name)
		if err != nil {
			return err
		}
		if !ok {
			return ErrConflict
		}
		if err = q.MediaUploadEvent(ctx, db.MediaUploadEventParams{AssetID: id, UserID: int32(session.UserID), OriginalBytes: original, StoredBytes: size}); err != nil {
			return err
		}
		return save()
	})
}

type MediaItem struct {
	File      db.MediaCatalog
	Uses      []db.MediaUsesRow
	Uploaders []db.MediaUploadersRow
}

func fillMedia(ctx context.Context, q *db.Queries, items []MediaItem) error {
	if len(items) == 0 {
		return nil
	}
	byID := make(map[int32]*MediaItem, len(items))
	ids := make([]int32, len(items))
	for i := range items {
		ids[i] = items[i].File.ID
		byID[ids[i]] = &items[i]
	}
	uses, err := q.MediaUses(ctx, ids)
	if err != nil {
		return err
	}
	uploads, err := q.MediaUploaders(ctx, ids)
	if err != nil {
		return err
	}
	for _, u := range uses {
		item := byID[u.AssetID]
		item.Uses = append(item.Uses, u)
	}
	for _, u := range uploads {
		item := byID[u.AssetID]
		item.Uploaders = append(item.Uploaders, u)
	}
	return nil
}

func (s *Store) MediaList(ctx context.Context, session Session, p db.MediaPageParams) (items []MediaItem, total int, err error) {
	err = s.authorized(ctx, session, read, func(q *db.Queries) error {
		p.Search = strings.TrimPrefix(strings.TrimSpace(p.Search), "@")
		if strings.ContainsRune(p.Search, 0) || (p.MaxBytes.Valid && p.MinBytes > p.MaxBytes.Int64) ||
			(p.Since.Valid && p.Until.Valid && !p.Since.Time.Before(p.Until.Time)) {
			return ErrInvalid
		}
		rows, e := q.MediaPage(ctx, p)
		if e != nil {
			return e
		}
		if len(rows) == 0 && p.PageOffset > 0 {
			p.PageSize, p.PageOffset = 1, 0
			first, e := q.MediaPage(ctx, p)
			if e != nil {
				return e
			}
			if len(first) > 0 {
				total = int(first[0].Total)
			}
			return nil
		}
		for _, r := range rows {
			total = int(r.Total)
			items = append(items, MediaItem{File: r.MediaCatalog})
		}
		return fillMedia(ctx, q, items)
	})
	return
}

type StorageUsage struct {
	Counts              db.MediaSummaryRow
	Trend               []db.MediaTrendRow
	Top                 []db.MediaTopRow
	Capacity, Available int64
}

func (s *Store) MediaStats(ctx context.Context, session Session) (res StorageUsage, err error) {
	err = s.authorized(ctx, session, read, func(q *db.Queries) error {
		var e error
		res.Counts, e = q.MediaSummary(ctx)
		if e != nil {
			return e
		}
		res.Trend, e = q.MediaTrend(ctx)
		if e != nil {
			return e
		}
		res.Top, e = q.MediaTop(ctx)
		return e
	})
	if err == nil && s.files != nil {
		if total, free, e := s.files.Capacity(); e == nil {
			res.Capacity, res.Available = total, free
		}
	}
	return
}

func (s *Store) MediaImage(ctx context.Context, session Session, id int32) (file io.ReadCloser, err error) {
	err = s.authorized(ctx, session, read, func(q *db.Queries) error {
		name, e := q.MediaPreviewName(ctx, id)
		if errors.Is(e, pgx.ErrNoRows) {
			return fs.ErrNotExist
		}
		if e != nil {
			return e
		}
		file, e = s.files.Open(name)
		return e
	})
	if err != nil && file != nil {
		_ = file.Close()
	}
	return
}

func (s *Store) ReportMedia(ctx context.Context, session Session, in db.MediaReportParams) (id int, err error) {
	err = s.withSession(ctx, session, writeReport, false, func(q *db.Queries) error {
		in.UserID = int32(session.UserID)
		in.Reason = strings.TrimSpace(in.Reason)
		if !validNote(in.Reason) || strings.ContainsRune(in.FileName, 0) {
			return ErrInvalid
		}
		if _, err := q.MediaLockFile(ctx, in.FileName); err != nil {
			return mediaConflict(err)
		}
		res, e := q.MediaReport(ctx, in)
		id = int(res.Int32)
		return mediaConflict(e)
	})
	return
}

func mediaConflict(err error) error {
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrConflict
	}
	return err
}

// Called with the object row locked. Clearing a profile slot never touches
// another image. Posts retain their source Markdown and attachment metadata.
func applyMediaHide(ctx context.Context, q *db.Queries, place db.MediaPlace) error {
	if place.Kind == "avatar" || place.Kind == "banner" {
		if err := changed(q.MediaClearProfile(ctx, place.ID)); err != nil {
			return err
		}
	}
	return changed(q.MediaTouch(ctx, place.ID))
}

func restoreMedia(ctx context.Context, q *db.Queries, link int32, restore db.AdminRecordRestoreParams) error {
	if _, err := q.MediaLockLink(ctx, link); err != nil {
		return mediaConflict(err)
	}
	p, err := q.MediaLink(ctx, link)
	if err != nil {
		return mediaConflict(err)
	}
	if !p.HideID.Valid || p.HideID.Int32 != restore.ID {
		return ErrConflict
	}
	if err = changed(q.AdminRecordRestore(ctx, restore)); err != nil {
		return err
	}
	if p.Kind == "avatar" || p.Kind == "banner" {
		if err = q.MediaRestoreProfile(ctx, link); err != nil {
			return err
		}
	}
	return changed(q.MediaTouch(ctx, link))
}
