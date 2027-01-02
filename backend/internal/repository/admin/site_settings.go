// SPDX-License-Identifier: MIT

package admin

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"

	"github.com/comuniway/comuniway/backend/internal/apperror"
	"github.com/comuniway/comuniway/backend/internal/lib/ratelimit"
	"github.com/comuniway/comuniway/backend/internal/repository/auth"
	"github.com/comuniway/comuniway/backend/internal/repository/sqlc/db"
)

type SiteSettings struct {
	Name               string `json:"name"`
	Description        string `json:"description"`
	Logo               string `json:"logo"`
	Icon               string `json:"icon"`
	MaintenanceMessage string `json:"maintenanceMessage"`
	UploadLimitMiB     int    `json:"uploadLimitMiB"`
	Registration       bool   `json:"registration"`
	Posts              bool   `json:"posts"`
	Comments           bool   `json:"comments"`
	Likes              bool   `json:"likes"`
	Images             bool   `json:"images"`
	Support            bool   `json:"support"`
	Maintenance        bool   `json:"maintenance"`
}

type SiteRevision struct {
	Revision        int
	CreatedAt       time.Time
	Author, Summary string
	Settings        SiteSettings
}

var sitePasswords = ratelimit.New(8, time.Minute)
var siteAsset = regexp.MustCompile(`^[a-zA-Z0-9_-]{43}\.(jpeg|jpg|webp|gif|png)$`)

// Password checks run outside the write transaction. Inside it, lock the
// account and session, recheck permissions and compare the password snapshot.
func (s *Store) siteWrite(ctx context.Context, session Session, password string, required bool, fn func(pgx.Tx) error) error {
	var verified string
	if required {
		if err := s.Check(ctx, session); err != nil {
			return err
		}
		if err := sitePasswords.Take(strconv.Itoa(session.UserID)); err != nil {
			return err
		}
		var err error
		verified, err = auth.VerifyCurrent(ctx, db.New(s.pool), session.UserID, password)
		if errors.Is(err, apperror.IncorrectPasswordError) {
			return ErrPassword
		}
		if err != nil {
			return err
		}
	}
	return s.withStaffSession(ctx, session, writeAccounts, true, func(tx pgx.Tx, _ string) error {
		if required {
			current, err := db.New(tx).AuthPassword(ctx, int32(session.UserID))
			if err != nil {
				return err
			}
			if current != verified {
				return ErrPassword
			}
		}
		return fn(tx)
	})
}

const activeSite = "SELECT revision,settings FROM site_revisions ORDER BY revision DESC LIMIT 1"

func (s *Store) SiteSettings(ctx context.Context) (out SiteSettings, err error) {
	if s == nil {
		return out, ErrForbidden
	}
	var rev int
	err = s.pool.QueryRow(ctx, activeSite).Scan(&rev, &out)
	return
}

func (s *Store) SiteHistory(ctx context.Context, session Session) (items []SiteRevision, err error) {
	err = s.withStaffSession(ctx, session, read, true, func(tx pgx.Tx, _ string) error {
		rows, e := tx.Query(ctx, `SELECT r.revision,r.created_at,coalesce(u.name,'Система'),r.summary,r.settings
   FROM site_revisions r LEFT JOIN users u ON u.id=r.actor_id ORDER BY r.revision DESC LIMIT 50`)
		if e != nil {
			return e
		}
		items, e = pgx.CollectRows(rows, pgx.RowToStructByPos[SiteRevision])
		return e
	})
	return
}

func (v *SiteSettings) valid() bool {
	v.Name = strings.TrimSpace(v.Name)
	v.Description = strings.TrimSpace(v.Description)
	v.MaintenanceMessage = strings.TrimSpace(v.MaintenanceMessage)
	for _, f := range []struct {
		text     string
		min, max int
	}{{v.Name, 2, 60}, {v.Description, 1, 250}, {v.MaintenanceMessage, 1, 500}} {
		n := utf8.RuneCountInString(f.text)
		if n < f.min || n > f.max || strings.IndexFunc(f.text, func(r rune) bool { return unicode.IsControl(r) && r != '\n' || unicode.In(r, unicode.Cf) }) != -1 {
			return false
		}
	}
	return !strings.Contains(v.Name, "\n") && v.UploadLimitMiB >= 1 && v.UploadLimitMiB <= 5 &&
		(v.Logo == "" || siteAsset.MatchString(v.Logo)) && (v.Icon == "" || siteAsset.MatchString(v.Icon))
}

