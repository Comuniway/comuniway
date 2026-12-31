// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
)

const maxBatch = 100

var (
	ErrLargeBatch = errors.New("admin_batch_too_large")
	ErrEmptyBatch = errors.New("admin_batch_empty")
)

type Target struct {
	Kind         string
	ID, Revision int32
}
type Selection struct {
	Action                             string
	Targets                            []Target
	AuthorID, Hours, BatchID, SignalID int32
}
type Preview struct {
	Token       [16]byte
	ExpiresAt   time.Time
	Items       []db.AdminModerationItemsRow
	BanAuthorID int32
}

// A preview stores only identifiers and state needed to detect changes. No
// post content or internal complaint text is copied into the token table.
type itemState struct {
	Target
	AuthorID, PostID, HiddenID int32
	ParentHidden               bool
	Pending                    []int32
	Replies                    int64
}
type snapshot struct {
	Action                string
	SignalID, BanAuthorID int32
	Items                 []itemState
}

func state(row db.AdminModerationItemsRow) itemState {
	return itemState{
		Target: Target{row.Kind, row.ID, row.Revision}, AuthorID: row.AuthorID, PostID: row.PostID,
		HiddenID: row.HiddenID, ParentHidden: row.ParentHidden, Pending: row.Pending, Replies: row.Replies,
	}
}

func (s *Store) Items(ctx context.Context, session Session, p db.AdminModerationItemsParams) (rows []db.AdminModerationItemsRow, total int, err error) {
	err = s.authorized(ctx, session, read, func(q *db.Queries) error {
		p.Search = strings.TrimSpace(p.Search)
		if strings.ContainsRune(p.Search, 0) {
			return ErrInvalid
		}
		found, e := q.AdminModerationItems(ctx, p)
		if e != nil {
			return e
		}
		rows = found
		if len(found) == 0 && p.PageOffset > 0 {
			p.PageSize, p.PageOffset = 1, 0
			found, e = q.AdminModerationItems(ctx, p)
			if e != nil {
				return e
			}
		}
		if len(found) > 0 {
			total = int(found[0].Total)
		}
		return nil
	})
	return
}

func (in Selection) filter() (db.AdminModerationItemsParams, error) {
	p := db.AdminModerationItemsParams{Action: in.Action, PageSize: maxBatch + 1}
	if in.Action != "hide" && in.Action != "restore" && in.Action != "dismiss" {
		return p, ErrInvalid
	}
	if len(in.Targets) == 0 {
		if in.SignalID != 0 {
			return p, ErrInvalid
		}
		switch {
		case in.Action == "hide" && in.AuthorID > 0 && in.Hours > 0 && in.Hours <= 720 && in.BatchID == 0:
			p.AuthorID, p.Hours = in.AuthorID, in.Hours
		case in.Action == "restore" && in.BatchID > 0 && in.AuthorID == 0 && in.Hours == 0:
			p.BatchID = in.BatchID
		default:
			return p, ErrInvalid
		}
		return p, nil
	}
	if len(in.Targets) > maxBatch || in.AuthorID != 0 || in.Hours != 0 || in.BatchID != 0 ||
		(in.SignalID != 0 && (len(in.Targets) != 1 || in.Action != "hide")) {
		return p, ErrInvalid
	}
	p.ExplicitIds = true
	for _, t := range in.Targets {
		if (in.Action == "dismiss") != (t.Kind == "report") {
			return p, ErrInvalid
		}
		switch t.Kind {
		case "post":
			p.PostIds = append(p.PostIds, t.ID)
		case "comment":
			p.CommentIds = append(p.CommentIds, t.ID)
		case "report":
			p.ReportIds = append(p.ReportIds, t.ID)
		default:
			return p, ErrInvalid
		}
	}
	return p, nil
}

func (s *Store) Preview(ctx context.Context, session Session, in Selection) (out Preview, err error) {
	err = s.authorized(ctx, session, writeReport, func(q *db.Queries) error {
		p, e := in.filter()
		if e != nil {
			return e
		}
		rows, e := q.AdminModerationItems(ctx, p)
		if e != nil {
			return e
		}
		if len(rows) > maxBatch {
			return ErrLargeBatch
		}
		if p.ExplicitIds && len(rows) != len(in.Targets) {
			return ErrConflict
		}
		if len(rows) == 0 {
			return ErrEmptyBatch
		}
		selected := make(map[Target]bool, len(in.Targets))
		for _, t := range in.Targets {
			selected[t] = true
		}
		snap := snapshot{Action: in.Action, SignalID: in.SignalID}
		if in.Action == "hide" && rows[0].Role != "superAdmin" && int(rows[0].AuthorID) != session.UserID {
			snap.BanAuthorID = rows[0].AuthorID
		}
		for _, row := range rows {
			item := state(row)
			if p.ExplicitIds && !selected[item.Target] {
				return ErrConflict
			}
			if row.AuthorID != snap.BanAuthorID {
				snap.BanAuthorID = 0
			}
			snap.Items = append(snap.Items, item)
		}
		payload, e := json.Marshal(snap)
		if e != nil {
			return e
		}
		if e = q.AdminExpirePreviews(ctx, int32(session.UserID)); e != nil {
			return e
		}
		token, e := q.AdminCreatePreview(ctx, db.AdminCreatePreviewParams{ActorID: int32(session.UserID), Snapshot: payload})
		if e != nil {
			return e
		}
		out = Preview{Token: token.Token.Bytes, ExpiresAt: token.ExpiresAt.Time, Items: rows, BanAuthorID: snap.BanAuthorID}
		return nil
	})
	return
}