func siteSummary(prev, v SiteSettings) string {
	var fields []string
	for _, f := range []struct {
		changed bool
		label   string
	}{
		{prev.Name != v.Name, "название"}, {prev.Description != v.Description, "описание"}, {prev.Logo != v.Logo, "логотип"},
		{prev.Icon != v.Icon, "значок"}, {prev.UploadLimitMiB != v.UploadLimitMiB, "лимит изображений"},
		{prev.MaintenanceMessage != v.MaintenanceMessage, "сообщение о работах"},
	} {
		if f.changed {
			fields = append(fields, f.label)
		}
	}
	for _, f := range []struct {
		was, now bool
		label    string
	}{
		{prev.Registration, v.Registration, "регистрация"}, {prev.Posts, v.Posts, "публикация постов"}, {prev.Comments, v.Comments, "комментарии"},
		{prev.Likes, v.Likes, "лайки"}, {prev.Images, v.Images, "загрузка изображений"}, {prev.Support, v.Support, "поддержка"},
		{prev.Maintenance, v.Maintenance, "технические работы"},
	} {
		if f.was != f.now {
			value := "выкл."
			if f.now {
				value = "вкл."
			}
			fields = append(fields, f.label+" — "+value)
		}
	}
	return strings.Join(fields, ", ")
}

func (s *Store) SaveSite(ctx context.Context, session Session, revision, restore int, v SiteSettings, password string) error {
	return s.siteWrite(ctx, session, password, true, func(tx pgx.Tx) error {
		// Lock the revision stream before reading its head. All settings changes,
		// including a restore, append a new immutable snapshot.
		if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(9136,1)"); err != nil {
			return err
		}
		var prev SiteSettings
		var head int
		if e := tx.QueryRow(ctx, activeSite).Scan(&head, &prev); e != nil {
			return e
		}
		if head != revision {
			return ErrConflict
		}
		if restore > 0 {
			if restore >= head {
				return ErrInvalid
			}
			err := tx.QueryRow(ctx, "SELECT settings FROM site_revisions WHERE revision=$1", restore).Scan(&v)
			if errors.Is(err, pgx.ErrNoRows) {
				return ErrInvalid
			}
			if err != nil {
				return err
			}
		}
		if !v.valid() || v == prev {
			return ErrInvalid
		}
		// Only current, previously approved, or the actor's own public uploads.
		// Lock in name order, sharing the same boundary as manual quarantine.
		rows, err := tx.Query(ctx, `SELECT a.file_name FROM media_assets a
   WHERE a.file_name=ANY($1::text[]) AND a.quarantined_at IS NULL AND NOT media_suppressed(a.file_name)
   AND ($2::boolean OR a.file_name=ANY($3::text[]) OR EXISTS(
   SELECT 1 FROM media_uploads x WHERE x.asset_id=a.id AND x.user_id=$4 AND x.uploaded_at>=a.stored_at))
   ORDER BY a.file_name FOR UPDATE OF a`, []string{v.Logo, v.Icon}, restore > 0, []string{prev.Logo, prev.Icon}, session.UserID)
		if err != nil {
			return err
		}
		names, err := pgx.CollectRows(rows, pgx.RowTo[string])
		if err != nil {
			return err
		}
		allowed := map[string]bool{"": true}
		for _, n := range names {
			allowed[n] = true
		}
		if !allowed[v.Logo] || !allowed[v.Icon] {
			return ErrInvalid
		}
		summary := siteSummary(prev, v)
		if restore > 0 {
			summary = fmt.Sprintf("Возврат к версии %d. %s", restore, summary)
		}
		if _, err = tx.Exec(ctx, "INSERT INTO site_revisions(revision,actor_id,settings,summary) VALUES($1,$2,$3,$4)", head+1, session.UserID, v, summary); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, "INSERT INTO site_audit(actor_id,action,entity_id,detail) VALUES($1,'site_settings',$2,$3)", session.UserID, head+1, summary)
		return err
	})
}