// Lock in the same order as individual decisions (account, post, reports).
// Re-select by immutable IDs, never by a moving time window or an author
// filter. No publication made after the preview can be hidden unseen.
func (snap snapshot) recheck(ctx context.Context, q *db.Queries) error {
	in := Selection{Action: snap.Action}
	var posts, reports []int32
	for _, item := range snap.Items {
		in.Targets = append(in.Targets, item.Target)
		if item.PostID > 0 {
			posts = append(posts, item.PostID)
		}
		if item.Kind == "report" {
			reports = append(reports, item.ID)
		}
		reports = append(reports, item.Pending...)
	}
	if len(posts) > 0 {
		if _, err := q.AdminLockBatchPosts(ctx, posts); err != nil {
			return err
		}
	}
	if len(reports) > 0 {
		if _, err := q.AdminLockBatchReports(ctx, reports); err != nil {
			return err
		}
	}
	p, err := in.filter()
	if err != nil {
		return err
	}
	rows, err := q.AdminModerationItems(ctx, p)
	if err != nil {
		return err
	}
	if len(rows) != len(snap.Items) {
		return ErrConflict
	}
	for i, row := range rows {
		if !reflect.DeepEqual(state(row), snap.Items[i]) {
			return ErrConflict
		}
	}
	return nil
}

func (s *Store) Apply(ctx context.Context, session Session, token [16]byte, note, publicReason string, ban *AccountAction, password string) (batchID int32, count int, err error) {
	verified, err := s.verifyBan(ctx, session, ban, password)
	if err != nil {
		return 0, 0, err
	}
	err = s.authorized(ctx, session, writeReport, func(q *db.Queries) error {
		if e := checkVerified(ctx, q, session, verified); e != nil {
			return e
		}
		note = strings.TrimSpace(note)
		if !validNote(note) {
			return ErrInvalid
		}
		actor := int32(session.UserID)
		payload, e := q.AdminConsumePreview(ctx, db.AdminConsumePreviewParams{ActorID: actor, Token: pgtype.UUID{Bytes: token, Valid: true}})
		if errors.Is(e, pgx.ErrNoRows) {
			return ErrConflict
		}
		if e != nil {
			return e
		}
		var snap snapshot
		if e = json.Unmarshal(payload, &snap); e != nil {
			return e
		}
		count = len(snap.Items)
		reason, e := authorReason(snap.Action, publicReason)
		if e != nil {
			return e
		}
		if count == 0 || count > maxBatch {
			return ErrInvalid
		}
		label := fmt.Sprintf("Записей в операции %d", count)
		if ban != nil {
			if snap.Action != "hide" || ban.Action != "ban" || snap.BanAuthorID == 0 || ban.UserID != snap.BanAuthorID {
				return ErrInvalid
			}
			ban.Reason = strings.TrimSpace(ban.Reason)
			if _, e = applyAccountAction(ctx, q, session, *ban); e != nil {
				return e
			}
			label += fmt.Sprintf(", блокировка автора №%d", ban.UserID)
		}
		if e = snap.recheck(ctx, q); e != nil {
			return e
		}
		if snap.SignalID != 0 {
			item := snap.Items[0]
			if e = reviewSignal(ctx, q, db.AdminReviewSignalParams{SignalID: snap.SignalID, ActorID: actor, Verdict: "confirmed",
				Note: note, Kind: item.Kind, SubjectID: item.ID}); e != nil {
				return e
			}
		}
		batchID, e = q.AdminRecordEvent(ctx, db.AdminRecordEventParams{
			ActorID: actor, Subject: "batch", Action: "batch_" + snap.Action, Label: label, Note: note,
		})
		if e != nil {
			return e
		}
		for _, item := range snap.Items {
			if e = item.apply(ctx, q, session, snap.Action, note, batchID, reason); e != nil {
				return e
			}
		}
		return nil
	})
	return
}

func (item itemState) apply(ctx context.Context, q *db.Queries, session Session, action, note string, batchID int32, reason pgtype.Text) error {
	switch action {
	case "restore":
		return restoreMaterial(ctx, q, session, item.HiddenID, item.PostID, item.Kind == "comment", note)
	case "dismiss":
		if err := changed(q.AdminDecideReport(ctx, db.AdminDecideReportParams{
			ReportID: item.ID, Action: action, ActorID: int32(session.UserID), Note: note, BatchID: pgtype.Int4{Int32: batchID, Valid: true},
		})); err != nil {
			return err
		}
		return changed(q.AdminArchiveReports(ctx, item.ID))
	case "hide":
		in := db.AdminDirectHideParams{ActorID: int32(session.UserID), Note: note, BatchID: batchID, PublicReason: reason}
		if item.Kind == "comment" {
			in.CommentID = item.ID
		} else {
			in.PostID = item.ID
		}
		id, err := q.AdminDirectHide(ctx, in)
		if err != nil {
			return err
		}
		archived, err := q.AdminArchiveReports(ctx, id)
		if err != nil {
			return err
		}
		if archived != int64(len(item.Pending)) {
			return ErrConflict
		}
		return hideMaterial(ctx, q, id, item.PostID, in.CommentID)
	default:
		return ErrInvalid
	}
}
